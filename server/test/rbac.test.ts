import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { db, schema, sql } from '../src/db/client'
import { resetDatabase } from '../src/db/reset'
import { DEMO } from '../src/db/seed'
import { STATIC_MERCHANTS } from '../src/db/static-data'
import { refreshCatalog } from '../src/services/catalog'
import { get, post, put, patch, del, login, order } from './helpers'

const phoneOf = (id: string) => DEMO.merchantPhone(STATIC_MERCHANTS.findIndex((m) => m.id === id))
type S = Awaited<ReturnType<typeof login>>
let admin: S, owner: S, fulfil: S, customer: S

beforeAll(async () => {
  await resetDatabase({ withOrders: true, log: false })
  await refreshCatalog()
  admin = await login(DEMO.admin.phone)
  owner = await login(phoneOf('reem'))
  fulfil = await login(DEMO.reemFulfilment.phone)
  customer = await login(DEMO.customers[2].phone)
})
afterAll(async () => { await sql.end() })

const product = { name: { ar: 'منتج', en: 'Item' }, desc: { ar: 'وصف', en: 'desc' }, category: 'gifts', price: 50, stock: 5, leadHours: 3, occasions: ['thanks'], recipients: ['friend'] }

describe('store roles', () => {
  it('every seeded store user is its owner; the admin is a super admin', async () => {
    const staff = await db.select().from(schema.merchantStaff)
    expect(staff.filter((s) => s.role === 'owner')).toHaveLength(15)
    const [a] = await db.select().from(schema.users).where(eq(schema.users.role, 'admin'))
    expect(a.adminRole).toBe('super')
    expect((await get('/merchant/me', { token: owner.accessToken })).body.myRole).toBe('owner')
  })

  it('fulfilment staff handle orders but not products, stats or staff', async () => {
    const t = { token: fulfil.accessToken }
    const orders = await get('/merchant/orders?status=open', t)
    expect(orders.status).toBe(200)
    const o = (await post('/orders', order([{ productId: 'ph01' }]), { token: customer.accessToken })).body.order
    await post(`/orders/${o.id}/pay`, {}, { token: customer.accessToken })
    expect((await post(`/merchant/orders/${o.id}/status`, { to: 'accepted' }, t)).status).toBe(200)
    expect((await post('/merchant/products', product, t)).status).toBe(403)
    expect((await get('/merchant/stats', t)).status).toBe(403)
    expect((await get('/merchant/staff', t)).status).toBe(403)
    expect((await post('/merchant/staff', { phone: '0551110000', role: 'catalog' }, t)).status).toBe(403)
  })

  it('owner invites a catalogue editor who can manage products but not fulfil orders', async () => {
    const r = await post('/merchant/staff', { phone: '0551112222', name: 'محررة كتالوج', role: 'catalog' }, { token: owner.accessToken })
    expect(r.status).toBe(201)
    const editor = await login('0551112222')
    expect(editor.user).toMatchObject({ role: 'merchant', merchantId: 'reem' })
    expect((await post('/merchant/products', product, { token: editor.accessToken })).status).toBe(201)
    const o = (await get('/merchant/orders', { token: owner.accessToken })).body.items[0]
    expect((await post(`/merchant/orders/${o.id}/status`, {}, { token: editor.accessToken })).status).toBe(403)
    const team = (await get('/merchant/staff', { token: owner.accessToken })).body.items
    expect(team.map((m: any) => m.role).sort()).toEqual(['catalog', 'fulfilment', 'owner'])
  })

  it('cannot recruit someone from another store, nor remove the last owner', async () => {
    expect((await post('/merchant/staff', { phone: '0' + phoneOf('najd').slice(4), role: 'manager' }, { token: owner.accessToken })).status).toBe(409)
    expect((await post('/merchant/staff', { phone: '0500000001', role: 'manager' }, { token: owner.accessToken })).status).toBe(409)
    expect((await del(`/merchant/staff/${owner.user.id}`, { token: owner.accessToken })).status).toBe(409)
    expect((await patch(`/merchant/staff/${owner.user.id}`, { role: 'manager' }, { token: owner.accessToken })).status).toBe(409)
  })

  it('removing a staff member cuts access immediately, even with a valid token', async () => {
    const editor = await login('0551112222')
    expect((await get('/merchant/products', { token: editor.accessToken })).status).toBe(200)
    expect((await del(`/merchant/staff/${editor.user.id}`, { token: owner.accessToken })).status).toBe(200)
    expect((await get('/merchant/products', { token: editor.accessToken })).status).toBe(403)
    expect((await post('/auth/refresh', { refreshToken: editor.refreshToken })).status).toBe(401)
  })
})

