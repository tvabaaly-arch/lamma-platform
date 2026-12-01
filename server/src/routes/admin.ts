import { Hono } from 'hono'
import { z } from 'zod'
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { type AppEnv, v, requireAuth, requireAdmin, userOf } from '../lib/http'
import { audit } from '../lib/audit'
import { E } from '../lib/errors'
import { toHalalas, toSar } from '../lib/money'
import { localPhone } from '../lib/phone'
import { randomToken } from '../lib/crypto'
import { publish } from '../lib/events'
import { refreshCatalog, rowToMerchant } from '../services/catalog'
import { publicUser } from '../services/auth'
import * as orders from '../services/orders'
import { adminStats } from '../services/stats'
import { refundOrder, paymentsFor } from '../services/payments'
import { allZones, upsertZone, getZone } from '../services/delivery'
import { zCity, maskIban } from '../lib/schemas'

const zVerification = z.object({ cr: z.boolean(), iban: z.boolean(), contact: z.boolean(), documents: z.boolean() })
import { onMerchantApproved } from '../services/notify'
import { notifyUsers } from '../services/inbox'

async function catalogChanged() {
  await refreshCatalog()
  await publish({ type: 'catalog.changed', at: new Date().toISOString() })
}

const merchantAdminView = async (ids?: string[]) => {
  const rows = await db.select().from(schema.merchants).where(ids ? inArray(schema.merchants.id, ids) : undefined).orderBy(schema.merchants.createdAt)
  const counts = await db.select({ m: schema.products.merchantId, n: sql<number>`count(*)::int` }).from(schema.products)
    .where(and(eq(schema.products.active, true), eq(schema.products.hidden, false))).groupBy(schema.products.merchantId)
  return rows.map((m) => ({
    ...rowToMerchant(m), status: m.status, isPlaceholder: m.isPlaceholder, contactPhone: m.contactPhone, contactEmail: m.contactEmail,
    catalogTrusted: m.catalogTrusted, verified: !!m.verifiedAt, iban: maskIban(m.iban), logoUrl: m.logoUrl,
    crNumber: m.crNumber, createdAt: m.createdAt.getTime(), productCount: counts.find((x) => x.m === m.id)?.n ?? 0,
  }))
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'store'

export const adminRoutes = new Hono<AppEnv>()
  .use(requireAuth('admin'))

  .get('/stats', requireAdmin('stats.read'), v('query', z.object({ days: z.coerce.number().int().min(1).max(365).default(30) })), async (c) => {
    return c.json(await adminStats(c.req.valid('query').days))
  })

  /* ---- merchants ---- */
  .get('/merchants', requireAdmin('merchants.read'), v('query', z.object({ status: z.enum(['active', 'pending', 'suspended']).optional(), placeholder: z.enum(['true', 'false']).optional() })), async (c) => {
    const { status, placeholder } = c.req.valid('query')
    let items = await merchantAdminView()
    if (status) items = items.filter((m) => m.status === status)
    if (placeholder) items = items.filter((m) => m.isPlaceholder === (placeholder === 'true'))
    return c.json({ items })
  })
  .patch('/merchants/:id', requireAdmin('merchants.manage'), v('json', z.object({
    status: z.enum(['active', 'pending', 'suspended']).optional(),
    commission: z.number().min(0).max(0.5).optional(),
    isPlaceholder: z.boolean().optional(),
    catalogTrusted: z.boolean().optional(),
    verified: z.boolean().optional(),
  })), async (c) => {
    const id = c.req.param('id')
    const [before] = await db.select({ status: schema.merchants.status, commission: schema.merchants.commission, isPlaceholder: schema.merchants.isPlaceholder }).from(schema.merchants).where(eq(schema.merchants.id, id))
    if (!before) throw E.notFound('merchant')
    const { verified, ...rest } = c.req.valid('json')
    const r = await db.update(schema.merchants).set({ ...rest, ...(verified !== undefined ? { verifiedAt: verified ? new Date() : null } : {}), updatedAt: new Date() }).where(eq(schema.merchants.id, id)).returning({ id: schema.merchants.id })
    await audit(c, { action: 'merchant.update', entityType: 'merchant', entityId: id, merchantId: id, before, after: c.req.valid('json') })
    await catalogChanged()
    return c.json({ merchant: (await merchantAdminView([r[0].id]))[0] })
  })
  /** E.g. hide every temporary demo merchant once real merchants are live: { status: "suspended", placeholdersOnly: true }. */
  .post('/merchants/bulk-status', requireAdmin('merchants.manage'), v('json', z.object({
    status: z.enum(['active', 'pending', 'suspended']),
    ids: z.array(z.string()).max(500).optional(),
    placeholdersOnly: z.boolean().optional(),
  }).refine((b) => b.ids?.length || b.placeholdersOnly, 'Pass ids or placeholdersOnly')), async (c) => {
    const { status, ids, placeholdersOnly } = c.req.valid('json')
    const where = [ids?.length ? inArray(schema.merchants.id, ids) : undefined, placeholdersOnly ? eq(schema.merchants.isPlaceholder, true) : undefined].filter(Boolean)
    const r = await db.update(schema.merchants).set({ status, updatedAt: new Date() }).where(and(...where)).returning({ id: schema.merchants.id })
    await audit(c, { action: 'merchant.bulk_status', entityType: 'merchant', entityId: r.map((x) => x.id).join(',') || '-', after: { status, placeholdersOnly: !!placeholdersOnly, count: r.length } })
    await catalogChanged()
    return c.json({ updated: r.map((x) => x.id) })
  })

  /* ---- merchant applications ---- */
  .get('/applications', requireAdmin('applications.review'), v('query', z.object({ status: z.enum(['pending', 'approved', 'rejected', 'needs_info']).optional() })), async (c) => {
    const { status } = c.req.valid('query')
    const rows = await db.select().from(schema.merchantApplications).where(status ? eq(schema.merchantApplications.status, status) : undefined).orderBy(desc(schema.merchantApplications.createdAt))
    return c.json({ items: rows.map((a) => ({ ...a, phone: localPhone(a.phone), iban: maskIban(a.iban) })) })
  })
  /** Verification checklist recorded by the reviewer (documents, payout account, contact). */
  .patch('/applications/:id/verification', requireAdmin('applications.review'), v('json', zVerification.partial()), async (c) => {
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('application')
    const [a] = await db.select().from(schema.merchantApplications).where(eq(schema.merchantApplications.id, id))
    if (!a) throw E.notFound('application')
    const verification = { ...a.verification, ...c.req.valid('json') }
    await db.update(schema.merchantApplications).set({ verification }).where(eq(schema.merchantApplications.id, id))
    await audit(c, { action: 'application.verify', entityType: 'merchant_application', entityId: id, before: a.verification, after: verification })
    return c.json({ verification })
  })
  /** Ask the applicant for more information (they edit the application and resubmit). */
  .post('/applications/:id/request-info', requireAdmin('applications.review'), v('json', z.object({ note: z.string().trim().min(3).max(500) })), async (c) => {
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('application')
    const [a] = await db.update(schema.merchantApplications).set({ status: 'needs_info', reviewNote: c.req.valid('json').note, reviewedAt: new Date() })
      .where(and(eq(schema.merchantApplications.id, id), eq(schema.merchantApplications.status, 'pending'))).returning()
    if (!a) throw E.conflict('not_pending', 'الطلب ليس قيد المراجعة', 'The application is not pending')
    await audit(c, { action: 'application.request_info', entityType: 'merchant_application', entityId: id, after: { note: a.reviewNote } })
    await notifyUsers([a.userId], { type: 'store.needs_info', title: { ar: 'طلب متجرك يحتاج معلومات إضافية', en: 'Your store application needs more information' }, body: { ar: a.reviewNote!, en: a.reviewNote! }, link: '/sell' })
    return c.json({ ok: true })
  })
  .post('/applications/:id/approve', requireAdmin('applications.review'), v('json', z.object({ commission: z.number().min(0).max(0.5).default(0.15), merchantId: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(), verification: zVerification.partial().optional() })), async (c) => {
    const { commission, merchantId, verification: checks } = c.req.valid('json')
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('application')
    const result = await db.transaction(async (tx) => {
      const [a] = await tx.select().from(schema.merchantApplications).where(eq(schema.merchantApplications.id, id)).for('update')
      if (!a) throw E.notFound('application')
      if (a.status !== 'pending') throw E.conflict('already_reviewed', 'تمت مراجعة الطلب مسبقاً', 'This application was already reviewed')
      const verification = { ...a.verification, ...checks }
      const open = (Object.keys(verification) as (keyof typeof verification)[]).filter((k) => !verification[k])
      if (open.length) throw E.badRequest('verification_incomplete', `أكمل التحقق قبل الاعتماد: ${open.join('، ')}`, `Complete verification before approving: ${open.join(', ')}`, { open })
      const mid = merchantId ?? `${slug(a.storeNameEn)}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`
      const [exists] = await tx.select({ id: schema.merchants.id }).from(schema.merchants).where(eq(schema.merchants.id, mid))
      if (exists) throw E.conflict('merchant_id_taken', 'معرّف المتجر مستخدم', 'That merchant id is taken')
      await tx.insert(schema.merchants).values({
        id: mid, nameAr: a.storeNameAr, nameEn: a.storeNameEn, aboutAr: a.about, aboutEn: a.about,
        categories: a.categories, cities: a.cities, since: new Date().getFullYear(), initials: a.storeNameAr.trim().charAt(0),
        hue: Math.floor(Math.random() * 5), commission, status: 'active', isPlaceholder: false,
        contactPhone: a.phone, contactEmail: a.email, crNumber: a.crNumber, prepTimeAr: '٢٤ ساعة', prepTimeEn: '24 hours',
        iban: a.iban, verifiedAt: new Date(),
      })
      await tx.update(schema.merchantApplications).set({ status: 'approved', merchantId: mid, reviewedAt: new Date(), verification }).where(eq(schema.merchantApplications.id, a.id))
      const promoted = await tx.update(schema.users).set({ role: 'merchant', merchantId: mid }).where(and(eq(schema.users.id, a.userId), sql`${schema.users.role} <> 'admin'`)).returning({ id: schema.users.id })
      if (promoted.length) await tx.insert(schema.merchantStaff).values({ merchantId: mid, userId: a.userId, role: 'owner' }).onConflictDoUpdate({ target: schema.merchantStaff.userId, set: { merchantId: mid, role: 'owner' } })
      return { mid, a }
    })
    await audit(c, { action: 'application.approve', entityType: 'merchant_application', entityId: id, merchantId: result.mid, after: { merchantId: result.mid, commission, verification: { ...result.a.verification, ...checks } } })
    await catalogChanged()
    onMerchantApproved({ email: result.a.email, storeNameAr: result.a.storeNameAr, contactName: result.a.contactName }) // after commit
    await notifyUsers([result.a.userId], { type: 'store.approved', title: { ar: `تم اعتماد متجرك ${result.a.storeNameAr}`, en: `Your store ${result.a.storeNameEn} is approved` }, body: { ar: 'سجّل الدخول من جديد لفتح لوحة التاجر', en: 'Sign in again to open the merchant hub' }, link: '/dashboard/merchant' })
    return c.json({ merchant: (await merchantAdminView([result.mid]))[0] })
  })
  .post('/applications/:id/reject', requireAdmin('applications.review'), v('json', z.object({ note: z.string().trim().min(2).max(500) })), async (c) => {
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('application')
    const r = await db.update(schema.merchantApplications).set({ status: 'rejected', reviewNote: c.req.valid('json').note, reviewedAt: new Date() })
      .where(and(eq(schema.merchantApplications.id, id), inArray(schema.merchantApplications.status, ['pending', 'needs_info']))).returning({ id: schema.merchantApplications.id, userId: schema.merchantApplications.userId })
    if (!r.length) throw E.notFound('application')
    await audit(c, { action: 'application.reject', entityType: 'merchant_application', entityId: id, after: { note: c.req.valid('json').note } })
    await notifyUsers([r[0].userId], { type: 'store.rejected', title: { ar: 'تعذّر قبول طلب متجرك', en: 'Your store application was not approved' }, body: { ar: c.req.valid('json').note, en: c.req.valid('json').note }, link: '/sell' })
    return c.json({ ok: true })
  })

  /* ---- orders ---- */
  .get('/orders', requireAdmin('orders.read'), v('query', z.object({
    payment: z.enum(['pending', 'paid', 'failed', 'refunded', 'expired', 'partially_refunded']).optional(), merchant: z.string().optional(),
    q: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(50),
  })), async (c) => {
    const { payment, merchant, q, limit } = c.req.valid('query')
    const where = [
      payment ? eq(schema.orders.paymentStatus, payment) : undefined,
      merchant ? sql`exists (select 1 from sub_orders s where s.order_id = ${schema.orders.id} and s.merchant_id = ${merchant})` : undefined,
      q ? or(ilike(schema.orders.id, `%${q}%`), ilike(schema.orders.senderName, `%${q}%`)) : undefined,
    ].filter(Boolean)
    const ids = await db.select({ id: schema.orders.id }).from(schema.orders).where(where.length ? and(...where) : undefined).orderBy(desc(schema.orders.createdAt)).limit(limit)
    return c.json({ items: await orders.loadOrders(ids.map((r) => r.id), 'admin') })
  })
  .post('/orders/:id/status', requireAdmin('orders.manage'), v('json', z.object({ merchantId: z.string(), to: z.enum(['placed', 'accepted', 'preparing', 'ready', 'out', 'delivered', 'rejected', 'cancelled']), note: z.string().max(300).optional() })), async (c) => {
    const { merchantId, to, note } = c.req.valid('json')
    const r = await orders.setSubStatus(c.req.param('id'), merchantId, to, userOf(c).sub, { force: true, note })
    await audit(c, { action: 'order.status_override', entityType: 'order', entityId: c.req.param('id'), merchantId, after: { to, note: note ?? null } })
    return c.json({ ...r, order: await orders.loadOrder(c.req.param('id'), 'admin') })
  })
  .post('/orders/:id/cancel', requireAdmin('orders.manage'), async (c) => {
    await orders.cancelOrder(c.req.param('id'), userOf(c).sub, { admin: true })
    await audit(c, { action: 'order.cancel', entityType: 'order', entityId: c.req.param('id') })
    return c.json({ order: await orders.loadOrder(c.req.param('id'), 'admin') })
  })

  /** Refund the remainder, one store's part (subOrderId) or a custom amount (SAR). */
  .post('/orders/:id/refunds', requireAdmin('refunds.manage'), v('json', z.object({
    amount: z.number().positive().max(1_000_000).optional(), subOrderId: z.number().int().positive().optional(), reason: z.string().trim().min(3).max(300),
  })), async (c) => {
    const b = c.req.valid('json')
    const id = c.req.param('id')
    const r = await refundOrder(id, { amount: b.amount !== undefined ? toHalalas(b.amount) : undefined, subOrderId: b.subOrderId, reason: b.reason, requestedBy: userOf(c).sub })
    await audit(c, { action: 'order.refund', entityType: 'order', entityId: id, after: { amount: toSar(r.amount), subOrderId: b.subOrderId ?? null, reason: b.reason, status: r.status } })
    return c.json({ refund: { id: r.id, amount: toSar(r.amount), status: r.status }, order: await orders.loadOrder(id, 'admin') }, 201)
  })
  .get('/orders/:id/payments', requireAdmin('refunds.manage'), async (c) => {
    const rows = await paymentsFor(c.req.param('id'))
    return c.json({ items: rows.map(({ checkoutToken: _t, ...p }) => ({ ...p, amount: toSar(p.amount), createdAt: p.createdAt.getTime(), paidAt: p.paidAt?.getTime() ?? null })) })
  })

  /* ---- delivery zones ---- */
  .get('/zones', requireAdmin('zones.manage'), (c) => c.json({ items: allZones().map((z) => ({ ...z, fee: toSar(z.fee) })) }))
  .put('/zones/:code', requireAdmin('zones.manage'), v('json', z.object({
    city: zCity, nameAr: z.string().trim().min(2).max(60), nameEn: z.string().trim().min(2).max(60),
    districts: z.array(z.string().trim().min(2).max(60)).max(200), fee: z.number().min(0).max(500), minLeadHours: z.number().int().min(0).max(72).default(0),
    active: z.boolean().default(true), sort: z.number().int().min(0).max(1000).default(0),
  })), async (c) => {
    const code = c.req.param('code')
    if (!/^[a-z0-9-]{2,40}$/.test(code)) throw E.badRequest('invalid_code', 'رمز غير صالح', 'Zone codes use a–z, 0–9 and -')
    const b = c.req.valid('json')
    const before = await getZone(code)
    const zone = await upsertZone(code, { ...b, fee: toHalalas(b.fee) })
    await audit(c, { action: 'zone.upsert', entityType: 'delivery_zone', entityId: code, before: before ? { ...before, fee: toSar(before.fee) } : null, after: b })
    return c.json({ zone: { ...zone, fee: toSar(zone.fee) } })
  })

  /* ---- users ---- */
  .get('/users', requireAdmin('users.read'), v('query', z.object({ role: z.enum(['customer', 'merchant', 'admin']).optional(), q: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })), async (c) => {
    const { role, q, limit } = c.req.valid('query')
    const where = [role ? eq(schema.users.role, role) : undefined, q ? or(ilike(schema.users.name, `%${q}%`), ilike(schema.users.phone, `%${q.replace(/^0/, '')}%`)) : undefined].filter(Boolean)
    const rows = await db.select().from(schema.users).where(where.length ? and(...where) : undefined).orderBy(desc(schema.users.createdAt)).limit(limit)
    return c.json({ items: rows.map((u) => ({ ...publicUser(u), adminRole: u.adminRole, blocked: !!u.blockedAt, isDemo: u.isDemo, createdAt: u.createdAt.getTime(), lastLoginAt: u.lastLoginAt?.getTime() ?? null })) })
  })
  .patch('/users/:id', requireAdmin('users.manage'), v('json', z.object({ role: z.enum(['customer', 'merchant', 'admin']), merchantId: z.string().nullable().optional(), adminRole: z.enum(['super', 'ops', 'finance', 'catalog', 'support']).optional() })), async (c) => {
    const { role, merchantId, adminRole } = c.req.valid('json')
    const id = c.req.param('id')
    if (!z.string().uuid().safeParse(id).success) throw E.notFound('user')
    if (id === userOf(c).sub && role !== 'admin') throw E.badRequest('self_demote', 'لا يمكنك إزالة صلاحيتك', "You can't remove your own admin role")
    if (role === 'merchant' && !merchantId) throw E.badRequest('merchant_required', 'حدد المتجر', 'merchantId is required for merchant users')
    if (merchantId) {
      const [m] = await db.select({ id: schema.merchants.id }).from(schema.merchants).where(eq(schema.merchants.id, merchantId))
      if (!m) throw E.notFound('merchant')
    }
    const [before] = await db.select().from(schema.users).where(eq(schema.users.id, id))
    if (!before) throw E.notFound('user')
    const u = await db.transaction(async (tx) => {
      const [u] = await tx.update(schema.users).set({ role, merchantId: role === 'merchant' ? merchantId! : null, adminRole: role === 'admin' ? adminRole ?? before.adminRole ?? 'support' : null }).where(eq(schema.users.id, id)).returning()
      // keep store membership in step with the role
      await tx.delete(schema.merchantStaff).where(eq(schema.merchantStaff.userId, id))
      if (role === 'merchant') await tx.insert(schema.merchantStaff).values({ merchantId: merchantId!, userId: id, role: 'owner', invitedBy: userOf(c).sub })
      await audit(c, { action: 'user.role', entityType: 'user', entityId: id, before: { role: before.role, adminRole: before.adminRole, merchantId: before.merchantId }, after: { role: u.role, adminRole: u.adminRole, merchantId: u.merchantId } }, tx)
      return u
    })
    return c.json({ user: { ...publicUser(u), adminRole: u.adminRole } })
  })

  /* ---- promo codes ---- */
  .get('/promos', requireAdmin('promos.manage'), async (c) => {
    const rows = await db.select().from(schema.promoCodes).orderBy(desc(schema.promoCodes.createdAt))
    return c.json({ items: rows.map((p) => ({ ...p, maxDiscount: p.maxDiscount == null ? null : toSar(p.maxDiscount), minSubtotal: toSar(p.minSubtotal) })) })
  })
  .put('/promos/:code', requireAdmin('promos.manage'), v('json', z.object({
    percent: z.number().int().min(1).max(90), maxDiscount: z.number().positive().nullable().default(null), minSubtotal: z.number().min(0).default(0),
    usageLimit: z.number().int().positive().nullable().default(null), active: z.boolean().default(true), expiresAt: z.string().datetime().nullable().default(null),
  })), async (c) => {
    const code = c.req.param('code').trim().toUpperCase()
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw E.badRequest('invalid_code', 'كود غير صالح', 'Codes use A–Z, 0–9, _ or - (3–30 chars)')
    const b = c.req.valid('json')
    const vals = {
      percent: b.percent, maxDiscount: b.maxDiscount == null ? null : toHalalas(b.maxDiscount), minSubtotal: toHalalas(b.minSubtotal),
      usageLimit: b.usageLimit, active: b.active, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
    }
    const [p] = await db.insert(schema.promoCodes).values({ code, ...vals }).onConflictDoUpdate({ target: schema.promoCodes.code, set: vals }).returning()
    await audit(c, { action: 'promo.upsert', entityType: 'promo_code', entityId: code, after: b })
    return c.json({ promo: { ...p, maxDiscount: p.maxDiscount == null ? null : toSar(p.maxDiscount), minSubtotal: toSar(p.minSubtotal) } })
  })

  /* ---- audit log ---- */
  .get('/audit', requireAdmin('audit.read'), v('query', z.object({
    entityType: z.string().max(40).optional(), entityId: z.string().max(200).optional(), actor: z.string().uuid().optional(),
    action: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(500).default(100),
  })), async (c) => {
    const q = c.req.valid('query')
    const where = [
      q.entityType ? eq(schema.auditEvents.entityType, q.entityType) : undefined,
      q.entityId ? eq(schema.auditEvents.entityId, q.entityId) : undefined,
      q.actor ? eq(schema.auditEvents.actorUserId, q.actor) : undefined,
      q.action ? eq(schema.auditEvents.action, q.action) : undefined,
    ].filter(Boolean)
    const rows = await db.select().from(schema.auditEvents).where(where.length ? and(...where) : undefined).orderBy(desc(schema.auditEvents.id)).limit(q.limit)
    return c.json({ items: rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime() })) })
  })
