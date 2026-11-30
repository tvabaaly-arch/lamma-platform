import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { eq, sql as dsql } from 'drizzle-orm'
import { db, schema, sql } from '../src/db/client'
import { resetDatabase } from '../src/db/reset'
import { DEMO } from '../src/db/seed'
import { STATIC_MERCHANTS } from '../src/db/static-data'
import { refreshCatalog } from '../src/services/catalog'
import { normDistrict } from '../src/services/delivery'
import { get, post, put, patch, login, order, inDays } from './helpers'

const phoneOf = (id: string) => DEMO.merchantPhone(STATIC_MERCHANTS.findIndex((m) => m.id === id))
type S = Awaited<ReturnType<typeof login>>
let cust: S, admin: S, reem: S, najd: S
const addr = (district: string) => ({ recipient: { name: 'منيرة', phone: '0551234567', city: 'riyadh', district, address: '' } })

beforeAll(async () => {
  await resetDatabase({ withOrders: false, log: false })
  await refreshCatalog()
  cust = await login(DEMO.customers[4].phone); admin = await login(DEMO.admin.phone)
  reem = await login(phoneOf('reem')); najd = await login(phoneOf('najd'))
})
afterAll(async () => { await sql.end() })

describe('Riyadh delivery zones', () => {
  it('lists the launch zones and normalises district spelling', async () => {
    const z = (await get('/delivery/zones?city=riyadh')).body.items
    expect(z.map((x: any) => x.code)).toEqual(['riyadh-north', 'riyadh-central', 'riyadh-east', 'riyadh-west', 'riyadh-south'])
    expect(normDistrict('حي  الملقا')).toBe(normDistrict('الملقا'))
    expect(normDistrict('حى النرجس')).toBe('النرجس')
  })

  it('prices delivery per store by zone, with a safe fallback for unknown districts', async () => {
    const items = [{ productId: 'ph01', qty: 1, variant: {} }, { productId: 'ph17', qty: 1, variant: {} }]
    const east = (await post('/cart/quote', { items, city: 'riyadh', district: 'حي الروضة' })).body
    expect(east).toMatchObject({ delivery: 50, deliveryFeePerStore: 25, zone: { code: 'riyadh-east' } })
    const north = (await post('/cart/quote', { items, city: 'riyadh', district: 'الملقا' })).body
    expect(north).toMatchObject({ delivery: 40, zone: { code: 'riyadh-north' } })
    const unknown = (await post('/cart/quote', { items, city: 'riyadh', district: 'حي غير معروف' })).body
    expect(unknown).toMatchObject({ delivery: 40, zone: null })
    expect(unknown.problems).toEqual([])
  })

  it('a zone with extra lead time removes too-early slots', async () => {
    const items = [{ productId: 'ph01', qty: 1, variant: {} }] // 3h lead
    const south = (await post('/delivery/slots', { items, city: 'riyadh', district: 'الشفا', days: 2 })).body
    const north = (await post('/delivery/slots', { items, city: 'riyadh', district: 'النرجس', days: 2 })).body
    expect(south.maxLeadHours).toBe(3) // max(product 3h, zone 2h)
    expect(north.maxLeadHours).toBe(3)
  })

  it('orders store the zone and its fee; admins (ops) can change fees, catalogue admins cannot', async () => {
    const o = (await post('/orders', order([{ productId: 'ph01' }], addr('حي النسيم')), { token: cust.accessToken })).body.order
    expect(o.totals.delivery).toBe(25)
    const [sub] = await db.select().from(schema.subOrders).where(eq(schema.subOrders.orderId, o.id))
    expect(sub).toMatchObject({ zoneCode: 'riyadh-east', deliveryFee: 2500 })
    const zone = { city: 'riyadh', nameAr: 'شرق الرياض', nameEn: 'East Riyadh', districts: ['الروضة', 'النسيم'], fee: 30, minLeadHours: 0, active: true, sort: 3 }
    const u = await login('0551116666')
    await patch(`/admin/users/${u.user.id}`, { role: 'admin', adminRole: 'catalog' }, { token: admin.accessToken })
    const catalogAdmin = await login('0551116666')
    expect((await put('/admin/zones/riyadh-east', zone, { token: catalogAdmin.accessToken })).status).toBe(403)
    expect((await put('/admin/zones/riyadh-east', zone, { token: admin.accessToken })).status).toBe(200)
    expect((await post('/cart/quote', { items: [{ productId: 'ph01', qty: 1, variant: {} }], city: 'riyadh', district: 'النسيم' })).body.delivery).toBe(30)
    const log = (await get('/admin/audit?entityType=delivery_zone&entityId=riyadh-east', { token: admin.accessToken })).body.items
    expect(log[0]).toMatchObject({ action: 'zone.upsert', before: { fee: 25 }, after: { fee: 30 } })
  })
})

