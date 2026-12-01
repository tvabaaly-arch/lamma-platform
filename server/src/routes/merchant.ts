import { Hono } from 'hono'
import { z } from 'zod'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { type AppEnv, v, requireMerchant, can, userOf } from '../lib/http'
import { audit } from '../lib/audit'
import { zCity, zL, zPhone, zIban, maskIban } from '../lib/schemas'
import { localPhone } from '../lib/phone'

const zStaffRole = z.enum(['owner', 'manager', 'catalog', 'fulfilment', 'finance'])
import { E, ApiError } from '../lib/errors'
import { toHalalas } from '../lib/money'
import { randomToken } from '../lib/crypto'
import { publish } from '../lib/events'
import { refreshCatalog, rowToMerchant, rowToProduct, publicProduct } from '../services/catalog'
import * as orders from '../services/orders'
import { recordMovement, movementsFor } from '../services/inventory'
import { resolveReturn } from '../services/returns'
import { preview, settlementView } from '../services/settlements'
import { toSar } from '../lib/money'
import { salesStats } from '../services/stats'
import { sse } from './orders'
import {
  zProductInput, zWriteMeta, productValues, logListing, submitListing, withdrawListing, publishListing, merchantEdit, discardRevision,
  notifyReviewers, listingView, type Actor,
} from '../services/listing'
import { settings } from '../services/settings'
import { productAssist, zAssistInput } from '../services/product-assist'

type Ctx = { get: ((k: 'merchantId') => string | undefined) & ((k: 'user') => { sub: string; role: string } | undefined) }
export const actorOf = (c: { get: (k: 'user') => { sub: string; role: string } | undefined }): Actor => ({ userId: c.get('user')!.sub, kind: c.get('user')!.role === 'admin' ? 'admin' : 'merchant' })
export function merchantProduct(r: typeof schema.products.$inferSelect) {
  return { ...publicProduct(rowToProduct(r)), active: r.active, listing: listingView(r) }
}
async function ownProduct(c: Ctx, id: string) {
  const [p] = await db.select().from(schema.products).where(and(eq(schema.products.id, id), eq(schema.products.merchantId, c.get('merchantId')!), eq(schema.products.hidden, false)))
  if (!p) throw E.notFound('product')
  return p
}
export async function assertSkuFree(merchantId: string, sku: string | null, exceptId?: string) {
  if (!sku) return
  const [dup] = await db.select({ id: schema.products.id }).from(schema.products).where(and(eq(schema.products.merchantId, merchantId), eq(schema.products.sku, sku)))
  if (dup && dup.id !== exceptId) throw E.conflict('duplicate_sku', `رمز المنتج ${sku} مستخدم لمنتج آخر`, `SKU ${sku} is already used by another product`)
}
async function storeTrusted(merchantId: string) {
  const [m] = await db.select({ t: schema.merchants.catalogTrusted }).from(schema.merchants).where(eq(schema.merchants.id, merchantId))
  return !!m?.t
}
export async function listingHistory(productId: string) {
  const rows = await db.select({ e: schema.listingEvents, name: schema.users.name }).from(schema.listingEvents).leftJoin(schema.users, eq(schema.users.id, schema.listingEvents.actorUserId))
    .where(eq(schema.listingEvents.productId, productId)).orderBy(desc(schema.listingEvents.createdAt)).limit(100)
  return rows.map(({ e, name }) => ({ id: e.id, action: e.action, from: e.fromStatus, to: e.toStatus, note: e.note, changes: e.changes, actorKind: e.actorKind, actorName: name, createdAt: e.createdAt.getTime() }))
}

const mid = (c: { get: (k: 'merchantId') => string | undefined }) => c.get('merchantId')!

async function catalogChanged() {
  await refreshCatalog()
  await publish({ type: 'catalog.changed', at: new Date().toISOString() })
}

