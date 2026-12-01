import { Hono } from 'hono'
import { z } from 'zod'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { type AppEnv, v, requireAuth, userOf, rateLimit } from '../lib/http'
import { zCategory, zCity, zPhone, zIban, maskIban } from '../lib/schemas'
import { privateStorage, sniffDocument } from '../providers/storage'
import { adminCan } from '../lib/permissions'
import { loadAdminRole } from '../lib/http'

const zDocs = z.array(z.object({ kind: z.enum(['cr', 'id', 'iban', 'license', 'other']), url: z.string().regex(/^docs\/\d{4}-\d{2}\/[A-Za-z0-9_-]+\.(pdf|jpg|png|webp)$/), name: z.string().trim().min(1).max(120) })).max(8)
const zEditable = z.object({
  storeNameAr: z.string().trim().min(2).max(60).optional(), storeNameEn: z.string().trim().min(2).max(60).optional(),
  categories: z.array(zCategory).min(1).max(6).optional(), cities: z.array(zCity).min(1).optional(),
  email: z.string().email().max(120).optional(), crNumber: z.string().trim().regex(/^\d{10}$/, 'Commercial registration is 10 digits').optional(),
  about: z.string().trim().max(1000).optional(), iban: zIban.optional(), documents: zDocs.optional(),
})
const view = (a: typeof schema.merchantApplications.$inferSelect) => ({ ...a, phone: localPhone(a.phone), iban: maskIban(a.iban) })
import { E } from '../lib/errors'
import { localPhone } from '../lib/phone'
import { notifyUsers } from '../services/inbox'
import { adminsWith } from './engage'

/** Merchants apply to sell on LAMMA; an admin approves (creating the store) or rejects. */
export const applicationRoutes = new Hono<AppEnv>()
  .use(requireAuth())
  .post('/', rateLimit('apply', 5, 3600e3), v('json', z.object({
    storeNameAr: z.string().trim().min(2).max(60), storeNameEn: z.string().trim().min(2).max(60),
    categories: z.array(zCategory).min(1).max(6), cities: z.array(zCity).min(1),
    contactName: z.string().trim().min(2).max(60), phone: zPhone, email: z.string().email().max(120).optional(),
    crNumber: z.string().trim().regex(/^\d{10}$/, 'Commercial registration is 10 digits').optional(),
    about: z.string().trim().max(1000).default(''),
    iban: zIban.optional(),
    documents: zDocs.optional(),
  })), async (c) => {
    const userId = userOf(c).sub
    const [pending] = await db.select({ id: schema.merchantApplications.id }).from(schema.merchantApplications)
      .where(and(eq(schema.merchantApplications.userId, userId), eq(schema.merchantApplications.status, 'pending')))
    if (pending) throw E.conflict('application_pending', 'لديك طلب قيد المراجعة', 'You already have an application under review')
    const [a] = await db.insert(schema.merchantApplications).values({ ...c.req.valid('json'), userId }).returning()
    await notifyUsers(await adminsWith(['super', 'ops']), { type: 'admin.application', title: { ar: `طلب انضمام متجر: ${a.storeNameAr}`, en: `Store application: ${a.storeNameEn}` }, link: '/dashboard/admin' })
    return c.json({ application: view(a) }, 201)
  })
  .get('/mine', async (c) => {
    const rows = await db.select().from(schema.merchantApplications).where(eq(schema.merchantApplications.userId, userOf(c).sub)).orderBy(desc(schema.merchantApplications.createdAt))
    return c.json({ items: rows.map(view) })
  })
  /** Applicant updates an application the platform asked about (needs_info) — it goes back for review. */
  .patch('/:id', v('json', zEditable), async (c) => {
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('application')
    const b = c.req.valid('json')
    const [a] = await db.update(schema.merchantApplications).set({ ...b, status: 'pending', reviewNote: null })
      .where(and(eq(schema.merchantApplications.id, id), eq(schema.merchantApplications.userId, userOf(c).sub), inArray(schema.merchantApplications.status, ['pending', 'needs_info']))).returning()
    if (!a) throw E.notFound('application')
    await notifyUsers(await adminsWith(['super', 'ops']), { type: 'admin.application', title: { ar: `تحديث طلب متجر: ${a.storeNameAr}`, en: `Store application updated: ${a.storeNameEn}` }, link: '/dashboard/admin' })
    return c.json({ application: view(a) })
  })
  /** Verification document (CR certificate, ID, IBAN letter): PDF, JPG, PNG or WebP up to 5 MB. Stored privately. */
  .post('/documents', rateLimit('apply-doc', 30, 3600e3), async (c) => {
    const form = await c.req.parseBody()
    const file = form.file
    if (!(file instanceof File)) throw E.badRequest('file_required', 'أرفق الملف', 'Attach the file in the "file" field')
    if (file.size > 5 * 1024 * 1024) throw E.badRequest('file_too_large', 'الحد الأقصى ٥ ميجابايت', 'Maximum size is 5 MB')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const ext = sniffDocument(bytes)
    if (!ext) throw E.badRequest('unsupported_type', 'الصيغ المدعومة: PDF و JPG و PNG', 'Supported formats: PDF, JPG, PNG, WebP')
    const { key } = await privateStorage.put('docs', ext, bytes)
    return c.json({ key, name: file.name.slice(0, 120) }, 201)
  })
  /** Download a verification document: its applicant, or reviewers. */
  .get('/documents/:a/:b/:c', async (c) => {
    const key = `${c.req.param('a')}/${c.req.param('b')}/${c.req.param('c')}`
    const u = userOf(c)
    let allowed = false
    if (u.role === 'admin') allowed = adminCan(await loadAdminRole(u.sub), 'applications.review')
    if (!allowed) {
      const [own] = await db.select({ id: schema.merchantApplications.id }).from(schema.merchantApplications)
        .where(and(eq(schema.merchantApplications.userId, u.sub), sql`${schema.merchantApplications.documents} @> ${JSON.stringify([{ url: key }])}::jsonb`))
      allowed = !!own
    }
    if (!allowed) throw E.notFound('document')
    const data = await privateStorage.get(key)
    if (!data) throw E.notFound('document')
    const ext = key.split('.').pop()!
    c.header('Content-Type', ext === 'pdf' ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext}`)
    c.header('Cache-Control', 'private, no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    return c.body(new Uint8Array(data))
  })
