import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { db, schema, sql } from '../src/db/client'
import { resetDatabase } from '../src/db/reset'
import { DEMO } from '../src/db/seed'
import { STATIC_MERCHANTS } from '../src/db/static-data'
import { refreshCatalog } from '../src/services/catalog'
import { resetRateLimits } from '../src/lib/rate-limit'
import { get, post, put, patch, login, order } from './helpers'

const phoneOf = (id: string) => DEMO.merchantPhone(STATIC_MERCHANTS.findIndex((m) => m.id === id))
type S = Awaited<ReturnType<typeof login>>
let admin: S, customer: S, other: S, reem: S, najd: S
let storeId = '', productId = '', orderId = '', merchant: S
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)

beforeAll(async () => {
  await resetDatabase({ withOrders: false, log: false })
  await refreshCatalog()
  admin = await login(DEMO.admin.phone); customer = await login(DEMO.customers[5].phone); other = await login(DEMO.customers[6].phone)
  reem = await login(phoneOf('reem')); najd = await login(phoneOf('najd'))
})
afterAll(async () => { await sql.end() })
/** Notifications are written just after the response (fire-and-forget) — poll briefly. */
async function eventually(check: () => Promise<boolean>, ms = 2000) { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return true; await new Promise((r) => setTimeout(r, 50)) } return check() }
const deliver = async (id: string, token: string) => { for (const to of ['accepted', 'preparing', 'ready', 'out', 'delivered']) expect((await post(`/merchant/orders/${id}/status`, { to }, { token })).status).toBe(200) }

