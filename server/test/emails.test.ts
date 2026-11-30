import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { sql } from '../src/db/client'
import { resetDatabase } from '../src/db/reset'
import { DEMO } from '../src/db/seed'
import { STATIC_MERCHANTS } from '../src/db/static-data'
import { refreshCatalog } from '../src/services/catalog'
import { sentInMemory } from '../src/providers/email'
import * as T from '../src/emails/templates'
import { post, patch, login, order } from './helpers'

beforeAll(async () => { await resetDatabase({ withOrders: false, log: false }); await refreshCatalog() })
afterAll(async () => { await sql.end() })

const evil = '<script>alert(1)</script>"\'&'

describe('email templates', () => {
  it('render bilingual, branded HTML and escape user input', () => {
    const e = T.orderConfirmation({
      id: 'LM-248001', customerName: evil, recipientName: evil, deliveryDate: '2026-12-01', deliverySlot: '18:00–22:00',
      lines: [{ name: { ar: evil, en: evil }, qty: 2, unit: 99.5 }], totals: { subtotal: 199, delivery: 20, discount: 0, total: 219 },
    })
    expect(e.html).not.toContain('<script>')
    expect(e.html).toContain('&lt;script&gt;')
    expect(e.html).toContain('dir="rtl"')
    expect(e.html).toContain('brand/lamma-wordmark.png')
    expect(e.html).toContain('#0F5A48')
    expect(e.html).toContain('219 ر.س'); expect(e.html).toContain('SAR 219')
    expect(e.subject).toContain('LM-248001')
    for (const x of [
      T.orderStatusUpdate({ id: 'LM-1', customerName: evil, status: 'out', merchantName: { ar: evil, en: evil } }),
      T.merchantNewOrder({ id: 'LM-1', merchantName: evil, deliveryDate: 'd', deliverySlot: 's', lines: [], payout: 10 }),
      T.merchantApproved({ storeName: evil, contactName: evil }),
    ]) { expect(x.html).not.toContain('<script>'); expect(x.text.length).toBeGreaterThan(10) }
  })
})

describe('order emails', () => {
  it('payment emails the customer and each store; status changes email the customer', async () => {
    const customer = await login(DEMO.customers[1].phone)
    await patch('/me', { email: 'customer@example.com' }, { token: customer.accessToken })
    const reem = await login(DEMO.merchantPhone(STATIC_MERCHANTS.findIndex((m) => m.id === 'reem')))
    await patch('/merchant/me', { contactEmail: 'reem@example.com' }, { token: reem.accessToken })
    sentInMemory.length = 0
    const o = (await post('/orders', order([{ productId: 'ph01' }, { productId: 'ph17' }]), { token: customer.accessToken })).body.order
    await post(`/orders/${o.id}/pay`, {}, { token: customer.accessToken })
    await new Promise((r) => setTimeout(r, 300))
    expect(sentInMemory.find((m) => m.to === 'customer@example.com')?.email.subject).toContain(o.id)
    expect(sentInMemory.find((m) => m.to === 'reem@example.com')?.email.subject).toContain('طلب جديد')
    sentInMemory.length = 0
    await post(`/merchant/orders/${o.id}/status`, { to: 'accepted' }, { token: reem.accessToken })
    await new Promise((r) => setTimeout(r, 300))
    expect(sentInMemory.map((m) => m.email.subject).join()).toContain('قبِل المتجر الطلب')
  })
})
