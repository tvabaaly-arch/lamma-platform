/*
 * Customer / merchant notifications for order events. Email for now (console provider until a real
 * one is configured); SMS, WhatsApp and push plug in here later. Never throws into the order flow.
 */
import { eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { toSar } from '../lib/money'
import { sendEmail } from '../providers/email'
import * as T from '../emails/templates'
import { merchantFromCache } from './catalog'
import { notifyUsers, notifyStore } from './inbox'

const CUSTOMER_STATUSES = new Set(['accepted', 'out', 'delivered', 'rejected'])

async function orderBundle(orderId: string) {
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId))
  if (!o) return null
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, o.userId))
  const items = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId))
  const subs = await db.select().from(schema.subOrders).where(eq(schema.subOrders.orderId, orderId))
  return { o, u, items, subs }
}

export async function onOrderPaid(orderId: string) {
  try {
    const b = await orderBundle(orderId)
    if (!b) return
    const { o, u, items, subs } = b
    const line = (i: (typeof items)[number]) => ({ name: { ar: i.nameAr, en: i.nameEn }, qty: i.qty, unit: toSar(i.unitPrice) })
    sendEmail(u?.email, T.orderConfirmation({
      id: o.id, customerName: u?.name ?? o.senderName, recipientName: o.recipient.name, deliveryDate: o.deliveryDate, deliverySlot: o.deliverySlot,
      lines: items.map(line), totals: { subtotal: toSar(o.subtotal), delivery: toSar(o.deliveryFee), discount: toSar(o.discount), total: toSar(o.total) },
    }))
    await notifyUsers([o.userId], { type: 'order.paid', title: { ar: `تم تأكيد طلبك ${o.id}`, en: `Order ${o.id} confirmed` }, body: { ar: `إلى ${o.recipient.name}`, en: `To ${o.recipient.name}` }, link: `/order/${o.id}` })
    for (const s of subs) await notifyStore(s.merchantId, { type: 'store.new_order', title: { ar: `طلب جديد ${o.id}`, en: `New order ${o.id}` }, body: { ar: `للتوصيل ${o.deliveryDate} ${o.deliverySlot}`, en: `For ${o.deliveryDate} ${o.deliverySlot}` }, link: '/dashboard/merchant' })
    const merchants = await db.select().from(schema.merchants).where(inArray(schema.merchants.id, subs.map((s) => s.merchantId)))
    for (const s of subs) {
      const m = merchants.find((x) => x.id === s.merchantId)
      sendEmail(m?.contactEmail, T.merchantNewOrder({
        id: o.id, merchantName: m?.nameAr ?? s.merchantId, deliveryDate: o.deliveryDate, deliverySlot: o.deliverySlot,
        lines: items.filter((i) => i.merchantId === s.merchantId).map(line), payout: toSar(s.subtotal + s.deliveryFee - s.commission),
      }))
    }
  } catch (e) { console.error('[notify] order paid', e) }
}

const STATUS_TEXT: Record<string, { ar: string; en: string }> = {
  accepted: { ar: 'قبِل المتجر طلبك', en: 'The store accepted your order' }, preparing: { ar: 'طلبك قيد التجهيز', en: 'Your order is being prepared' },
  out: { ar: 'طلبك في الطريق', en: 'Your order is on its way' }, delivered: { ar: 'تم توصيل طلبك', en: 'Your order was delivered' },
  rejected: { ar: 'اعتذر المتجر عن جزء من طلبك — تم الاسترداد', en: 'A store declined part of your order — refunded' },
  exception: { ar: 'تعذّر تسليم طلبك — سيعاد المحاولة', en: 'Delivery failed — another attempt is coming' },
  cancelled: { ar: 'أُلغي جزء من طلبك', en: 'Part of your order was cancelled' },
}

export async function onStatusChanged(orderId: string, merchantId: string, status: string) {
  try {
    if (STATUS_TEXT[status]) {
      const [o] = await db.select({ userId: schema.orders.userId }).from(schema.orders).where(eq(schema.orders.id, orderId))
      if (o) await notifyUsers([o.userId], { type: `order.${status}`, title: STATUS_TEXT[status], body: { ar: orderId, en: orderId }, link: `/order/${orderId}` })
    }
  } catch (e) { console.error('[notify] inbox', e) }
  if (!CUSTOMER_STATUSES.has(status)) return
  try {
    const b = await orderBundle(orderId)
    if (!b?.u?.email) return
    const m = merchantFromCache(merchantId)
    sendEmail(b.u.email, T.orderStatusUpdate({ id: orderId, customerName: b.u.name ?? b.o.senderName, status, merchantName: m?.name ?? { ar: merchantId, en: merchantId } }))
  } catch (e) { console.error('[notify] status', e) }
}

export function onMerchantApproved(a: { email: string | null; storeNameAr: string; contactName: string }) {
  sendEmail(a.email, T.merchantApproved({ storeName: a.storeNameAr, contactName: a.contactName }))
}