describe('owner → merchant → customer journey', () => {
  it('admin approves a new merchant; the merchant publishes a product', async () => {
    const applicant = await login('0552220001', 'سلمى')
    const a = await post('/merchant-applications', { storeNameAr: 'حلويات سلمى', storeNameEn: 'Salma Sweets', categories: ['desserts'], cities: ['riyadh'], contactName: 'سلمى', phone: '0552220001' }, { token: applicant.accessToken })
    expect((await get('/me/notifications', { token: admin.accessToken })).body.items.some((n: any) => n.type === 'admin.application')).toBe(true)
    const ok = await post(`/admin/applications/${a.body.application.id}/approve`, { commission: 0.1, verification: { cr: true, iban: true, contact: true, documents: true } }, { token: admin.accessToken })
    storeId = ok.body.merchant.id
    merchant = { ...applicant, ...(await post('/auth/refresh', { refreshToken: applicant.refreshToken })).body }
    expect(merchant.user.role).toBe('merchant')
    expect((await get('/me/notifications', { token: merchant.accessToken })).body.items[0].type).toBe('store.approved')
    const p = await post('/merchant/products', {
      name: { ar: 'علبة معمول فاخر', en: 'Luxury maamoul box' }, desc: { ar: 'معمول بالتمر والفستق', en: 'Date & pistachio maamoul' }, category: 'desserts',
      price: 120, was: 150, stock: 10, leadHours: 3, occasions: ['eid', 'thanks'], recipients: ['mother', 'friend'],
      variants: [{ key: 'size', label: { ar: 'الحجم', en: 'Size' }, options: [{ id: 's', label: { ar: '١٢ قطعة', en: '12 pcs' }, delta: 0 }, { id: 'l', label: { ar: '٢٤ قطعة', en: '24 pcs' }, delta: 80 }] }],
      imageUrl: 'https://images.example.com/maamoul.jpg', submit: true,
    }, { token: merchant.accessToken })
    expect(p.status).toBe(201)
    productId = p.body.product.id
    expect((await post(`/admin/listings/${productId}/approve`, {}, { token: admin.accessToken })).status).toBe(200)
    const listed = (await get(`/products?merchant=${storeId}`)).body.items
    expect(listed.map((x: any) => x.id)).toContain(productId)
    expect(listed[0]).toMatchObject({ price: 120, was: 150 })
  })

  it('customer buys it (demo checkout); merchant fulfils; customer sees tracking and notifications', async () => {
    const r = await post('/orders', order([{ productId, variant: { size: 'l' } }]), { token: customer.accessToken })
    orderId = r.body.order.id
    expect(r.body.order.totals.subtotal).toBe(200)
    await post(`/orders/${orderId}/pay`, {}, { token: customer.accessToken })
    expect(await eventually(async () => (await get('/me/notifications', { token: merchant.accessToken })).body.items.some((n: any) => n.type === 'store.new_order'))).toBe(true)
    await deliver(orderId, merchant.accessToken)
    const o = (await get(`/orders/${orderId}`, { token: customer.accessToken })).body.order
    expect(o.status).toBe('delivered')
    await eventually(async () => (await get('/me/notifications', { token: customer.accessToken })).body.items.some((n: any) => n.type === 'order.delivered'))
    const inbox = (await get('/me/notifications', { token: customer.accessToken })).body
    expect(inbox.items.map((n: any) => n.type)).toEqual(expect.arrayContaining(['order.paid', 'order.accepted', 'order.out', 'order.delivered']))
    expect(inbox.unread).toBeGreaterThan(0)
    await post('/me/notifications/read', {}, { token: customer.accessToken })
    expect((await get('/me/notifications', { token: customer.accessToken })).body.unread).toBe(0)
  })

  it('admin sees the transaction, its commission, and settles the payout', async () => {
    const adminOrder = (await get(`/admin/orders?q=${orderId}`, { token: admin.accessToken })).body.items[0]
    expect(adminOrder.sub[storeId]).toMatchObject({ status: 'delivered', subtotal: 200, commission: 20 })
    const fin = (await get('/admin/finance/summary', { token: admin.accessToken })).body.items.find((x: any) => x.merchantId === storeId)
    expect(fin).toMatchObject({ commissionEarned: 20, unsettledNet: 200 })
    const pv = (await get(`/admin/settlements/preview?merchant=${storeId}&until=${today()}`, { token: admin.accessToken })).body
    expect(pv).toMatchObject({ gross: 200, deliveryFees: 20, commission: 20, net: 200, parts: 1 })
    const s = (await post('/admin/settlements', { merchantId: storeId, until: today() }, { token: admin.accessToken })).body.settlement
    expect((await post('/admin/settlements', { merchantId: storeId, until: today() }, { token: admin.accessToken })).body.error.code).toBe('nothing_to_settle')
    expect((await post(`/admin/settlements/${s.id}/pay`, { reference: 'TRX-1' }, { token: admin.accessToken })).body.error.code).toBe('invalid_transition')
    await post(`/admin/settlements/${s.id}/approve`, {}, { token: admin.accessToken })
    const paid = (await post(`/admin/settlements/${s.id}/pay`, { reference: 'SNB-778899' }, { token: admin.accessToken })).body.settlement
    expect(paid).toMatchObject({ status: 'paid', net: 200, reference: 'SNB-778899' })
    const mine = (await get('/merchant/finance', { token: merchant.accessToken })).body
    expect(mine.settlements[0]).toMatchObject({ status: 'paid', net: 200 })
    expect(mine.pending.net).toBe(0)
  })
})

