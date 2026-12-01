/* Customer & shared endpoints: settings, homepage CMS, notifications, reviews, returns, wishlists, support. */
import { Hono } from 'hono'
import { z } from 'zod'
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { type AppEnv, v, requireAuth, userOf, rateLimit } from '../lib/http'
import { E } from '../lib/errors'
import { randomToken } from '../lib/crypto'
import { settings, publicSettings } from '../services/settings'
import { requestReturn } from '../services/returns'
import { notifyUsers } from '../services/inbox'
import { productFromCache, publicProduct } from '../services/catalog'
import { toSar } from '../lib/money'

const uuid = z.string().uuid()
const ts = (d: Date | null) => d?.getTime() ?? null

export async function adminsWith(roles: string[]) {
  return (await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.role, 'admin'), inArray(schema.users.adminRole, roles as never)))).map((r) => r.id)
}

/** Ticket visibility: the author, staff of the ticket's store, or platform support staff. */
async function ticketFor(c: { get: (k: 'user') => { sub: string; role: string } | undefined }, id: string) {
  if (!uuid.safeParse(id).success) throw E.notFound('ticket')
  const u = c.get('user')!
  const [t] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, id))
  if (!t) throw E.notFound('ticket')
  if (t.userId === u.sub) return t
  if (u.role === 'merchant' && t.merchantId) {
    const [st] = await db.select().from(schema.merchantStaff).where(eq(schema.merchantStaff.userId, u.sub))
    if (st?.merchantId === t.merchantId) return t
  }
  throw E.notFound('ticket')
}

