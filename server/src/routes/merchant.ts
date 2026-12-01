import { Hono } from 'hono'
import { z } from 'zod'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { type AppEnv, v, requireMerchant, can, userOf } from '../lib/http'
import { audit } from '../lib/audit'
import { zCategory, zCity, zOccasion, zRecipient, zAge, zInterest, zL, zPhone } from '../lib/schemas'
import { localPhone } from '../lib/phone'

const zStaffRole = z.enum(['owner', 'manager', 'catalog', 'fulfilment', 'finance'])
import { E } from '../lib/errors'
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

const mid = (c: { get: (k: 'merchantId') => string | undefined }) => c.get('merchantId')!

const zVariantGroups = z.array(z.object({
  key: z.string().regex(/^[a-z0-9_-]{1,24}$/),
  label: zL,
  options: z.array(z.object({ id: z.string().regex(/^[a-z0-9_-]{1,24}$/), label: zL, delta: z.number().min(0).max(100000) })).min(1).max(12),
})).max(4)

const zProductInput = z.object({
  name: zL,
  desc: zL,
  category: zCategory,
  extraCategories: z.array(zCategory).max(4).default([]),
  price: z.number().positive().max(100000),
  was: z.number().positive().max(100000).nullable().optional(),
  stock: z.number().int().min(0).max(100000),
  leadHours: z.number().int().min(1).max(24 * 14),
  occasions: z.array(zOccasion).min(1),
  recipients: z.array(zRecipient).min(1),
  ages: z.array(zAge).min(1).nullable().optional(),
  interests: z.array(zInterest).nullable().optional(),
  variants: zVariantGroups.default([]),
  personalize: zL.nullable().optional(),
  imageUrl: z.string().url().max(500).nullable().optional(),
  badge: z.enum(['new', 'best', 'sameday', 'limited']).nullable().optional(),
  active: z.boolean().default(true),
})