describe('inventory ledger', () => {
  it('records reservations, releases and store adjustments; the ledger always equals stock', async () => {
    const o = (await post('/orders', order([{ productId: 'ph17', qty: 2 }]), { token: cust.accessToken })).body.order
    await post(`/orders/${o.id}/pay`, {}, { token: cust.accessToken })
    await post(`/merchant/orders/${o.id}/status`, { to: 'rejected' }, { token: najd.accessToken })
    await patch('/merchant/products/ph17', { stock: 40 }, { token: najd.accessToken })
    const inv = (await get('/merchant/products/ph17/inventory', { token: najd.accessToken })).body
    expect(inv.stock).toBe(40)
    expect(inv.items.map((m: any) => m.reason)).toEqual(['store_adjust', 'order_release', 'order_reserve', 'opening_balance'])
    expect(inv.items.find((m: any) => m.reason === 'order_reserve')).toMatchObject({ delta: -2, orderId: o.id })
    // reconciliation across every product: sum(delta) == stock
    const mismatches = await db.execute(dsql`select p.id from products p left join inventory_movements m on m.product_id = p.id group by p.id, p.stock having coalesce(sum(m.delta),0) <> p.stock`)
    expect([...mismatches]).toEqual([])
    expect((await get('/merchant/products/ph17/inventory', { token: reem.accessToken })).status).toBe(404)
  })
})

describe('delivery exceptions and courier details', () => {
  it('failed delivery → reason required → redelivery → delivered; tracking shows the courier', async () => {
    const o = (await post('/orders', order([{ productId: 'ph01' }]), { token: cust.accessToken })).body.order
    await post(`/orders/${o.id}/pay`, {}, { token: cust.accessToken })
    for (const to of ['accepted', 'preparing', 'ready']) await post(`/merchant/orders/${o.id}/status`, { to }, { token: reem.accessToken })
    expect((await patch(`/merchant/orders/${o.id}/delivery`, { courierName: 'مندوب', trackingUrl: 'http://insecure.example' }, { token: reem.accessToken })).status).toBe(400)
    await patch(`/merchant/orders/${o.id}/delivery`, { courierName: 'سمسا', trackingRef: 'SMSA-123', trackingUrl: 'https://track.example/SMSA-123' }, { token: reem.accessToken })
    await post(`/merchant/orders/${o.id}/status`, { to: 'out' }, { token: reem.accessToken })
    expect((await post(`/merchant/orders/${o.id}/status`, { to: 'exception' }, { token: reem.accessToken })).body.error.code).toBe('reason_required')
    await post(`/merchant/orders/${o.id}/status`, { to: 'exception', note: 'المستلم لا يرد' }, { token: reem.accessToken })
    const mine = (await get(`/orders/${o.id}`, { token: cust.accessToken })).body.order
    expect(mine.status).toBe('exception')
    expect(mine.sub.reem.delivery).toMatchObject({ courierName: 'سمسا', exceptionReason: 'المستلم لا يرد', attempts: 1 })
    const pub = (await get(`/track/${o.id}?token=${mine.publicToken}`)).body.order
    expect(pub.sub.reem.delivery).toMatchObject({ courierName: 'سمسا', trackingUrl: 'https://track.example/SMSA-123' })
    expect(pub.sub.reem.delivery.exceptionReason).toBeUndefined()
    expect(pub.sub.reem.delivery.trackingRef).toBeUndefined()
    // next step from an exception is a redelivery attempt
    const redo = await post(`/merchant/orders/${o.id}/status`, {}, { token: reem.accessToken })
    expect(redo.body.status).toBe('out')
    await post(`/merchant/orders/${o.id}/status`, { to: 'delivered' }, { token: reem.accessToken })
    const done = (await get(`/orders/${o.id}`, { token: cust.accessToken })).body.order
    expect(done).toMatchObject({ status: 'delivered' })
    expect(done.sub.reem.delivery.attempts).toBe(2)
  })

  it('an unresolved exception can be cancelled by an admin, refunding that store’s part', async () => {
    const o = (await post('/orders', order([{ productId: 'ph01' }]), { token: cust.accessToken })).body.order
    await post(`/orders/${o.id}/pay`, {}, { token: cust.accessToken })
    for (const to of ['accepted', 'preparing', 'ready', 'out']) await post(`/merchant/orders/${o.id}/status`, { to }, { token: reem.accessToken })
    await post(`/merchant/orders/${o.id}/status`, { to: 'exception', note: 'عنوان غير صحيح' }, { token: reem.accessToken })
    await post(`/admin/orders/${o.id}/status`, { merchantId: 'reem', to: 'cancelled', note: 'تعذر التسليم' }, { token: admin.accessToken })
    const after = (await get(`/orders/${o.id}`, { token: cust.accessToken })).body.order
    expect(after.paymentStatus).toBe('refunded')
    expect(after.status).toBe('cancelled')
  })
})
