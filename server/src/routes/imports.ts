/* Bulk product import (Excel / CSV): template, preview with validation and duplicate detection, commit. */
import { Hono } from 'hono'
import { z } from 'zod'
import { and, desc, eq, gt } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { type AppEnv, v, requireAuth, requireMerchant, can, userOf, rateLimit } from '../lib/http'
import { audit } from '../lib/audit'
import { E } from '../lib/errors'
import { randomToken } from '../lib/crypto'
import { toHalalas } from '../lib/money'
import { publish } from '../lib/events'
import { refreshCatalog } from '../services/catalog'
import { recordMovement } from '../services/inventory'
import { readSheet, validateRows, dropLabelRow, templateCsv, templateXlsx, COLUMNS, MAX_IMPORT_ROWS } from '../services/imports'
import { productValues, logListing, merchantEdit, submitListing, notifyReviewers, type ProductInput, type Actor } from '../services/listing'

const mid = (c: { get: (k: 'merchantId') => string | undefined }) => c.get('merchantId')!
const actorOf = (c: { get: (k: 'user') => { sub: string; role: string } | undefined }): Actor => ({ userId: c.get('user')!.sub, kind: c.get('user')!.role === 'admin' ? 'admin' : 'merchant' })
const summary = (rows: (typeof schema.productImports.$inferSelect)['rows']) => ({
  total: rows.length, new: rows.filter((r) => r.status === 'new').length, update: rows.filter((r) => r.status === 'update').length,
  duplicate: rows.filter((r) => r.status === 'duplicate').length, error: rows.filter((r) => r.status === 'error').length,
  warnings: rows.filter((r) => r.warnings.length).length,
})
const view = (i: typeof schema.productImports.$inferSelect) => ({
  id: i.id, fileName: i.fileName, mode: i.mode, status: i.status, summary: summary(i.rows),
  created: i.createdCount, updated: i.updatedCount, skipped: i.skippedCount, createdAt: i.createdAt.getTime(), committedAt: i.committedAt?.getTime() ?? null,
})