function productValues(b: Partial<z.infer<typeof zProductInput>>, existingArt?: typeof schema.products.$inferSelect['art']) {
  const out: Partial<typeof schema.products.$inferInsert> = {}
  if (b.name) { out.nameAr = b.name.ar; out.nameEn = b.name.en }
  if (b.desc) { out.descAr = b.desc.ar; out.descEn = b.desc.en }
  if (b.category) out.category = b.category
  if (b.extraCategories) out.extraCategories = b.extraCategories
  if (b.price !== undefined) out.priceHalalas = toHalalas(b.price)
  if (b.was !== undefined) out.wasHalalas = b.was == null ? null : toHalalas(b.was)
  if (b.stock !== undefined) out.stock = b.stock
  if (b.leadHours !== undefined) out.leadHours = b.leadHours
  if (b.occasions) out.occasions = b.occasions
  if (b.recipients) out.recipients = b.recipients
  if (b.ages !== undefined) out.ages = b.ages ?? null
  if (b.interests !== undefined) out.interests = b.interests ?? null
  if (b.variants) out.variants = b.variants
  if (b.personalize !== undefined) out.personalize = b.personalize ?? null
  if (b.badge !== undefined) out.badge = b.badge ?? null
  if (b.active !== undefined) out.active = b.active
  if (b.imageUrl !== undefined) {
    const art = { ...(existingArt ?? { k: 'giftbox' as const, c: 0 }) }
    if (b.imageUrl) { art.url = b.imageUrl; delete art.img } else delete art.url
    out.art = art
  }
  return out
}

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
      merchant: { ...rowToMerchant(m), status: m.status, isPlaceholder: m.isPlaceholder, contactPhone: m.contactPhone, contactEmail: m.contactEmail, crNumber: m.crNumber },
      myRole: c.get('staffRole') ?? (c.get('adminRole') ? `admin:${c.get('adminRole')}` : null),
      stats: await salesStats(30, m.id),
    })
  })
  .patch('/me', can('profile.manage'), v('json', z.object({
    tagline: zL.optional(), about: zL.optional(), prepTime: zL.optional(), cities: z.array(zCity).min(1).optional(),
    contactPhone: z.string().max(20).optional(), contactEmail: z.string().email().max(120).optional(),
  })), async (c) => {
    const b = c.req.valid('json')
    const set: Partial<typeof schema.merchants.$inferInsert> = { updatedAt: new Date() }
    if (b.tagline) { set.taglineAr = b.tagline.ar; set.taglineEn = b.tagline.en }
    if (b.about) { set.aboutAr = b.about.ar; set.aboutEn = b.about.en }
    if (b.prepTime) { set.prepTimeAr = b.prepTime.ar; set.prepTimeEn = b.prepTime.en }
    if (b.cities) set.cities = b.cities
    if (b.contactPhone !== undefined) set.contactPhone = b.contactPhone
    if (b.contactEmail !== undefined) set.contactEmail = b.contactEmail
    const [m] = await db.update(schema.merchants).set(set).where(eq(schema.merchants.id, mid(c))).returning()
    await audit(c, { action: 'store.profile_update', entityType: 'merchant', entityId: mid(c), after: b })
    await catalogChanged()
    return c.json({ merchant: rowToMerchant(m) })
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
    return c.json({ items: rows.map((r) => ({ ...publicProduct(rowToProduct(r)), active: r.active })) })
  })
  .post('/products', can('products.manage'), v('json', zProductInput), async (c) => {
    const b = c.req.valid('json')
    const id = `p_${randomToken(8).toLowerCase().replace(/[^a-z0-9]/g, '')}`
    const vals = productValues(b)
    const [row] = await db.insert(schema.products).values({
      ...vals, id, merchantId: mid(c), art: vals.art ?? { k: 'giftbox', c: 0 },
      nameAr: b.name.ar, nameEn: b.name.en, category: b.category, priceHalalas: toHalalas(b.price), stock: b.stock,
    } as typeof schema.products.$inferInsert).returning()
    await recordMovement(db, { productId: id, delta: b.stock, reason: 'opening_balance', stockAfter: b.stock, actorUserId: userOf(c).sub })
    await audit(c, { action: 'product.create', entityType: 'product', entityId: id, after: { name: b.name, price: b.price, stock: b.stock } })
    await catalogChanged()
    return c.json({ product: { ...publicProduct(rowToProduct(row)), active: row.active } }, 201)
  })
  .patch('/products/:id', can('products.manage'), v('json', zProductInput.partial()), async (c) => {
    const id = c.req.param('id')
    const [cur] = await db.select().from(schema.products).where(and(eq(schema.products.id, id), eq(schema.products.merchantId, mid(c))))
    if (!cur) throw E.notFound('product')
    const body = c.req.valid('json')
    const row = await db.transaction(async (tx) => {
      const [row] = await tx.update(schema.products).set({ ...productValues(body, cur.art), updatedAt: new Date() }).where(eq(schema.products.id, id)).returning()
      if (body.stock !== undefined) await recordMovement(tx, { productId: id, delta: row.stock - cur.stock, reason: 'store_adjust', stockAfter: row.stock, actorUserId: userOf(c).sub })
      return row
    })
    const keys = Object.keys(body) as (keyof typeof body)[]
    const snap = (r: typeof cur) => ({ price: r.priceHalalas / 100, stock: r.stock, active: r.active })
    await audit(c, { action: 'product.update', entityType: 'product', entityId: id, before: snap(cur), after: { ...snap(row), fields: keys } })
    await catalogChanged()
    return c.json({ product: { ...publicProduct(rowToProduct(row)), active: row.active } })
  })
  .get('/products/:id/inventory', can('products.read'), async (c) => {
    const id = c.req.param('id')
    const [p] = await db.select({ id: schema.products.id, stock: schema.products.stock }).from(schema.products).where(and(eq(schema.products.id, id), eq(schema.products.merchantId, mid(c))))
    if (!p) throw E.notFound('product')
    const items = await movementsFor(id)
    return c.json({ stock: p.stock, items: items.map((m) => ({ ...m, createdAt: m.createdAt.getTime() })) })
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