describe('reviews and returns', () => {
  it('only verified buyers review; merchant replies; admin can hide', async () => {
    expect((await post(`/orders/${orderId}/reviews`, { productId, rating: 5, body: 'رائع' }, { token: other.accessToken })).status).toBe(404)
    const r = await post(`/orders/${orderId}/reviews`, { productId, rating: 4, body: 'طازج ولذيذ' }, { token: customer.accessToken })
    expect(r.status).toBe(201)
    expect((await post(`/orders/${orderId}/reviews`, { productId, rating: 5 }, { token: customer.accessToken })).body.error.code).toBe('already_reviewed')
    await post(`/merchant/reviews/${r.body.review.id}/reply`, { reply: 'شكراً لك!' }, { token: merchant.accessToken })
    const pub = (await get(`/products/${productId}/reviews`)).body
    expect(pub).toMatchObject({ count: 1, average: 4 })
    expect(pub.items[0]).toMatchObject({ merchantReply: 'شكراً لك!', verified: true })
    await patch(`/admin/reviews/${r.body.review.id}`, { status: 'hidden' }, { token: admin.accessToken })
    expect((await get(`/products/${productId}/reviews`)).body.count).toBe(0)
  })

  it('return within the window → merchant approves → refunded; window and feature switch are enforced', async () => {
    const o2 = (await post('/orders', order([{ productId }, { productId: 'ph01' }]), { token: customer.accessToken })).body.order
    await post(`/orders/${o2.id}/pay`, {}, { token: customer.accessToken })
    expect((await post(`/orders/${o2.id}/returns`, { merchantId: storeId, reason: 'تالف' }, { token: customer.accessToken })).body.error.code).toBe('not_delivered')
    await deliver(o2.id, merchant.accessToken)
    const ret = await post(`/orders/${o2.id}/returns`, { merchantId: storeId, reason: 'وصل تالفاً', details: 'العلبة مكسورة' }, { token: customer.accessToken })
    expect(ret.status).toBe(201)
    expect(ret.body.return.amount).toBe(140) // 120 + 20 delivery
    expect((await post(`/orders/${o2.id}/returns`, { merchantId: storeId, reason: 'again' }, { token: customer.accessToken })).body.error.code).toBe('return_exists')
    expect((await get('/merchant/returns', { token: najd.accessToken })).body.items).toHaveLength(0) // other stores can't see it
    expect((await post(`/merchant/returns/${ret.body.return.id}/resolve`, { decision: 'approve' }, { token: najd.accessToken })).status).toBe(404)
    const res = await post(`/merchant/returns/${ret.body.return.id}/resolve`, { decision: 'approve', note: 'نعتذر' }, { token: merchant.accessToken })
    expect(res.body.status).toBe('refunded')
    const after = (await get(`/orders/${o2.id}`, { token: customer.accessToken })).body.order
    expect(after).toMatchObject({ paymentStatus: 'partially_refunded', refundedAmount: 140 })
    // window closed
    await deliver((await (async () => { const o3 = (await post('/orders', order([{ productId: 'ph01' }]), { token: customer.accessToken })).body.order; await post(`/orders/${o3.id}/pay`, {}, { token: customer.accessToken }); return o3.id })()), reem.accessToken)
    const o3 = (await get('/orders', { token: customer.accessToken })).body.items[0]
    await db.update(schema.subOrders).set({ deliveredAt: new Date(Date.now() - 10 * 86400e3) }).where(eq(schema.subOrders.orderId, o3.id))
    expect((await post(`/orders/${o3.id}/returns`, { merchantId: 'reem', reason: 'late' }, { token: customer.accessToken })).body.error.code).toBe('return_window_closed')
    await put('/admin/settings/features', { returnsEnabled: false }, { token: admin.accessToken })
    expect((await post(`/orders/${o3.id}/returns`, { merchantId: 'reem', reason: 'x1x' }, { token: customer.accessToken })).status).toBe(403)
    await put('/admin/settings/features', { returnsEnabled: true }, { token: admin.accessToken })
  })
})

describe('store coupons', () => {
  it('apply only to that store’s items and are deducted from its settlement', async () => {
    expect((await put('/merchant/promos/SALMA20', { percent: 20, title: 'خصم العيد' }, { token: merchant.accessToken })).status).toBe(200)
    expect((await put('/merchant/promos/SALMA20', { percent: 10 }, { token: reem.accessToken })).body.error.code).toBe('code_taken')
    expect((await put('/merchant/promos/LAMMA10', { percent: 50 }, { token: reem.accessToken })).body.error.code).toBe('code_taken')
    const onlyOther = (await post('/cart/quote', { items: [{ productId: 'ph01', qty: 1, variant: {} }], promoCode: 'SALMA20' })).body
    expect(onlyOther.problems.map((p: any) => p.code)).toContain('promo_not_applicable')
    const mixed = (await post('/cart/quote', { items: [{ productId: 'ph01', qty: 1, variant: {} }, { productId, qty: 1, variant: {} }], promoCode: 'salma20' })).body
    expect(mixed.discount).toBe(24) // 20% of 120 only
    const o = (await post('/orders', order([{ productId: 'ph01' }, { productId }], { promoCode: 'SALMA20' }), { token: customer.accessToken })).body.order
    const subs = await db.select().from(schema.subOrders).where(eq(schema.subOrders.orderId, o.id))
    expect(subs.find((s) => s.merchantId === storeId)).toMatchObject({ discount: 2400, discountFundedBy: 'merchant' })
    expect(subs.find((s) => s.merchantId === 'reem')).toMatchObject({ discount: 0 })
    await post(`/orders/${o.id}/pay`, {}, { token: customer.accessToken })
    await deliver(o.id, merchant.accessToken)
    const pv = (await get(`/admin/settlements/preview?merchant=${storeId}&until=${today()}`, { token: admin.accessToken })).body
    // previous return refund (140) + this order's store-funded discount (24) are deducted
    expect(pv).toMatchObject({ gross: 240, commission: 24, refunds: 164 })
  })
})

