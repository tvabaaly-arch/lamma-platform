/* Platform owner console: customers, catalogue moderation, categories, finance, CMS, settings, support, reviews, returns. */
import { Hono } from 'hono'
import { z } from 'zod'
import { and, desc, eq, ilike, isNull, or, sql, inArray } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { type AppEnv, v, requireAuth, requireAdmin, userOf } from '../lib/http'
import { audit } from '../lib/audit'
import { E } from '../lib/errors'
import { toSar } from '../lib/money'
import { localPhone } from '../lib/phone'
import { zL, zDate } from '../lib/schemas'
import { publish } from '../lib/events'
import { ADMIN_PERMISSIONS, STAFF_PERMISSIONS } from '../lib/permissions'
import { refreshCatalog } from '../services/catalog'
import { settings, saveSetting } from '../services/settings'
import { preview, createSettlement, advanceSettlement, settlementView } from '../services/settlements'
import { resolveReturn } from '../services/returns'
import { notifyUsers } from '../services/inbox'
import { reviewListing, publishListing, listingView, currentInput, type ReviewAction } from '../services/listing'
import { listingHistory } from './merchant'
import { zCategorySlug } from '../lib/schemas'

const uuid = z.string().uuid()
const t = (d: Date | null) => d?.getTime() ?? null
async function catalogChanged() { await refreshCatalog(); await publish({ type: 'catalog.changed', at: new Date().toISOString() }) }