export const engageRoutes = new Hono<AppEnv>()
  .get('/settings/public', (c) => c.json(publicSettings()))

  /** Active homepage content (announcement bar, banners, hero overrides) within its schedule. */
  .get('/cms', async (c) => {
    const now = new Date()
    const rows = await db.select().from(schema.cmsBlocks).where(and(eq(schema.cmsBlocks.active, true),
      or(isNull(schema.cmsBlocks.startsAt), lte(schema.cmsBlocks.startsAt, now)), or(isNull(schema.cmsBlocks.endsAt), gte(schema.cmsBlocks.endsAt, now)))).orderBy(schema.cmsBlocks.sort)
    return c.json({ items: rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, subtitle: r.subtitle, imageUrl: r.imageUrl, link: r.link })) })
  })

  /* ---- notifications ---- */
  .get('/me/notifications', requireAuth(), async (c) => {
    const uid = userOf(c).sub
    const rows = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, uid)).orderBy(desc(schema.notifications.id)).limit(50)
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.notifications).where(and(eq(schema.notifications.userId, uid), isNull(schema.notifications.readAt)))
    return c.json({ unread: n, items: rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime(), readAt: ts(r.readAt) })) })
  })
  .post('/me/notifications/read', requireAuth(), v('json', z.object({ ids: z.array(z.number().int()).max(200).optional() })), async (c) => {
    const { ids } = c.req.valid('json')
    await db.update(schema.notifications).set({ readAt: new Date() })
      .where(and(eq(schema.notifications.userId, userOf(c).sub), isNull(schema.notifications.readAt), ids?.length ? inArray(schema.notifications.id, ids) : undefined))
    return c.json({ ok: true })
  })

  /* ---- reviews (verified purchases only) ---- */
  .get('/products/:id/reviews', async (c) => {
    const rows = await db.select({ r: schema.reviews, name: schema.users.name }).from(schema.reviews).innerJoin(schema.users, eq(schema.users.id, schema.reviews.userId))
      .where(and(eq(schema.reviews.productId, c.req.param('id')), eq(schema.reviews.status, 'published'))).orderBy(desc(schema.reviews.createdAt)).limit(50)
    const count = rows.length
    const avg = count ? Math.round((rows.reduce((a, x) => a + x.r.rating, 0) / count) * 10) / 10 : null
    return c.json({ count, average: avg, items: rows.map(({ r, name }) => ({ id: r.id, rating: r.rating, body: r.body, merchantReply: r.merchantReply, author: (name ?? 'عميل').split(' ')[0], createdAt: r.createdAt.getTime(), verified: true })) })
  })
  .post('/orders/:id/reviews', requireAuth(), rateLimit('review', 30, 3600e3), v('json', z.object({ productId: z.string().max(64), rating: z.number().int().min(1).max(5), body: z.string().trim().max(1000).default('') })), async (c) => {
    if (!settings().features.reviewsEnabled) throw E.forbidden()
    const orderId = c.req.param('id')
    const { productId, rating, body } = c.req.valid('json')
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId))
    if (!o || o.userId !== userOf(c).sub) throw E.notFound('order')
    const [item] = await db.select().from(schema.orderItems).where(and(eq(schema.orderItems.orderId, orderId), eq(schema.orderItems.productId, productId)))
    if (!item) throw E.notFound('product')
    const [s] = await db.select().from(schema.subOrders).where(and(eq(schema.subOrders.orderId, orderId), eq(schema.subOrders.merchantId, item.merchantId)))
    if (s?.status !== 'delivered') throw E.conflict('not_delivered', 'يمكن التقييم بعد التوصيل', 'You can review after delivery')
    const [r] = await db.insert(schema.reviews).values({ orderId, productId, merchantId: item.merchantId, userId: o.userId, rating, body }).onConflictDoNothing().returning()
    if (!r) throw E.conflict('already_reviewed', 'قيّمت هذا المنتج مسبقاً', 'You already reviewed this product for this order')
    return c.json({ review: { ...r, createdAt: r.createdAt.getTime() } }, 201)
  })
  .get('/me/reviews', requireAuth(), async (c) => {
    const rows = await db.select().from(schema.reviews).where(eq(schema.reviews.userId, userOf(c).sub)).orderBy(desc(schema.reviews.createdAt))
    return c.json({ items: rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime() })) })
  })

  /* ---- returns ---- */
  .post('/orders/:id/returns', requireAuth(), rateLimit('return', 20, 3600e3), v('json', z.object({ merchantId: z.string().max(64), reason: z.string().trim().min(3).max(200), details: z.string().trim().max(1000).optional() })), async (c) => {
    const r = await requestReturn(userOf(c).sub, c.req.param('id'), c.req.valid('json'))
    return c.json({ return: { ...r, amount: toSar(r.amount ?? 0), createdAt: r.createdAt.getTime() } }, 201)
  })
  .get('/me/returns', requireAuth(), async (c) => {
    const rows = await db.select().from(schema.returnRequests).where(eq(schema.returnRequests.userId, userOf(c).sub)).orderBy(desc(schema.returnRequests.createdAt))
    return c.json({ items: rows.map((r) => ({ ...r, amount: toSar(r.amount ?? 0), createdAt: r.createdAt.getTime(), resolvedAt: ts(r.resolvedAt) })) })
  })

  /* ---- wishlists (shareable) ---- */
  .get('/me/wishlists', requireAuth(), async (c) => {
    const lists = await db.select().from(schema.wishlists).where(eq(schema.wishlists.userId, userOf(c).sub)).orderBy(desc(schema.wishlists.createdAt))
    const items = lists.length ? await db.select().from(schema.wishlistItems).where(inArray(schema.wishlistItems.wishlistId, lists.map((l) => l.id))) : []
    return c.json({ items: lists.map((l) => ({ ...l, createdAt: l.createdAt.getTime(), products: items.filter((i) => i.wishlistId === l.id).map((i) => i.productId) })) })
  })
  .post('/me/wishlists', requireAuth(), v('json', z.object({ name: z.string().trim().min(2).max(60), occasion: z.string().max(30).optional(), isPublic: z.boolean().default(false) })), async (c) => {
    const [l] = await db.insert(schema.wishlists).values({ ...c.req.valid('json'), userId: userOf(c).sub, shareToken: randomToken(12) }).returning()
    return c.json({ wishlist: { ...l, products: [] } }, 201)
  })
  .patch('/me/wishlists/:id', requireAuth(), v('json', z.object({ name: z.string().trim().min(2).max(60).optional(), isPublic: z.boolean().optional() })), async (c) => {
    if (!uuid.safeParse(c.req.param('id')).success) throw E.notFound('wishlist')
    const [l] = await db.update(schema.wishlists).set(c.req.valid('json')).where(and(eq(schema.wishlists.id, c.req.param('id')), eq(schema.wishlists.userId, userOf(c).sub))).returning()
    if (!l) throw E.notFound('wishlist')
    return c.json({ wishlist: l })
  })
  .put('/me/wishlists/:id/items/:productId', requireAuth(), async (c) => {
    const id = c.req.param('id'), pid = c.req.param('productId')
    if (!uuid.safeParse(id).success || !productFromCache(pid)) throw E.notFound('wishlist')
    const [l] = await db.select().from(schema.wishlists).where(and(eq(schema.wishlists.id, id), eq(schema.wishlists.userId, userOf(c).sub)))
    if (!l) throw E.notFound('wishlist')
    await db.insert(schema.wishlistItems).values({ wishlistId: id, productId: pid }).onConflictDoNothing()
    return c.json({ ok: true })
  })
  .delete('/me/wishlists/:id/items/:productId', requireAuth(), async (c) => {
    const id = c.req.param('id')
    if (!uuid.safeParse(id).success) throw E.notFound('wishlist')
    const [l] = await db.select().from(schema.wishlists).where(and(eq(schema.wishlists.id, id), eq(schema.wishlists.userId, userOf(c).sub)))
    if (!l) throw E.notFound('wishlist')
    await db.delete(schema.wishlistItems).where(and(eq(schema.wishlistItems.wishlistId, id), eq(schema.wishlistItems.productId, c.req.param('productId'))))
    return c.json({ ok: true })
  })
  .get('/wishlists/shared/:token', async (c) => {
    const [l] = await db.select().from(schema.wishlists).where(and(eq(schema.wishlists.shareToken, c.req.param('token')), eq(schema.wishlists.isPublic, true)))
    if (!l) throw E.notFound('wishlist')
    const items = await db.select().from(schema.wishlistItems).where(eq(schema.wishlistItems.wishlistId, l.id))
    return c.json({ name: l.name, occasion: l.occasion, products: items.map((i) => productFromCache(i.productId)).filter(Boolean).map((p) => publicProduct(p!)) })
  })

  /* ---- support tickets (customers and store staff) ---- */
  .post('/support/tickets', requireAuth(), rateLimit('ticket', 10, 3600e3), v('json', z.object({ subject: z.string().trim().min(3).max(120), body: z.string().trim().min(3).max(3000), orderId: z.string().max(20).optional() })), async (c) => {
    const u = userOf(c)
    const b = c.req.valid('json')
    let merchantId: string | null = null
    if (u.role === 'merchant') merchantId = (await db.select().from(schema.merchantStaff).where(eq(schema.merchantStaff.userId, u.sub)))[0]?.merchantId ?? null
    if (b.orderId && u.role === 'customer') {
      const [o] = await db.select({ userId: schema.orders.userId }).from(schema.orders).where(eq(schema.orders.id, b.orderId))
      if (o?.userId !== u.sub) throw E.notFound('order')
    }
    const t = await db.transaction(async (tx) => {
      const [t] = await tx.insert(schema.supportTickets).values({ userId: u.sub, merchantId, orderId: b.orderId ?? null, subject: b.subject }).returning()
      await tx.insert(schema.ticketMessages).values({ ticketId: t.id, authorUserId: u.sub, authorRole: u.role, body: b.body })
      return t
    })
    await notifyUsers(await adminsWith(['super', 'ops', 'support']), { type: 'admin.ticket', title: { ar: `تذكرة دعم #${t.number}`, en: `Support ticket #${t.number}` }, body: { ar: b.subject, en: b.subject }, link: '/dashboard/admin' })
    return c.json({ ticket: { ...t, createdAt: t.createdAt.getTime() } }, 201)
  })
  .get('/support/tickets', requireAuth(), async (c) => {
    const u = userOf(c)
    let where = eq(schema.supportTickets.userId, u.sub)
    if (u.role === 'merchant') {
      const st = (await db.select().from(schema.merchantStaff).where(eq(schema.merchantStaff.userId, u.sub)))[0]
      if (st) where = or(where, eq(schema.supportTickets.merchantId, st.merchantId))!
    }
    const rows = await db.select().from(schema.supportTickets).where(where).orderBy(desc(schema.supportTickets.updatedAt))
    return c.json({ items: rows.map((t) => ({ ...t, createdAt: t.createdAt.getTime(), updatedAt: t.updatedAt.getTime() })) })
  })
  .get('/support/tickets/:id', requireAuth(), async (c) => {
    const t = await ticketFor(c, c.req.param('id'))
    const msgs = await db.select().from(schema.ticketMessages).where(and(eq(schema.ticketMessages.ticketId, t.id), eq(schema.ticketMessages.internal, false))).orderBy(schema.ticketMessages.id)
    return c.json({ ticket: { ...t, createdAt: t.createdAt.getTime(), updatedAt: t.updatedAt.getTime() }, messages: msgs.map((m) => ({ ...m, createdAt: m.createdAt.getTime() })) })
  })
  .post('/support/tickets/:id/messages', requireAuth(), v('json', z.object({ body: z.string().trim().min(1).max(3000) })), async (c) => {
    const t = await ticketFor(c, c.req.param('id'))
    if (t.status === 'closed') throw E.conflict('ticket_closed', 'التذكرة مغلقة', 'This ticket is closed')
    const u = userOf(c)
    await db.insert(schema.ticketMessages).values({ ticketId: t.id, authorUserId: u.sub, authorRole: u.role, body: c.req.valid('json').body })
    await db.update(schema.supportTickets).set({ status: 'open', updatedAt: new Date() }).where(eq(schema.supportTickets.id, t.id))
    return c.json({ ok: true }, 201)
  })