export const importRoutes = new Hono<AppEnv>()
  .use(requireAuth('merchant', 'admin'))
  .use(requireMerchant)

  .get('/template', can('products.read'), v('query', z.object({ format: z.enum(['csv', 'xlsx']).default('xlsx') })), async (c) => {
    if (c.req.valid('query').format === 'csv') {
      c.header('Content-Type', 'text/csv; charset=utf-8')
      c.header('Content-Disposition', 'attachment; filename="lamma-products-template.csv"')
      return c.body(templateCsv())
    }
    c.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    c.header('Content-Disposition', 'attachment; filename="lamma-products-template.xlsx"')
    return c.body(new Uint8Array(await templateXlsx()))
  })
  .get('/columns', can('products.read'), (c) => c.json({ columns: COLUMNS, maxRows: MAX_IMPORT_ROWS }))

  .get('/', can('products.read'), async (c) => {
    const rows = await db.select().from(schema.productImports).where(eq(schema.productImports.merchantId, mid(c))).orderBy(desc(schema.productImports.createdAt)).limit(30)
    return c.json({ items: rows.map(view) })
  })
  .get('/:id', can('products.read'), async (c) => {
    const i = await own(c.req.param('id'), mid(c))
    return c.json({ import: view(i), rows: i.rows })
  })

  /** multipart/form-data: file (.xlsx or .csv), mode ("skip" | "update"), images (JSON: { "file-name.jpg": "https://…" }). */
  .post('/preview', can('products.manage'), rateLimit('import', 40, 3600e3), async (c) => {
    const form = await c.req.parseBody()
    const file = form.file
    if (!(file instanceof File)) throw E.badRequest('file_required', 'أرفق ملف Excel أو CSV', 'Attach an Excel or CSV file in the "file" field')
    const mode = form.mode === 'update' ? 'update' : 'skip'
    let images: Record<string, string> = {}
    if (typeof form.images === 'string' && form.images) {
      let raw: unknown = null
      try { raw = JSON.parse(form.images) } catch { /* reported below */ }
      const parsed = z.record(z.string().max(200), z.string().url().max(500)).safeParse(raw)
      if (!parsed.success) throw E.badRequest('bad_images', 'قائمة الصور غير صحيحة', 'The image list is not valid')
      images = parsed.data
    }
    const table = dropLabelRow(await readSheet(file))
    const existing = await db.select({ id: schema.products.id, sku: schema.products.sku, nameAr: schema.products.nameAr }).from(schema.products)
      .where(and(eq(schema.products.merchantId, mid(c)), eq(schema.products.hidden, false)))
    const rows = validateRows(table, { existing, images, mode })
    const [i] = await db.insert(schema.productImports).values({ merchantId: mid(c), userId: userOf(c).sub, fileName: file.name.slice(0, 120), mode, rows }).returning()
    return c.json({ import: view(i), rows }, 201)
  })

  .post('/:id/commit', can('products.manage'), v('json', z.object({ submit: z.boolean().default(false) })), async (c) => {
    const { submit } = c.req.valid('json')
    const actor = actorOf(c)
    const byAdmin = actor.kind === 'admin'
    // Claim the preview atomically so it can only be committed once.
    const [imp] = await db.update(schema.productImports).set({ status: 'committing' })
      .where(and(eq(schema.productImports.id, uuidOr404(c.req.param('id'))), eq(schema.productImports.merchantId, mid(c)), eq(schema.productImports.status, 'previewed'), gt(schema.productImports.createdAt, new Date(Date.now() - 24 * 3600e3)))).returning()
    if (!imp) throw E.conflict('import_not_committable', 'هذا الاستيراد نُفّذ مسبقاً أو انتهت صلاحية المعاينة', 'This import was already committed or the preview expired')
    const [store] = await db.select({ trusted: schema.merchants.catalogTrusted }).from(schema.merchants).where(eq(schema.merchants.id, mid(c)))
    const createdIds: string[] = [], held: string[] = []
    let updated = 0, skipped = 0
    const rows = imp.rows.map((r) => ({ ...r }))
    try {
      await db.transaction(async (tx) => {
        for (const r of rows) {
          if (r.status === 'error' || r.status === 'duplicate' || !r.input) { skipped++; continue }
          const input = r.input as ProductInput
          if (r.status === 'update' && r.existingId) {
            const [cur] = await tx.select().from(schema.products).where(and(eq(schema.products.id, r.existingId), eq(schema.products.merchantId, mid(c)))).for('update')
            if (!cur) { r.status = 'error'; r.errors.push('product no longer exists'); skipped++; continue }
            const patch: Partial<ProductInput> = { ...input }
            if (!input.desc?.ar && !input.desc?.en) delete patch.desc
            if (!input.imageUrl) delete patch.imageUrl
            if (!input.gallery?.length) delete patch.gallery
            const res = await merchantEdit(tx, cur, patch, actor, { trusted: !!store?.trusted })
            if (res.row.stock !== cur.stock) await recordMovement(tx, { productId: cur.id, delta: res.row.stock - cur.stock, reason: 'import', stockAfter: res.row.stock, actorUserId: actor.userId })
            if (res.held.length) held.push(cur.id)
            updated++
            continue
          }
          if (input.sku) {
            const [dup] = await tx.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.merchantId, mid(c)), eq(schema.products.sku, input.sku)))
            if (dup) { r.status = 'duplicate'; r.existingId = dup.id; skipped++; continue }
          }
          const id = `p_${randomToken(8).toLowerCase().replace(/[^a-z0-9]/g, '')}`
          const vals = productValues(input)
          const now = new Date()
          const [row] = await tx.insert(schema.products).values({
            ...vals, id, merchantId: mid(c), art: vals.art ?? { k: 'giftbox', c: 0 },
            nameAr: input.name.ar, nameEn: input.name.en, category: input.category, priceHalalas: toHalalas(input.price), stock: input.stock,
            listingStatus: byAdmin ? 'published' : 'draft', ...(byAdmin ? { reviewedAt: now, publishedAt: now, submittedAt: now } : {}),
          } as typeof schema.products.$inferInsert).returning()
          await recordMovement(tx, { productId: id, delta: input.stock, reason: 'opening_balance', stockAfter: input.stock, actorUserId: actor.userId })
          await logListing(tx, row, { action: 'import', to: row.listingStatus, note: `${imp.fileName} · row ${r.row}`, actor })
          createdIds.push(id)
        }
        await tx.update(schema.productImports).set({ status: 'committed', committedAt: new Date(), rows, createdCount: createdIds.length, updatedCount: updated, skippedCount: skipped }).where(eq(schema.productImports.id, imp.id))
      })
    } catch (e) {
      await db.update(schema.productImports).set({ status: 'previewed' }).where(eq(schema.productImports.id, imp.id))
      throw e
    }
    // Optional: send the new drafts for review straight away (incomplete ones stay as drafts).
    let submitted = 0
    const notSubmitted: { id: string; reason: string }[] = []
    if (submit && !byAdmin) {
      for (const id of createdIds) {
        const [row] = await db.select().from(schema.products).where(eq(schema.products.id, id))
        try { await submitListing(row, actor); submitted++ } catch (e) { notSubmitted.push({ id, reason: (e as Error).message }) }
      }
    }
    for (const id of held.slice(0, 1)) { const [row] = await db.select().from(schema.products).where(eq(schema.products.id, id)); await notifyReviewers(row, 'revision') }
    await audit(c, { action: 'product.import', entityType: 'product_import', entityId: imp.id, after: { file: imp.fileName, created: createdIds.length, updated, skipped, submitted, heldForReview: held.length } })
    await refreshCatalog()
    await publish({ type: 'catalog.changed', at: new Date().toISOString() })
    return c.json({ created: createdIds.length, updated, skipped, submitted, notSubmitted, heldForReview: held.length, productIds: createdIds })
  })

function uuidOr404(id: string) {
  if (!z.string().uuid().safeParse(id).success) throw E.notFound('import')
  return id
}
async function own(id: string, merchantId: string) {
  const [i] = await db.select().from(schema.productImports).where(and(eq(schema.productImports.id, uuidOr404(id)), eq(schema.productImports.merchantId, merchantId)))
  if (!i) throw E.notFound('import')
  return i
}