export const adminOpsRoutes = new Hono<AppEnv>()
  .use(requireAuth('admin'))

  .get('/permissions', requireAdmin('stats.read'), (c) => c.json({ myRole: c.get('adminRole'), admin: ADMIN_PERMISSIONS, store: STAFF_PERMISSIONS }))

  /* ---- customers ---- */
  .get('/customers', requireAdmin('users.read'), v('query', z.object({ q: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) })), async (c) => {
    const { q, limit } = c.req.valid('query')
    const rows = await db.execute(sql`
      select u.id, u.name, u.phone, u.email, u.blocked_at, u.block_reason, u.created_at, u.last_login_at,
             count(o.id) filter (where o.payment_status in ('paid','partially_refunded','refunded'))::int as orders,
             coalesce(sum(o.total - o.refunded_amount) filter (where o.payment_status in ('paid','partially_refunded')),0)::int as spend
      from users u left join orders o on o.user_id = u.id
      where u.role = 'customer' ${q ? sql`and (u.name ilike ${'%' + q + '%'} or u.phone ilike ${'%' + q.replace(/^0/, '') + '%'})` : sql``}
      group by u.id order by u.created_at desc limit ${limit}`)
    return c.json({ items: (rows as unknown as Record<string, unknown>[]).map((r) => ({
      id: r.id, name: r.name, phone: localPhone(String(r.phone)), email: r.email, blocked: !!r.blocked_at, blockReason: r.block_reason,
      orders: r.orders, spend: toSar(Number(r.spend)), createdAt: new Date(String(r.created_at)).getTime(), lastLoginAt: r.last_login_at ? new Date(String(r.last_login_at)).getTime() : null,
    })) })
  })
  .post('/users/:id/block', requireAdmin('customers.manage'), v('json', z.object({ reason: z.string().trim().min(3).max(300) })), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('user')
    if (id === userOf(c).sub) throw E.badRequest('self_block', 'لا يمكنك إيقاف حسابك', "You can't suspend yourself")
    const [u] = await db.update(schema.users).set({ blockedAt: new Date(), blockReason: c.req.valid('json').reason }).where(and(eq(schema.users.id, id), sql`${schema.users.role} <> 'admin'`)).returning()
    if (!u) throw E.notFound('user')
    await db.update(schema.refreshTokens).set({ revokedAt: new Date() }).where(and(eq(schema.refreshTokens.userId, id), isNull(schema.refreshTokens.revokedAt)))
    await audit(c, { action: 'user.block', entityType: 'user', entityId: id, after: { reason: c.req.valid('json').reason } })
    return c.json({ ok: true })
  })
  .post('/users/:id/unblock', requireAdmin('customers.manage'), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('user')
    const [u] = await db.update(schema.users).set({ blockedAt: null, blockReason: null }).where(eq(schema.users.id, id)).returning()
    if (!u) throw E.notFound('user')
    await audit(c, { action: 'user.unblock', entityType: 'user', entityId: id })
    return c.json({ ok: true })
  })

  /* ---- products (moderation) ---- */
  .get('/products', requireAdmin('merchants.read'), v('query', z.object({ q: z.string().trim().max(60).optional(), merchant: z.string().max(64).optional(), state: z.enum(['live', 'inactive', 'blocked']).optional() })), async (c) => {
    const { q, merchant, state } = c.req.valid('query')
    const where = [eq(schema.products.hidden, false),
      merchant ? eq(schema.products.merchantId, merchant) : undefined,
      q ? or(ilike(schema.products.nameAr, `%${q}%`), ilike(schema.products.nameEn, `%${q}%`), ilike(schema.products.id, `%${q}%`)) : undefined,
      state === 'blocked' ? sql`${schema.products.blockedAt} is not null` : state === 'inactive' ? and(eq(schema.products.active, false), isNull(schema.products.blockedAt)) : state === 'live' ? and(eq(schema.products.active, true), isNull(schema.products.blockedAt)) : undefined,
    ].filter(Boolean)
    const rows = await db.select().from(schema.products).where(and(...where)).orderBy(desc(schema.products.updatedAt)).limit(300)
    return c.json({ items: rows.map((p) => ({ id: p.id, merchantId: p.merchantId, category: p.category, name: { ar: p.nameAr, en: p.nameEn }, price: toSar(p.priceHalalas), stock: p.stock, active: p.active, blocked: !!p.blockedAt, blockReason: p.blockReason, art: p.art, updatedAt: p.updatedAt.getTime() })) })
  })
  .post('/products/:id/block', requireAdmin('catalog.manage'), v('json', z.object({ reason: z.string().trim().min(3).max(300) })), async (c) => {
    const [p] = await db.update(schema.products).set({ blockedAt: new Date(), blockReason: c.req.valid('json').reason }).where(eq(schema.products.id, c.req.param('id'))).returning()
    if (!p) throw E.notFound('product')
    await audit(c, { action: 'product.block', entityType: 'product', entityId: p.id, merchantId: p.merchantId, after: { reason: c.req.valid('json').reason } })
    await catalogChanged()
    return c.json({ ok: true })
  })
  .post('/products/:id/unblock', requireAdmin('catalog.manage'), async (c) => {
    const [p] = await db.update(schema.products).set({ blockedAt: null, blockReason: null }).where(eq(schema.products.id, c.req.param('id'))).returning()
    if (!p) throw E.notFound('product')
    await audit(c, { action: 'product.unblock', entityType: 'product', entityId: p.id, merchantId: p.merchantId })
    await catalogChanged()
    return c.json({ ok: true })
  })

  /* ---- product review queue (publishing workflow + revisions) ---- */
  .get('/listings', requireAdmin('merchants.read'), v('query', z.object({
    status: z.enum(['queue', 'draft', 'submitted', 'in_review', 'changes_requested', 'approved', 'rejected', 'published', 'revisions']).default('queue'),
    merchant: z.string().max(64).optional(), q: z.string().trim().max(60).optional(),
  })), async (c) => {
    const { status, merchant, q } = c.req.valid('query')
    const P = schema.products
    const pendingRev = sql`(${P.pendingRevision}->>'status') in ('submitted','in_review')`
    const where = [eq(P.hidden, false),
      status === 'queue' ? or(inArray(P.listingStatus, ['submitted', 'in_review']), pendingRev) : status === 'revisions' ? sql`${P.pendingRevision} is not null` : eq(P.listingStatus, status),
      merchant ? eq(P.merchantId, merchant) : undefined,
      q ? or(ilike(P.nameAr, `%${q}%`), ilike(P.nameEn, `%${q}%`), ilike(P.id, `%${q}%`), ilike(P.sku, `%${q}%`)) : undefined,
    ].filter(Boolean)
    const rows = await db.select({ p: P, storeAr: schema.merchants.nameAr, storeEn: schema.merchants.nameEn }).from(P).innerJoin(schema.merchants, eq(schema.merchants.id, P.merchantId))
      .where(and(...where)).orderBy(sql`coalesce(${P.submittedAt}, ${P.updatedAt}) asc`).limit(300)
    const [counts] = await db.select({
      queue: sql<number>`count(*) filter (where ${P.listingStatus} in ('submitted','in_review') or (${P.pendingRevision}->>'status') in ('submitted','in_review'))::int`,
      revisions: sql<number>`count(*) filter (where (${P.pendingRevision}->>'status') in ('submitted','in_review'))::int`,
    }).from(P).where(eq(P.hidden, false))
    return c.json({ counts, items: rows.map(({ p, storeAr, storeEn }) => ({
      id: p.id, merchantId: p.merchantId, store: { ar: storeAr, en: storeEn }, name: { ar: p.nameAr, en: p.nameEn }, category: p.category,
      price: toSar(p.priceHalalas), stock: p.stock, art: p.art, kind: p.listingStatus === 'published' && p.pendingRevision ? 'revision' : 'listing', listing: listingView(p),
    })) })
  })
  .get('/listings/:id', requireAdmin('merchants.read'), async (c) => {
    const [row] = await db.select().from(schema.products).where(eq(schema.products.id, c.req.param('id')))
    if (!row) throw E.notFound('product')
    const [m] = await db.select({ nameAr: schema.merchants.nameAr, nameEn: schema.merchants.nameEn, trusted: schema.merchants.catalogTrusted }).from(schema.merchants).where(eq(schema.merchants.id, row.merchantId))
    return c.json({ product: { id: row.id, merchantId: row.merchantId, store: m ? { ar: m.nameAr, en: m.nameEn, trusted: m.trusted } : null, art: row.art, ...currentInput(row) }, listing: listingView(row), history: await listingHistory(row.id), rules: settings().catalog })
  })
  .post('/listings/:id/:action{claim|approve|reject|request-changes|publish}', requireAdmin('catalog.manage'), v('json', z.object({ note: z.string().trim().max(1000).optional() })), async (c) => {
    const [row] = await db.select().from(schema.products).where(eq(schema.products.id, c.req.param('id')))
    if (!row) throw E.notFound('product')
    const action = c.req.param('action')
    const note = c.req.valid('json').note || null
    const actor = { userId: userOf(c).sub, kind: 'admin' as const }
    const out = action === 'publish' ? await publishListing(row, actor) : await reviewListing(row, action.replace('-', '_') as ReviewAction, note, actor)
    await audit(c, { action: `listing.${action}`, entityType: 'product', entityId: row.id, merchantId: row.merchantId, before: { status: row.listingStatus, revision: row.pendingRevision?.status ?? null }, after: { status: out.listingStatus, revision: out.pendingRevision?.status ?? null, note } })
    await catalogChanged()
    return c.json({ listing: listingView(out) })
  })

  /* ---- categories (built-in ids are used by the gift engine; admins can add more) ---- */
  .post('/categories', requireAdmin('catalog.manage'), v('json', z.object({
    id: zCategorySlug, name: zL, blurb: zL, sort: z.number().int().min(0).max(999).default(100),
    imageUrl: z.string().url().max(500).nullable().optional(), icon: z.enum(['giftbox', 'bouquet', 'cake', 'pralines', 'heart', 'candle', 'perfume', 'frame', 'mug', 'lantern']).default('giftbox'),
  })), async (c) => {
    const b = c.req.valid('json')
    const [exists] = await db.select({ id: schema.categories.id }).from(schema.categories).where(eq(schema.categories.id, b.id))
    if (exists) throw E.conflict('category_exists', 'يوجد تصنيف بهذا المعرّف', 'A category with this id already exists')
    const [r] = await db.insert(schema.categories).values({ id: b.id, nameAr: b.name.ar, nameEn: b.name.en, blurbAr: b.blurb.ar, blurbEn: b.blurb.en, sort: b.sort, art: { k: b.icon, c: 0, ...(b.imageUrl ? { url: b.imageUrl } : {}) } }).returning()
    await audit(c, { action: 'category.create', entityType: 'category', entityId: r.id, after: b })
    await catalogChanged()
    return c.json({ category: r }, 201)
  })
  .get('/categories', requireAdmin('merchants.read'), async (c) => {
    const rows = await db.select().from(schema.categories).orderBy(schema.categories.sort)
    const counts = await db.select({ cat: schema.products.category, n: sql<number>`count(*)::int` }).from(schema.products).where(and(eq(schema.products.hidden, false), eq(schema.products.active, true))).groupBy(schema.products.category)
    return c.json({ items: rows.map((r) => ({ ...r, productCount: counts.find((x) => x.cat === r.id)?.n ?? 0 })) })
  })
  .patch('/categories/:id', requireAdmin('catalog.manage'), v('json', z.object({ name: zL.optional(), blurb: zL.optional(), sort: z.number().int().min(0).max(999).optional(), active: z.boolean().optional() })), async (c) => {
    const b = c.req.valid('json')
    const set: Partial<typeof schema.categories.$inferInsert> = {}
    if (b.name) { set.nameAr = b.name.ar; set.nameEn = b.name.en }
    if (b.blurb) { set.blurbAr = b.blurb.ar; set.blurbEn = b.blurb.en }
    if (b.sort !== undefined) set.sort = b.sort
    if (b.active !== undefined) set.active = b.active
    const [r] = await db.update(schema.categories).set(set).where(eq(schema.categories.id, c.req.param('id'))).returning()
    if (!r) throw E.notFound('category')
    await audit(c, { action: 'category.update', entityType: 'category', entityId: r.id, after: b })
    await catalogChanged()
    return c.json({ category: r })
  })

  /* ---- finance: commissions & settlements ---- */
  .get('/finance/summary', requireAdmin('finance.read'), async (c) => {
    const rows = await db.execute(sql`
      select s.merchant_id,
        coalesce(sum(s.commission) filter (where s.status = 'delivered'),0)::int as commission_earned,
        coalesce(sum(s.subtotal + s.delivery_fee - s.commission) filter (where s.status = 'delivered' and s.settlement_id is null),0)::int as unsettled_net,
        count(*) filter (where s.status = 'delivered' and s.settlement_id is null)::int as unsettled_parts,
        count(*) filter (where s.status in ('placed','accepted','preparing','ready','out','exception'))::int as open_parts
      from sub_orders s join orders o on o.id = s.order_id
      where o.payment_status in ('paid','partially_refunded','refunded') group by s.merchant_id order by 2 desc`)
    const paid = await db.select({ m: schema.settlements.merchantId, net: sql<number>`coalesce(sum(${schema.settlements.net}),0)::int` }).from(schema.settlements).where(eq(schema.settlements.status, 'paid')).groupBy(schema.settlements.merchantId)
    return c.json({ items: (rows as unknown as Record<string, number | string>[]).map((r) => ({
      merchantId: r.merchant_id, commissionEarned: toSar(Number(r.commission_earned)), unsettledNet: toSar(Number(r.unsettled_net)), unsettledParts: r.unsettled_parts, openParts: r.open_parts,
      paidOut: toSar(paid.find((p) => p.m === r.merchant_id)?.net ?? 0),
    })) })
  })
  .get('/settlements', requireAdmin('finance.read'), v('query', z.object({ merchant: z.string().max(64).optional(), status: z.enum(['draft', 'approved', 'paid']).optional() })), async (c) => {
    const { merchant, status } = c.req.valid('query')
    const rows = await db.select().from(schema.settlements).where(and(merchant ? eq(schema.settlements.merchantId, merchant) : undefined, status ? eq(schema.settlements.status, status) : undefined)).orderBy(desc(schema.settlements.createdAt)).limit(200)
    return c.json({ items: rows.map(settlementView) })
  })
  .get('/settlements/preview', requireAdmin('finance.read'), v('query', z.object({ merchant: z.string().max(64), until: zDate })), async (c) => {
    const { merchant, until } = c.req.valid('query')
    return c.json(await preview(merchant, until))
  })
  .post('/settlements', requireAdmin('finance.manage'), v('json', z.object({ merchantId: z.string().max(64), until: zDate })), async (c) => {
    const b = c.req.valid('json')
    const s = await createSettlement(b.merchantId, b.until, userOf(c).sub)
    await audit(c, { action: 'settlement.create', entityType: 'settlement', entityId: s.id, merchantId: b.merchantId, after: settlementView(s) })
    return c.json({ settlement: settlementView(s) }, 201)
  })
  .post('/settlements/:id/approve', requireAdmin('finance.manage'), async (c) => {
    const s = await advanceSettlement(c.req.param('id'), 'approved')
    await audit(c, { action: 'settlement.approve', entityType: 'settlement', entityId: s.id, merchantId: s.merchantId })
    return c.json({ settlement: settlementView(s) })
  })
  .post('/settlements/:id/pay', requireAdmin('finance.manage'), v('json', z.object({ reference: z.string().trim().min(3).max(80) })), async (c) => {
    const s = await advanceSettlement(c.req.param('id'), 'paid', c.req.valid('json').reference)
    await audit(c, { action: 'settlement.pay', entityType: 'settlement', entityId: s.id, merchantId: s.merchantId, after: { reference: s.reference, net: toSar(s.net) } })
    return c.json({ settlement: settlementView(s) })
  })

  /* ---- homepage CMS ---- */
  .get('/cms', requireAdmin('cms.manage'), async (c) => {
    const rows = await db.select().from(schema.cmsBlocks).orderBy(schema.cmsBlocks.kind, schema.cmsBlocks.sort)
    return c.json({ items: rows.map((r) => ({ ...r, startsAt: t(r.startsAt), endsAt: t(r.endsAt), updatedAt: r.updatedAt.getTime() })) })
  })
  .post('/cms', requireAdmin('cms.manage'), v('json', z.object({
    kind: z.enum(['announcement', 'banner', 'hero']), title: zL, subtitle: zL.nullable().optional(), imageUrl: z.string().url().max(500).nullable().optional(),
    link: z.string().max(300).regex(/^\/[^\s]*$/, 'Use an internal path like /shop?for=baby').nullable().optional(), sort: z.number().int().min(0).max(999).default(0),
    active: z.boolean().default(true), startsAt: z.string().datetime().nullable().optional(), endsAt: z.string().datetime().nullable().optional(),
  })), async (c) => {
    const b = c.req.valid('json')
    const [r] = await db.insert(schema.cmsBlocks).values({ ...b, startsAt: b.startsAt ? new Date(b.startsAt) : null, endsAt: b.endsAt ? new Date(b.endsAt) : null }).returning()
    await audit(c, { action: 'cms.create', entityType: 'cms_block', entityId: String(r.id), after: b })
    return c.json({ block: r }, 201)
  })
  .patch('/cms/:id', requireAdmin('cms.manage'), v('json', z.object({
    title: zL.optional(), subtitle: zL.nullable().optional(), imageUrl: z.string().url().max(500).nullable().optional(),
    link: z.string().max(300).regex(/^\/[^\s]*$/).nullable().optional(), sort: z.number().int().min(0).max(999).optional(), active: z.boolean().optional(),
    startsAt: z.string().datetime().nullable().optional(), endsAt: z.string().datetime().nullable().optional(),
  })), async (c) => {
    const b = c.req.valid('json')
    const id = Number(c.req.param('id'))
    const { startsAt, endsAt, ...rest } = b
    const [r] = await db.update(schema.cmsBlocks).set({ ...rest, ...(startsAt !== undefined ? { startsAt: startsAt ? new Date(startsAt) : null } : {}), ...(endsAt !== undefined ? { endsAt: endsAt ? new Date(endsAt) : null } : {}), updatedAt: new Date() })
      .where(eq(schema.cmsBlocks.id, Number.isInteger(id) ? id : -1)).returning()
    if (!r) throw E.notFound('block')
    await audit(c, { action: 'cms.update', entityType: 'cms_block', entityId: String(r.id), after: b })
    return c.json({ block: r })
  })

  /* ---- platform settings (general, features, AI) ---- */
  .get('/settings', requireAdmin('stats.read'), (c) => c.json(settings()))
  .put('/settings/general', requireAdmin('settings.manage'), v('json', z.object({ platformName: zL.optional(), supportPhone: z.string().max(20).optional(), supportEmail: z.union([z.string().email(), z.literal('')]).optional(), defaultCommission: z.number().min(0).max(0.5).optional() })), async (c) => {
    const before = settings().general
    const value = await saveSetting('general', c.req.valid('json'), userOf(c).sub)
    await audit(c, { action: 'settings.general', entityType: 'settings', entityId: 'general', before, after: value })
    return c.json(value)
  })
  .put('/settings/features', requireAdmin('settings.manage'), v('json', z.object({ reviewsEnabled: z.boolean().optional(), returnsEnabled: z.boolean().optional(), returnWindowDays: z.number().int().min(0).max(30).optional() })), async (c) => {
    const before = settings().features
    const value = await saveSetting('features', c.req.valid('json'), userOf(c).sub)
    await audit(c, { action: 'settings.features', entityType: 'settings', entityId: 'features', before, after: value })
    return c.json(value)
  })
  .put('/settings/ai', requireAdmin('settings.manage'), v('json', z.object({ giftFinderEnabled: z.boolean().optional(), celebrationBuilderEnabled: z.boolean().optional(), productAssistEnabled: z.boolean().optional(), maxBudget: z.number().int().min(100).max(100000).optional() })), async (c) => {
    const before = settings().ai
    const value = await saveSetting('ai', c.req.valid('json'), userOf(c).sub)
    await audit(c, { action: 'settings.ai', entityType: 'settings', entityId: 'ai', before, after: value })
    return c.json(value)
  })

  /** Product review & reapproval rules. */
  .put('/settings/catalog', requireAdmin('settings.manage'), v('json', z.object({
    requireReview: z.boolean().optional(), autoPublishOnApprove: z.boolean().optional(), requireImage: z.boolean().optional(),
    reapprove: z.object({ price: z.boolean(), priceThresholdPct: z.number().min(0).max(100), images: z.boolean(), name: z.boolean(), description: z.boolean(), category: z.boolean(), variants: z.boolean(), occasions: z.boolean() }).partial().optional(),
  })), async (c) => {
    const before = settings().catalog
    const b = c.req.valid('json')
    const value = await saveSetting('catalog', { ...b, reapprove: { ...before.reapprove, ...b.reapprove } }, userOf(c).sub)
    await audit(c, { action: 'settings.catalog', entityType: 'settings', entityId: 'catalog', before, after: value })
    return c.json({ catalog: value })
  })

  /* ---- support tickets ---- */
  .get('/tickets', requireAdmin('support.manage'), v('query', z.object({ status: z.enum(['open', 'pending', 'resolved', 'closed']).optional() })), async (c) => {
    const { status } = c.req.valid('query')
    const rows = await db.select({ t: schema.supportTickets, name: schema.users.name, phone: schema.users.phone }).from(schema.supportTickets).innerJoin(schema.users, eq(schema.users.id, schema.supportTickets.userId))
      .where(status ? eq(schema.supportTickets.status, status) : undefined).orderBy(desc(schema.supportTickets.updatedAt)).limit(200)
    return c.json({ items: rows.map(({ t: x, name, phone }) => ({ ...x, requester: { name, phone: localPhone(phone) }, createdAt: x.createdAt.getTime(), updatedAt: x.updatedAt.getTime() })) })
  })
  .get('/tickets/:id', requireAdmin('support.manage'), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('ticket')
    const [x] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, id))
    if (!x) throw E.notFound('ticket')
    const msgs = await db.select().from(schema.ticketMessages).where(eq(schema.ticketMessages.ticketId, id)).orderBy(schema.ticketMessages.id)
    return c.json({ ticket: { ...x, createdAt: x.createdAt.getTime(), updatedAt: x.updatedAt.getTime() }, messages: msgs.map((m) => ({ ...m, createdAt: m.createdAt.getTime() })) })
  })
  .post('/tickets/:id/messages', requireAdmin('support.manage'), v('json', z.object({ body: z.string().trim().min(1).max(3000), internal: z.boolean().default(false) })), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('ticket')
    const [x] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, id))
    if (!x) throw E.notFound('ticket')
    const b = c.req.valid('json')
    await db.insert(schema.ticketMessages).values({ ticketId: id, authorUserId: userOf(c).sub, authorRole: `admin:${c.get('adminRole')}`, body: b.body, internal: b.internal })
    await db.update(schema.supportTickets).set({ status: b.internal ? x.status : 'pending', updatedAt: new Date(), assignedTo: x.assignedTo ?? userOf(c).sub }).where(eq(schema.supportTickets.id, id))
    if (!b.internal) await notifyUsers([x.userId], { type: 'ticket.reply', title: { ar: `رد على تذكرتك #${x.number}`, en: `Reply on ticket #${x.number}` }, body: { ar: x.subject, en: x.subject }, link: '/account' })
    return c.json({ ok: true }, 201)
  })
  .patch('/tickets/:id', requireAdmin('support.manage'), v('json', z.object({ status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(), priority: z.enum(['normal', 'high']).optional() })), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('ticket')
    const [x] = await db.update(schema.supportTickets).set({ ...c.req.valid('json'), updatedAt: new Date() }).where(eq(schema.supportTickets.id, id)).returning()
    if (!x) throw E.notFound('ticket')
    await audit(c, { action: 'ticket.update', entityType: 'ticket', entityId: id, after: c.req.valid('json') })
    return c.json({ ticket: x })
  })

  /* ---- reviews moderation & returns overview ---- */
  .get('/reviews', requireAdmin('reviews.moderate'), v('query', z.object({ status: z.enum(['published', 'hidden']).optional() })), async (c) => {
    const { status } = c.req.valid('query')
    const rows = await db.select().from(schema.reviews).where(status ? eq(schema.reviews.status, status) : undefined).orderBy(desc(schema.reviews.createdAt)).limit(200)
    return c.json({ items: rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime() })) })
  })
  .patch('/reviews/:id', requireAdmin('reviews.moderate'), v('json', z.object({ status: z.enum(['published', 'hidden']) })), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('review')
    const [r] = await db.update(schema.reviews).set(c.req.valid('json')).where(eq(schema.reviews.id, id)).returning()
    if (!r) throw E.notFound('review')
    await audit(c, { action: 'review.moderate', entityType: 'review', entityId: id, merchantId: r.merchantId, after: c.req.valid('json') })
    return c.json({ review: r })
  })
  .get('/returns', requireAdmin('orders.read'), v('query', z.object({ status: z.enum(['requested', 'approved', 'rejected', 'refunded']).optional() })), async (c) => {
    const { status } = c.req.valid('query')
    const rows = await db.select().from(schema.returnRequests).where(status ? eq(schema.returnRequests.status, status) : undefined).orderBy(desc(schema.returnRequests.createdAt)).limit(200)
    return c.json({ items: rows.map((r) => ({ ...r, amount: toSar(r.amount ?? 0), createdAt: r.createdAt.getTime(), resolvedAt: t(r.resolvedAt) })) })
  })
  .post('/returns/:id/resolve', requireAdmin('refunds.manage'), v('json', z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(300).optional(), amount: z.number().positive().optional() })), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('return')
    const b = c.req.valid('json')
    const status = await resolveReturn(id, userOf(c).sub, { ...b, amount: b.amount !== undefined ? Math.round(b.amount * 100) : undefined })
    await audit(c, { action: 'return.resolve', entityType: 'return', entityId: id, after: { ...b, status } })
    return c.json({ status })
  })
