import { beforeAll, afterAll, afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { db, schema, sql } from '../src/db/client'
import { resetDatabase } from '../src/db/reset'
import { DEMO } from '../src/db/seed'
import { STATIC_MERCHANTS } from '../src/db/static-data'
import { refreshCatalog } from '../src/services/catalog'
import { useProviderForTests, signWebhook } from '../src/providers/payments'
import { resetRateLimits } from '../src/lib/rate-limit'
import { app, get, post, call, login, order } from './helpers'

const phoneOf = (id: string) => DEMO.merchantPhone(STATIC_MERCHANTS.findIndex((m) => m.id === id))
type S = Awaited<ReturnType<typeof login>>
let cust: S, admin: S, reem: S, najd: S
const RETURN = 'http://localhost:5173/#/order/'
const stockOf = async (id: string) => (await db.select({ s: schema.products.stock }).from(schema.products).where(eq(schema.products.id, id)))[0].s
const orderRow = async (id: string) => (await db.select().from(schema.orders).where(eq(schema.orders.id, id)))[0]

beforeAll(async () => {
  await resetDatabase({ withOrders: false, log: false })
  await refreshCatalog()
  cust = await login(DEMO.customers[3].phone); admin = await login(DEMO.admin.phone)
  reem = await login(phoneOf('reem')); najd = await login(phoneOf('najd'))
})
afterEach(() => { useProviderForTests('demo'); resetRateLimits() })
afterAll(async () => { await sql.end() })

async function checkout(path: string, outcome: 'approve' | 'decline' | 'cancel') {
  const u = new URL(path)
  const page = await app.request(u.pathname + u.search)
  const token = u.searchParams.get('token')!
  const form = new FormData(); form.append('token', token); form.append('outcome', outcome)
  const res = await app.request(`${u.pathname}/complete`, { method: 'POST', body: form })
  return { page, res }
}
describe('sandbox gateway (hosted checkout + signed webhooks)', () => {
  it('redirects to the hosted page; approving pays the order and returns the customer', async () => {
    useProviderForTests('sandbox')
    const r = await post('/orders', order([{ productId: 'ph01' }], { returnUrl: RETURN }), { token: cust.accessToken })
    expect(r.status).toBe(201)
    expect(r.body.payment).toMatchObject({ provider: 'sandbox', kind: 'redirect', test: true })
    expect(r.body.order.paymentStatus).toBe('pending')
    const { page, res } = await checkout(r.body.payment.url, 'approve')
    const html = await page.text()
    expect(html).toContain('SANDBOX'); expect(html).toContain(String(r.body.order.totals.total))
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(`${RETURN}${r.body.order.id}?payment=succeeded`)
    const o = (await get(`/orders/${r.body.order.id}`, { token: cust.accessToken })).body.order
    expect(o.paymentStatus).toBe('paid')
    expect((await get('/merchant/orders', { token: reem.accessToken })).body.items.some((x: any) => x.id === o.id)).toBe(true)
    expect((await post(`/orders/${o.id}/pay`, {}, { token: cust.accessToken })).body.alreadyPaid).toBe(true)
  })

  it('a declined card keeps the order pending; a retry with a new attempt succeeds', async () => {
    useProviderForTests('sandbox')
    const r = await post('/orders', order([{ productId: 'ph17' }], { returnUrl: RETURN }), { token: cust.accessToken })
    const { res } = await checkout(r.body.payment.url, 'decline')
    expect(res.headers.get('location')).toContain('payment=failed')
    expect((await orderRow(r.body.order.id)).paymentStatus).toBe('pending')
    expect((await post(`/orders/${r.body.order.id}/pay`, {}, { token: cust.accessToken })).body.error.code).toBe('use_checkout')
    const retry = await post(`/orders/${r.body.order.id}/payments`, { returnUrl: RETURN }, { token: cust.accessToken })
    expect(retry.status).toBe(201)
    await checkout(retry.body.payment.url, 'approve')
    expect((await orderRow(r.body.order.id)).paymentStatus).toBe('paid')
    const attempts = (await get(`/admin/orders/${r.body.order.id}/payments`, { token: admin.accessToken })).body.items
    expect(attempts.map((a: any) => a.status).sort()).toEqual(['failed', 'paid'])
    expect(attempts[0].checkoutToken).toBeUndefined()
  })

  it('rejects forged, stale or replayed webhooks and amount mismatches', async () => {
    useProviderForTests('sandbox')
    const r = await post('/orders', order([{ productId: 'ph48' }]), { token: cust.accessToken })
    const pid = r.body.payment.paymentId
    const ev = { id: 'evt_test_1', type: 'payment.succeeded', paymentId: pid, amount: 1, providerRef: 'x' }
    const raw = JSON.stringify(ev)
    const send = (body: string, sig: string) => app.request('/api/v1/webhooks/payments/sandbox', { method: 'POST', headers: { 'lamma-signature': sig }, body })
    expect((await send(raw, 't=1,v1=deadbeef')).status).toBe(400)
    expect((await send(raw, signWebhook(raw, 'wrong-secret-wrong-secret'))).status).toBe(400)
    expect((await send(raw, signWebhook(raw, undefined, Math.floor(Date.now() / 1000) - 3600))).status).toBe(400)
    const mismatch = await (await send(raw, signWebhook(raw))).json() as any
    expect(mismatch.result).toBe('amount_mismatch')
    expect((await orderRow(r.body.order.id)).paymentStatus).toBe('pending')
    // a correct event, delivered twice: applied once
    const retry = await post(`/orders/${r.body.order.id}/payments`, {}, { token: cust.accessToken })
    const good = JSON.stringify({ id: 'evt_test_2', type: 'payment.succeeded', paymentId: retry.body.payment.paymentId, amount: (await orderRow(r.body.order.id)).total, providerRef: 'sbx_ok' })
    const a = await (await send(good, signWebhook(good))).json() as any
    const b = await (await send(good, signWebhook(good))).json() as any
    expect([a.result, b.duplicate]).toEqual(['paid', true])
    const events = await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, r.body.order.id))
    expect(events.filter((e) => e.status === 'paid')).toHaveLength(1)
  })

  it('a payment that arrives after the order expired is refunded automatically', async () => {
    useProviderForTests('sandbox')
    const r = await post('/orders', order([{ productId: 'ph31' }]), { token: cust.accessToken })
    await post(`/orders/${r.body.order.id}/cancel`, {}, { token: cust.accessToken })
    const total = (await orderRow(r.body.order.id)).total
    const late = JSON.stringify({ id: 'evt_late', type: 'payment.succeeded', paymentId: r.body.payment.paymentId, amount: total, providerRef: 'sbx_late' })
    const res = await (await app.request('/api/v1/webhooks/payments/sandbox', { method: 'POST', headers: { 'lamma-signature': signWebhook(late) }, body: late })).json() as any
    expect(res.result).toBe('late_payment_refunded')
    const o = await orderRow(r.body.order.id)
    expect(o.paymentStatus).toBe('expired')
    const rf = await db.select().from(schema.refunds).where(eq(schema.refunds.orderId, o.id))
    expect(rf).toHaveLength(1); expect(rf[0]).toMatchObject({ amount: total, status: 'succeeded' })
  })

  it('checkout page needs the secret token; return URLs must be our own origins', async () => {
    useProviderForTests('sandbox')
    const r = await post('/orders', order([{ productId: 'ph23' }]), { token: cust.accessToken })
    const u = new URL(r.body.payment.url)
    expect((await app.request(`${u.pathname}?token=nope`)).status).toBe(404)
    const evil = await post('/orders', order([{ productId: 'ph23' }], { returnUrl: 'https://evil.example/#/' }), { token: cust.accessToken })
    expect(evil.body.error.code).toBe('invalid_return_url')
  })
})