describe('support, wishlists, admin controls', () => {
  it('ticket thread: admin replies, internal notes stay internal, others cannot read it', async () => {
    const t = (await post('/support/tickets', { subject: 'تأخر التوصيل', body: 'طلبي تأخر', orderId }, { token: customer.accessToken })).body.ticket
    expect((await get(`/support/tickets/${t.id}`, { token: other.accessToken })).status).toBe(404)
    await post(`/admin/tickets/${t.id}/messages`, { body: 'تحقق داخلي من المتجر', internal: true }, { token: admin.accessToken })
    await post(`/admin/tickets/${t.id}/messages`, { body: 'نعتذر، تم التواصل مع المتجر' }, { token: admin.accessToken })
    const mine = (await get(`/support/tickets/${t.id}`, { token: customer.accessToken })).body
    expect(mine.messages.map((m: any) => m.body)).toEqual(['طلبي تأخر', 'نعتذر، تم التواصل مع المتجر'])
    expect(mine.ticket.status).toBe('pending')
    const full = (await get(`/admin/tickets/${t.id}`, { token: admin.accessToken })).body
    expect(full.messages).toHaveLength(3)
    await patch(`/admin/tickets/${t.id}`, { status: 'resolved' }, { token: admin.accessToken })
  })

  it('wishlists can be shared publicly', async () => {
    const w = (await post('/me/wishlists', { name: 'عيد ميلاد ليان', isPublic: true }, { token: customer.accessToken })).body.wishlist
    await put(`/me/wishlists/${w.id}/items/${productId}`, {}, { token: customer.accessToken })
    await put(`/me/wishlists/${w.id}/items/ph23`, {}, { token: customer.accessToken })
    expect((await put(`/me/wishlists/${w.id}/items/ph23`, {}, { token: other.accessToken })).status).toBe(404)
    const shared = (await get(`/wishlists/shared/${w.shareToken}`)).body
    expect(shared.products.map((p: any) => p.id).sort()).toEqual([productId, 'ph23'].sort())
    await patch(`/me/wishlists/${w.id}`, { isPublic: false }, { token: customer.accessToken })
    expect((await get(`/wishlists/shared/${w.shareToken}`)).status).toBe(404)
  })

  it('suspending a customer blocks sign-in, refresh and ordering; unblocking restores', async () => {
    const victim = await login('0552220002', 'مختبر')
    await post(`/admin/users/${victim.user.id}/block`, { reason: 'احتيال مشتبه' }, { token: admin.accessToken })
    expect((await post('/orders', order([{ productId: 'ph01' }]), { token: victim.accessToken })).body.error.code).toBe('account_suspended')
    expect((await post('/auth/refresh', { refreshToken: victim.refreshToken })).status).toBe(401)
    resetRateLimits()
    await post('/auth/otp/request', { phone: '0552220002' })
    expect((await post('/auth/otp/verify', { phone: '0552220002', code: '1234' })).body.error.code).toBe('account_suspended')
    expect((await get('/admin/customers?q=مختبر', { token: admin.accessToken })).body.items[0]).toMatchObject({ blocked: true })
    await post(`/admin/users/${victim.user.id}/unblock`, {}, { token: admin.accessToken })
    expect((await login('0552220002')).user.id).toBe(victim.user.id)
  })

  it('product moderation, category switch, homepage CMS and AI settings take effect immediately', async () => {
    await post(`/admin/products/${productId}/block`, { reason: 'صورة غير مطابقة' }, { token: admin.accessToken })
    expect((await get(`/products?merchant=${storeId}`)).body.total).toBe(0)
    expect((await get('/admin/products?state=blocked', { token: admin.accessToken })).body.items.map((p: any) => p.id)).toContain(productId)
    await post(`/admin/products/${productId}/unblock`, {}, { token: admin.accessToken })
    expect((await get(`/products?merchant=${storeId}`)).body.total).toBe(1)
    await patch('/admin/categories/balloons', { active: false }, { token: admin.accessToken })
    expect((await get('/products?cat=balloons')).body.total).toBe(0)
    expect((await get('/meta')).body.categories.some((c: any) => c.id === 'balloons')).toBe(false)
    await patch('/admin/categories/balloons', { active: true }, { token: admin.accessToken })
    expect((await get('/products?cat=balloons')).body.total).toBeGreaterThan(0)
    const b = await post('/admin/cms', { kind: 'banner', title: { ar: 'عروض العيد', en: 'Eid offers' }, link: '/shop?occasion=eid', sort: 0 }, { token: admin.accessToken })
    expect((await get('/cms')).body.items.some((x: any) => x.id === b.body.block.id)).toBe(true)
    expect((await post('/admin/cms', { kind: 'banner', title: { ar: 'x', en: 'x' }, link: 'https://evil.example' }, { token: admin.accessToken })).status).toBe(400)
    await patch(`/admin/cms/${b.body.block.id}`, { active: false }, { token: admin.accessToken })
    expect((await get('/cms')).body.items.some((x: any) => x.id === b.body.block.id)).toBe(false)
    const brief = { occasion: 'birthday', recipient: 'friend', budget: 300, city: 'riyadh' }
    await put('/admin/settings/ai', { giftFinderEnabled: false, celebrationBuilderEnabled: false }, { token: admin.accessToken })
    expect((await post('/ai/bundles', { brief })).body.error.code).toBe('feature_disabled')
    await put('/admin/settings/ai', { giftFinderEnabled: true, celebrationBuilderEnabled: true }, { token: admin.accessToken })
    const ai = (await post('/ai/bundles', { brief })).body
    expect(ai).toMatchObject({ simulated: true, engine: 'rules-v1' })
    expect((await get('/settings/public')).body.ai.simulated).toBe(true)
    const log = (await get('/admin/audit?limit=300', { token: admin.accessToken })).body.items.map((e: any) => e.action)
    for (const a of ['product.block', 'category.update', 'cms.create', 'settings.ai', 'settlement.pay', 'user.block', 'return.resolve']) expect(log).toContain(a)
  })

  it('isolation: stores and customers cannot reach each other’s or the owner’s data', async () => {
    for (const path of ['/merchant/finance', '/merchant/promos', '/merchant/reviews']) {
      const r = (await get(path, { token: najd.accessToken })).body
      expect(JSON.stringify(r)).not.toContain(storeId)
    }
    expect((await get(`/merchant/products/${productId}/inventory`, { token: najd.accessToken })).status).toBe(404)
    expect((await patch(`/merchant/products/${productId}`, { price: 1 }, { token: najd.accessToken })).status).toBe(404)
    for (const path of ['/admin/customers', '/admin/finance/summary', '/admin/settings', '/admin/tickets', '/admin/cms']) expect((await get(path, { token: customer.accessToken })).status).toBe(403)
    expect((await get('/admin/finance/summary', { token: merchant.accessToken })).status).toBe(403)
    const fulfil = await login(DEMO.reemFulfilment.phone)
    expect((await get('/merchant/promos', { token: fulfil.accessToken })).status).toBe(403)
    expect((await get('/merchant/finance', { token: fulfil.accessToken })).status).toBe(403)
  })
})

describe('cross-store order access', () => {
  it('another store gets 404 (not an error) for an order it is not part of', async () => {
    expect((await get(`/merchant/orders/${orderId}`, { token: najd.accessToken })).status).toBe(404)
    expect((await get(`/merchant/orders/${orderId}`, { token: merchant.accessToken })).status).toBe(200)
  })
})