export const merchantRoutes = new Hono<AppEnv>()
  .use(requireMerchant)

  .get('/me', can('profile.read'), async (c) => {
    const [m] = await db.select().from(schema.merchants).where(eq(schema.merchants.id, mid(c)))
    if (!m) throw E.notFound('merchant')
    return c.json({
      merchant: { ...rowToMerchant(m), status: m.status, isPlaceholder: m.isPlaceholder, contactPhone: m.contactPhone, contactEmail: m.contactEmail, crNumber: m.crNumber, iban: maskIban(m.iban), logoUrl: m.logoUrl, verified: !!m.verifiedAt, catalogTrusted: m.catalogTrusted },
      myRole: c.get('staffRole') ?? (c.get('adminRole') ? `admin:${c.get('adminRole')}` : null),
      stats: await salesStats(30, m.id),
    })
  })
  .patch('/me', can('profile.manage'), v('json', z.object({
    tagline: zL.optional(), about: zL.optional(), prepTime: zL.optional(), cities: z.array(zCity).min(1).optional(),
    contactPhone: z.string().max(20).optional(), contactEmail: z.string().email().max(120).optional(),
    iban: zIban.optional(), logoUrl: z.string().url().max(500).nullable().optional(),
  })), async (c) => {
    const b = c.req.valid('json')
    const set: Partial<typeof schema.merchants.$inferInsert> = { updatedAt: new Date() }
    if (b.tagline) { set.taglineAr = b.tagline.ar; set.taglineEn = b.tagline.en }
    if (b.about) { set.aboutAr = b.about.ar; set.aboutEn = b.about.en }
    if (b.prepTime) { set.prepTimeAr = b.prepTime.ar; set.prepTimeEn = b.prepTime.en }
    if (b.cities) set.cities = b.cities
    if (b.contactPhone !== undefined) set.contactPhone = b.contactPhone
    if (b.contactEmail !== undefined) set.contactEmail = b.contactEmail
    if (b.logoUrl !== undefined) set.logoUrl = b.logoUrl
    if (b.iban !== undefined) {
      if (c.get('staffRole') && c.get('staffRole') !== 'owner') throw E.forbidden()
      // A new payout account must be verified again by the platform.
      set.iban = b.iban; set.verifiedAt = null
    }
    const [m] = await db.update(schema.merchants).set(set).where(eq(schema.merchants.id, mid(c))).returning()
    await audit(c, { action: 'store.profile_update', entityType: 'merchant', entityId: mid(c), after: { ...b, iban: b.iban ? maskIban(b.iban) : undefined } })
    await catalogChanged()
    return c.json({ merchant: rowToMerchant(m) })
  })

  /** Storefront setup checklist shown at the top of the merchant hub. */
  .get('/onboarding', can('profile.read'), async (c) => {
    const [m] = await db.select().from(schema.merchants).where(eq(schema.merchants.id, mid(c)))
    if (!m) throw E.notFound('merchant')
    const [counts] = await db.select({
      total: sql<number>`count(*)::int`,
      published: sql<number>`count(*) filter (where ${schema.products.listingStatus} = 'published')::int`,
      submitted: sql<number>`count(*) filter (where ${schema.products.listingStatus} <> 'draft')::int`,
    }).from(schema.products).where(and(eq(schema.products.merchantId, m.id), eq(schema.products.hidden, false)))
    const steps = [
      { id: 'profile', done: !!(m.taglineAr && m.aboutAr && m.cities.length) },
      { id: 'logo', done: !!m.logoUrl },
      { id: 'iban', done: !!m.iban },
      { id: 'verified', done: !!m.verifiedAt },
      { id: 'product', done: counts.total > 0 },
      { id: 'submitted', done: counts.submitted > 0 },
      { id: 'published', done: counts.published > 0 },
    ]
    return c.json({ steps, done: steps.every((s) => s.done) })
  })

  /* ---- orders ---- */
  .get('/orders', can('orders.read'), v('query', z.object({
    status: z.enum(['placed', 'accepted', 'preparing', 'ready', 'out', 'delivered', 'rejected', 'cancelled', 'open']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })), async (c) => {
    const { status, limit } = c.req.valid('query')
    const where = [eq(schema.subOrders.merchantId, mid(c)), inArray(schema.orders.paymentStatus, ['paid', 'partially_refunded', 'refunded'])]
    if (status === 'open') where.push(inArray(schema.subOrders.status, ['placed', 'accepted', 'preparing', 'ready', 'out']))
    else if (status) where.push(eq(schema.subOrders.status, status))
    const ids = await db.select({ id: schema.orders.id }).from(schema.subOrders)
      .innerJoin(schema.orders, eq(schema.orders.id, schema.subOrders.orderId))
      .where(and(...where)).orderBy(desc(schema.orders.createdAt)).limit(limit)
    return c.json({ items: await orders.loadOrders(ids.map((r) => r.id), 'merchant', mid(c)) })
  })
  .get('/orders/:id', can('orders.read'), async (c) => {
    // Only orders that contain a part for this store exist from the store's point of view.
    const [part] = await db.select({ id: schema.subOrders.id }).from(schema.subOrders).where(and(eq(schema.subOrders.orderId, c.req.param('id')), eq(schema.subOrders.merchantId, mid(c))))
    if (!part) throw E.notFound('order')
    const o = await orders.loadOrder(c.req.param('id'), 'merchant', mid(c))
    if (!o || !Object.keys(o.sub).length) throw E.notFound('order')
    return c.json({ order: o })
  })
  .post('/orders/:id/status', can('orders.fulfil'), v('json', z.object({
    to: z.enum(['accepted', 'preparing', 'ready', 'out', 'delivered', 'rejected', 'exception']).optional(),
    note: z.string().trim().max(300).optional(),
  })), async (c) => {
    const { to, note } = c.req.valid('json')
    const id = c.req.param('id')
    const r = await orders.setSubStatus(id, mid(c), to, userOf(c).sub, { note })
    if (r.changed) await audit(c, { action: 'order.status', entityType: 'order', entityId: id, after: { status: r.status, note: note ?? null } })
    return c.json({ ...r, order: await orders.loadOrder(id, 'merchant', mid(c)) })
  })
  /** Courier hand-over details shown to the customer (tracking link) and to support. */
  .patch('/orders/:id/delivery', can('orders.fulfil'), v('json', z.object({
    courierName: z.string().trim().max(80).nullable().optional(), trackingRef: z.string().trim().max(80).nullable().optional(),
    trackingUrl: z.string().trim().url().max(400).refine((u) => u.startsWith('https://'), 'Use an https link').nullable().optional(),
  })), async (c) => {
    const id = c.req.param('id')
    const b = c.req.valid('json')
    const r = await db.update(schema.subOrders).set({ ...b, updatedAt: new Date() }).where(and(eq(schema.subOrders.orderId, id), eq(schema.subOrders.merchantId, mid(c)))).returning({ id: schema.subOrders.id })
    if (!r.length) throw E.notFound('order')
    await audit(c, { action: 'order.delivery_details', entityType: 'order', entityId: id, after: b })
    await publish({ type: 'order.status', orderId: id, merchantId: mid(c), status: 'delivery_details', at: new Date().toISOString() })
    return c.json({ order: await orders.loadOrder(id, 'merchant', mid(c)) })
  })
  .get('/stream', can('orders.read'), (c) => {
    const m = mid(c)
    return sse(c, (e) => (e.type === 'order.status' && e.merchantId === m) || ((e.type === 'order.paid' || e.type === 'order.cancelled') && e.merchantIds.includes(m)))
  })

  /* ---- products ---- */
  .get('/products', can('products.read'), async (c) => {
    const rows = await db.select().from(schema.products).where(and(eq(schema.products.merchantId, mid(c)), eq(schema.products.hidden, false))).orderBy(desc(schema.products.createdAt))
    return c.json({ items: rows.map(merchantProduct), rules: settings().catalog })
  })
  .post('/products', can('products.manage'), v('json', zProductInput.extend(zWriteMeta.shape)), async (c) => {
    const { aiAccepted, submit, ...b } = c.req.valid('json')
    const id = `p_${randomToken(8).toLowerCase().replace(/[^a-z0-9]/g, '')}`
    const vals = productValues(b)
    const byAdmin = userOf(c).role === 'admin'
    const now = new Date()
    await assertSkuFree(mid(c), b.sku ?? null)
    let row = await db.transaction(async (tx) => {
      const [row] = await tx.insert(schema.products).values({
        ...vals, id, merchantId: mid(c), art: vals.art ?? { k: 'giftbox', c: 0 },
        nameAr: b.name.ar, nameEn: b.name.en, category: b.category, priceHalalas: toHalalas(b.price), stock: b.stock,
        aiAssisted: aiAccepted ?? [],
        // Products created by the platform on a store's behalf are approved by definition.
        listingStatus: byAdmin ? 'published' : 'draft', ...(byAdmin ? { reviewedAt: now, publishedAt: now, submittedAt: now } : {}),
      } as typeof schema.products.$inferInsert).returning()
      await recordMovement(tx, { productId: id, delta: b.stock, reason: 'opening_balance', stockAfter: b.stock, actorUserId: userOf(c).sub })
      await logListing(tx, row, { action: byAdmin ? 'admin_create' : 'create', to: row.listingStatus, actor: actorOf(c) })
      return row
    })
    await audit(c, { action: 'product.create', entityType: 'product', entityId: id, after: { name: b.name, price: b.price, stock: b.stock, status: row.listingStatus, byAdmin, aiAccepted: aiAccepted ?? [] } })
    if (submit && !byAdmin) row = await submitListing(row, actorOf(c))
    await catalogChanged()
    return c.json({ product: merchantProduct(row) }, 201)
  })
  .patch('/products/:id', can('products.manage'), v('json', zProductInput.partial().extend(zWriteMeta.shape)), async (c) => {
    const id = c.req.param('id')
    const cur = await ownProduct(c, id)
    const { aiAccepted, submit, ...body } = c.req.valid('json')
    if (body.sku !== undefined && body.sku !== cur.sku) await assertSkuFree(mid(c), body.sku ?? null, id)
    const trusted = await storeTrusted(mid(c))
    const r = await db.transaction(async (tx) => {
      const r = await merchantEdit(tx, cur, body, actorOf(c), { trusted })
      if (aiAccepted?.length) await tx.update(schema.products).set({ aiAssisted: [...new Set([...cur.aiAssisted, ...aiAccepted])] }).where(eq(schema.products.id, id))
      if (body.stock !== undefined && r.row.stock !== cur.stock) await recordMovement(tx, { productId: id, delta: r.row.stock - cur.stock, reason: 'store_adjust', stockAfter: r.row.stock, actorUserId: userOf(c).sub })
      return r
    })
    let row = r.row
    const snap = (x: typeof cur) => ({ price: x.priceHalalas / 100, stock: x.stock, active: x.active, status: x.listingStatus })
    await audit(c, { action: 'product.update', entityType: 'product', entityId: id, before: snap(cur), after: { ...snap(row), fields: r.keys, heldForReview: r.held, aiAccepted: aiAccepted ?? [] } })
    if (r.held.length) await notifyReviewers(row, cur.listingStatus === 'published' ? 'revision' : 'listing')
    if (submit) row = await submitListing(row, actorOf(c))
    await catalogChanged()
    return c.json({ product: merchantProduct(row), heldForReview: r.held })
  })
  .post('/products/:id/submit', can('products.manage'), async (c) => {
    const row = await submitListing(await ownProduct(c, c.req.param('id')), actorOf(c))
    await audit(c, { action: 'product.submit', entityType: 'product', entityId: row.id, after: { status: row.listingStatus } })
    await catalogChanged()
    return c.json({ product: merchantProduct(row) })
  })
  .post('/products/:id/withdraw', can('products.manage'), async (c) => {
    const row = await withdrawListing(await ownProduct(c, c.req.param('id')), actorOf(c))
    await audit(c, { action: 'product.withdraw', entityType: 'product', entityId: row.id })
    return c.json({ product: merchantProduct(row) })
  })
  .post('/products/:id/publish', can('products.manage'), async (c) => {
    const row = await publishListing(await ownProduct(c, c.req.param('id')), actorOf(c))
    await audit(c, { action: 'product.publish', entityType: 'product', entityId: row.id })
    await catalogChanged()
    return c.json({ product: merchantProduct(row) })
  })
  .delete('/products/:id/revision', can('products.manage'), async (c) => {
    const row = await discardRevision(await ownProduct(c, c.req.param('id')), actorOf(c))
    await audit(c, { action: 'product.revision_discard', entityType: 'product', entityId: row.id })
    return c.json({ product: merchantProduct(row) })
  })
  .get('/products/:id/history', can('products.read'), async (c) => {
    const p = await ownProduct(c, c.req.param('id'))
    return c.json({ items: await listingHistory(p.id) })
  })
  .get('/products/:id/inventory', can('products.read'), async (c) => {
    const id = c.req.param('id')
    const [p] = await db.select({ id: schema.products.id, stock: schema.products.stock }).from(schema.products).where(and(eq(schema.products.id, id), eq(schema.products.merchantId, mid(c))))
    if (!p) throw E.notFound('product')
    const items = await movementsFor(id)
    return c.json({ stock: p.stock, items: items.map((m) => ({ ...m, createdAt: m.createdAt.getTime() })) })
  })
  /** Rule-based writing help (simulated AI). Nothing is saved until the merchant applies it. */
  .post('/ai/product-assist', can('products.manage'), v('json', zAssistInput), async (c) => {
    if (!settings().ai.productAssistEnabled) throw new ApiError(403, 'feature_disabled', 'مساعد المنتجات متوقف حالياً', 'The product assistant is switched off')
    const [m] = await db.select().from(schema.merchants).where(eq(schema.merchants.id, mid(c)))
    return c.json(productAssist(c.req.valid('json'), m ? { ar: m.nameAr, en: m.nameEn } : null))
  })
  .delete('/products/:id', can('products.manage'), async (c) => {
    const r = await db.update(schema.products).set({ active: false, updatedAt: new Date() })
      .where(and(eq(schema.products.id, c.req.param('id')), eq(schema.products.merchantId, mid(c)))).returning({ id: schema.products.id })
    if (!r.length) throw E.notFound('product')
    await audit(c, { action: 'product.archive', entityType: 'product', entityId: c.req.param('id') })
    await catalogChanged()
    return c.json({ ok: true, archived: true })
  })

  /* ---- stats ---- */
  .get('/stats', can('stats.read'), v('query', z.object({ days: z.coerce.number().int().min(1).max(365).default(30) })), async (c) => {
    return c.json(await salesStats(c.req.valid('query').days, mid(c)))
  })

  /* ---- staff (who works for this store, and in which role) ---- */
  .get('/staff', can('staff.read'), async (c) => {
    const rows = await db.select({ userId: schema.merchantStaff.userId, role: schema.merchantStaff.role, createdAt: schema.merchantStaff.createdAt, name: schema.users.name, phone: schema.users.phone })
      .from(schema.merchantStaff).innerJoin(schema.users, eq(schema.users.id, schema.merchantStaff.userId))
      .where(eq(schema.merchantStaff.merchantId, mid(c))).orderBy(schema.merchantStaff.createdAt)
    return c.json({ items: rows.map((r) => ({ ...r, phone: localPhone(r.phone), createdAt: r.createdAt.getTime() })) })
  })
  .post('/staff', can('staff.manage'), v('json', z.object({ phone: zPhone, name: z.string().trim().min(2).max(60).optional(), role: zStaffRole })), async (c) => {
    const { phone, name, role } = c.req.valid('json')
    const userId = await db.transaction(async (tx) => {
      let [u] = await tx.select().from(schema.users).where(eq(schema.users.phone, phone))
      if (u && (u.role === 'admin' || (u.role === 'merchant' && u.merchantId !== mid(c))))
        throw E.conflict('user_unavailable', 'هذا الرقم مرتبط بحساب آخر', 'This number already belongs to another store or an admin')
      if (u?.role === 'merchant') throw E.conflict('already_staff', 'هذا الشخص ضمن فريق المتجر', 'Already on this store\'s team')
      if (!u) [u] = await tx.insert(schema.users).values({ phone, name: name ?? null, role: 'merchant', merchantId: mid(c) }).returning()
      else await tx.update(schema.users).set({ role: 'merchant', merchantId: mid(c), ...(name && !u.name ? { name } : {}) }).where(eq(schema.users.id, u.id))
      await tx.insert(schema.merchantStaff).values({ merchantId: mid(c), userId: u.id, role, invitedBy: userOf(c).sub })
      await audit(c, { action: 'staff.add', entityType: 'user', entityId: u.id, after: { role } }, tx)
      return u.id
    })
    return c.json({ userId, role }, 201)
  })
  .patch('/staff/:userId', can('staff.manage'), v('json', z.object({ role: zStaffRole })), async (c) => {
    const userId = c.req.param('userId')
    const { role } = c.req.valid('json')
    await db.transaction(async (tx) => {
      const team = await tx.select().from(schema.merchantStaff).where(eq(schema.merchantStaff.merchantId, mid(c))).for('update')
      const member = team.find((m) => m.userId === userId)
      if (!member) throw E.notFound('staff member')
      if (member.role === 'owner' && role !== 'owner' && team.filter((m) => m.role === 'owner').length === 1)
        throw E.conflict('last_owner', 'لا بد من مالك واحد على الأقل', 'A store needs at least one owner')
      await tx.update(schema.merchantStaff).set({ role }).where(eq(schema.merchantStaff.id, member.id))
      await audit(c, { action: 'staff.role', entityType: 'user', entityId: userId, before: { role: member.role }, after: { role } }, tx)
    })
    return c.json({ userId, role })
  })
  .delete('/staff/:userId', can('staff.manage'), async (c) => {
    const userId = c.req.param('userId')
    await db.transaction(async (tx) => {
      const team = await tx.select().from(schema.merchantStaff).where(eq(schema.merchantStaff.merchantId, mid(c))).for('update')
      const member = team.find((m) => m.userId === userId)
      if (!member) throw E.notFound('staff member')
      if (member.role === 'owner' && team.filter((m) => m.role === 'owner').length === 1)
        throw E.conflict('last_owner', 'لا بد من مالك واحد على الأقل', 'A store needs at least one owner')
      await tx.delete(schema.merchantStaff).where(eq(schema.merchantStaff.id, member.id))
      await tx.update(schema.users).set({ role: 'customer', merchantId: null }).where(eq(schema.users.id, userId))
      await tx.update(schema.refreshTokens).set({ revokedAt: new Date() }).where(and(eq(schema.refreshTokens.userId, userId), isNull(schema.refreshTokens.revokedAt)))
      await audit(c, { action: 'staff.remove', entityType: 'user', entityId: userId, before: { role: member.role } }, tx)
    })
    return c.json({ ok: true })
  })

  /* ---- returns ---- */
  .get('/returns', can('orders.read'), v('query', z.object({ status: z.enum(['requested', 'approved', 'rejected', 'refunded']).optional() })), async (c) => {
    const { status } = c.req.valid('query')
    const rows = await db.select().from(schema.returnRequests).where(and(eq(schema.returnRequests.merchantId, mid(c)), status ? eq(schema.returnRequests.status, status) : undefined)).orderBy(desc(schema.returnRequests.createdAt))
    return c.json({ items: rows.map((r) => ({ ...r, amount: toSar(r.amount ?? 0), createdAt: r.createdAt.getTime(), resolvedAt: r.resolvedAt?.getTime() ?? null })) })
  })
  .post('/returns/:id/resolve', can('returns.manage'), v('json', z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(300).optional(), amount: z.number().positive().optional() })), async (c) => {
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('return')
    const b = c.req.valid('json')
    const status = await resolveReturn(id, userOf(c).sub, { ...b, amount: b.amount !== undefined ? toHalalas(b.amount) : undefined }, mid(c))
    await audit(c, { action: 'return.resolve', entityType: 'return', entityId: id, after: { ...b, status } })
    return c.json({ status })
  })

  /* ---- reviews ---- */
  .get('/reviews', can('products.read'), async (c) => {
    const rows = await db.select().from(schema.reviews).where(eq(schema.reviews.merchantId, mid(c))).orderBy(desc(schema.reviews.createdAt)).limit(200)
    return c.json({ items: rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime() })) })
  })
  .post('/reviews/:id/reply', can('reviews.reply'), v('json', z.object({ reply: z.string().trim().min(2).max(600) })), async (c) => {
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('review')
    const [r] = await db.update(schema.reviews).set({ merchantReply: c.req.valid('json').reply }).where(and(eq(schema.reviews.id, id), eq(schema.reviews.merchantId, mid(c)))).returning()
    if (!r) throw E.notFound('review')
    await audit(c, { action: 'review.reply', entityType: 'review', entityId: id })
    return c.json({ review: r })
  })

  /* ---- store coupons (funded by the store, apply to its items only) ---- */
  .get('/promos', can('promos.manage'), async (c) => {
    const rows = await db.select().from(schema.promoCodes).where(eq(schema.promoCodes.merchantId, mid(c))).orderBy(desc(schema.promoCodes.createdAt))
    return c.json({ items: rows.map((p) => ({ ...p, maxDiscount: p.maxDiscount == null ? null : toSar(p.maxDiscount), minSubtotal: toSar(p.minSubtotal), expiresAt: p.expiresAt?.getTime() ?? null })) })
  })
  .put('/promos/:code', can('promos.manage'), v('json', z.object({
    title: z.string().trim().max(80).optional(), percent: z.number().int().min(1).max(70), maxDiscount: z.number().positive().nullable().default(null),
    minSubtotal: z.number().min(0).default(0), usageLimit: z.number().int().positive().nullable().default(null), active: z.boolean().default(true), expiresAt: z.string().datetime().nullable().default(null),
  })), async (c) => {
    const code = c.req.param('code').trim().toUpperCase()
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw E.badRequest('invalid_code', 'كود غير صالح', 'Codes use A–Z, 0–9, _ or - (3–30 chars)')
    const [existing] = await db.select().from(schema.promoCodes).where(eq(schema.promoCodes.code, code))
    if (existing && existing.merchantId !== mid(c)) throw E.conflict('code_taken', 'هذا الكود مستخدم', 'This code is already in use')
    const b = c.req.valid('json')
    const vals = { merchantId: mid(c), title: b.title ?? null, percent: b.percent, maxDiscount: b.maxDiscount == null ? null : toHalalas(b.maxDiscount), minSubtotal: toHalalas(b.minSubtotal), usageLimit: b.usageLimit, active: b.active, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }
    const [p] = await db.insert(schema.promoCodes).values({ code, ...vals }).onConflictDoUpdate({ target: schema.promoCodes.code, set: vals }).returning()
    await audit(c, { action: 'store_promo.upsert', entityType: 'promo_code', entityId: code, after: b })
    return c.json({ promo: { ...p, minSubtotal: toSar(p.minSubtotal) } })
  })

  /* ---- finance: balance & settlements ---- */
  .get('/finance', can('finance.read'), async (c) => {
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)
    const [pending, rows] = await Promise.all([preview(mid(c), today), db.select().from(schema.settlements).where(eq(schema.settlements.merchantId, mid(c))).orderBy(desc(schema.settlements.createdAt))])
    return c.json({ pending, settlements: rows.map(settlementView) })
  })