describe('admin roles', () => {
  it('support admins can read orders but not change stores, roles or read the audit log', async () => {
    const u = await login('0551113333', 'دعم')
    const r = await patch(`/admin/users/${u.user.id}`, { role: 'admin', adminRole: 'support' }, { token: admin.accessToken })
    expect(r.body.user.adminRole).toBe('support')
    const support = await login('0551113333')
    const t = { token: support.accessToken }
    expect((await get('/admin/orders', t)).status).toBe(200)
    expect((await patch('/admin/merchants/najd', { status: 'suspended' }, t)).status).toBe(403)
    expect((await patch(`/admin/users/${customer.user.id}`, { role: 'admin' }, t)).status).toBe(403)
    expect((await get('/admin/audit', t)).status).toBe(403)
    expect((await put('/admin/promos/X10X', { percent: 10 }, t)).status).toBe(403)
    // support may act inside a store to help with orders, but not edit its catalogue
    expect((await get('/merchant/orders', { ...t, headers: { 'x-merchant-id': 'reem' } })).status).toBe(200)
    expect((await post('/merchant/products', product, { ...t, headers: { 'x-merchant-id': 'reem' } })).status).toBe(403)
  })

  it('a demoted admin loses access on the next request', async () => {
    const u = await login('0551114444')
    await patch(`/admin/users/${u.user.id}`, { role: 'admin', adminRole: 'ops' }, { token: admin.accessToken })
    const ops = await login('0551114444')
    expect((await get('/admin/stats', { token: ops.accessToken })).status).toBe(200)
    await patch(`/admin/users/${u.user.id}`, { role: 'customer' }, { token: admin.accessToken })
    expect((await get('/admin/stats', { token: ops.accessToken })).status).toBe(403)
  })
})

describe('audit log', () => {
  it('records privileged actions with actor, before and after', async () => {
    await patch('/admin/merchants/najd', { commission: 0.11 }, { token: admin.accessToken })
    const created = (await post('/merchant/products', product, { token: owner.accessToken })).body.product
    await patch(`/merchant/products/${created.id}`, { price: 60 }, { token: owner.accessToken })
    const log = (await get('/admin/audit?limit=200', { token: admin.accessToken })).body.items
    const m = log.find((e: any) => e.action === 'merchant.update' && e.entityId === 'najd')
    expect(m).toMatchObject({ actorUserId: admin.user.id, actorRole: 'admin:super', before: { commission: 0.12 }, after: { commission: 0.11 } })
    const p = log.find((e: any) => e.action === 'product.update' && e.entityId === created.id)
    expect(p).toMatchObject({ actorRole: 'staff:owner', merchantId: 'reem', before: { price: 50 }, after: { price: 60 } })
    for (const a of ['staff.add', 'staff.remove', 'user.role', 'order.status', 'product.create']) expect(log.some((e: any) => e.action === a)).toBe(true)
    const one = (await get(`/admin/audit?entityType=merchant&entityId=najd`, { token: admin.accessToken })).body.items
    expect(one.every((e: any) => e.entityId === 'najd')).toBe(true)
  })
})