describe('idempotent checkout', () => {
  it('the same Idempotency-Key returns the same order, even when sent concurrently', async () => {
    const before = await stockOf('ph05')
    const h = { token: cust.accessToken, headers: { 'idempotency-key': 'checkout-abc-12345' } }
    const [a, b, c2] = await Promise.all([1, 2, 3].map(() => post('/orders', order([{ productId: 'ph05' }]), h)))
    const ids = new Set([a, b, c2].map((x) => x.body.order.id))
    expect(ids.size).toBe(1)
    expect([a, b, c2].filter((x) => x.status === 201)).toHaveLength(1)
    expect([a, b, c2].filter((x) => x.body.replayed)).toHaveLength(2)
    expect(await stockOf('ph05')).toBe(before - 1)
    const other = await post('/orders', order([{ productId: 'ph05' }]), { token: cust.accessToken, headers: { 'idempotency-key': 'checkout-xyz-99999' } })
    expect(other.body.order.id).not.toBe(a.body.order.id)
    expect((await post('/orders', order([{ productId: 'ph05' }]), { token: cust.accessToken, headers: { 'idempotency-key': 'bad key!' } })).status).toBe(400)
  })
})

describe('refunds', () => {
  it('a store rejecting its part refunds exactly that part (with its share of the discount); others continue', async () => {
    const r = await post('/orders', order([{ productId: 'ph01' }, { productId: 'ph17', qty: 2 }], { promoCode: 'LAMMA10' }), { token: cust.accessToken })
    const id = r.body.order.id
    await post(`/orders/${id}/pay`, {}, { token: cust.accessToken })
    const o = await orderRow(id)
    const subs = await db.select().from(schema.subOrders).where(eq(schema.subOrders.orderId, id))
    const najdSub = subs.find((s) => s.merchantId === 'najd')!
    const expected = najdSub.subtotal + najdSub.deliveryFee - Math.round(o.discount * najdSub.subtotal / o.subtotal)
    await post(`/merchant/orders/${id}/status`, { to: 'rejected' }, { token: najd.accessToken })
    const after = (await get(`/orders/${id}`, { token: cust.accessToken })).body.order
    expect(after.paymentStatus).toBe('partially_refunded')
    expect(after.refunds).toHaveLength(1)
    expect(Math.round(after.refundedAmount * 100)).toBe(expected)
    expect((await post(`/merchant/orders/${id}/status`, { to: 'accepted' }, { token: reem.accessToken })).status).toBe(200)
    // admin refunds a custom amount, then the remainder; nothing more can be refunded
    expect((await post(`/admin/orders/${id}/refunds`, { amount: 10, reason: 'late delivery goodwill' }, { token: admin.accessToken })).status).toBe(201)
    const full = await post(`/admin/orders/${id}/refunds`, { reason: 'customer complaint' }, { token: admin.accessToken })
    expect(full.body.order.paymentStatus).toBe('refunded')
    expect(full.body.order.refundedAmount).toBe(full.body.order.totals.total)
    expect((await post(`/admin/orders/${id}/refunds`, { amount: 1, reason: 'again' }, { token: admin.accessToken })).body.error.code).toBe('nothing_to_refund')
    const log = (await get(`/admin/audit?entityType=order&entityId=${id}`, { token: admin.accessToken })).body.items
    expect(log.filter((e: any) => e.action === 'order.refund')).toHaveLength(2)
  })

  it('cancelling after a partial refund refunds only the remainder', async () => {
    const r = await post('/orders', order([{ productId: 'ph01' }, { productId: 'ph17' }]), { token: cust.accessToken })
    const id = r.body.order.id
    await post(`/orders/${id}/pay`, {}, { token: cust.accessToken })
    await post(`/admin/orders/${id}/refunds`, { amount: 50, reason: 'partial' }, { token: admin.accessToken })
    await post(`/admin/orders/${id}/cancel`, {}, { token: admin.accessToken })
    const o = await orderRow(id)
    const rf = await db.select().from(schema.refunds).where(eq(schema.refunds.orderId, id))
    expect(rf.reduce((a, x) => a + x.amount, 0)).toBe(o.total)
    expect(o.paymentStatus).toBe('refunded')
  })

  it('support admins cannot refund; finance admins can', async () => {
    const u = await login('0551115555')
    await call('PATCH', `/admin/users/${u.user.id}`, { token: admin.accessToken, body: { role: 'admin', adminRole: 'support' } })
    const support = await login('0551115555')
    const r = await post('/orders', order([{ productId: 'ph48' }]), { token: cust.accessToken })
    await post(`/orders/${r.body.order.id}/pay`, {}, { token: cust.accessToken })
    expect((await post(`/admin/orders/${r.body.order.id}/refunds`, { reason: 'test' }, { token: support.accessToken })).status).toBe(403)
    await call('PATCH', `/admin/users/${u.user.id}`, { token: admin.accessToken, body: { role: 'admin', adminRole: 'finance' } })
    expect((await post(`/admin/orders/${r.body.order.id}/refunds`, { reason: 'test' }, { token: support.accessToken })).status).toBe(201)
  })
})
