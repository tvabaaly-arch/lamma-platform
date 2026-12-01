/*
 * Payments & refunds. The order is only marked paid after the provider confirms (demo: instantly;
 * sandbox / real gateways: signed webhook). Every step is idempotent: replayed webhooks, double
 * clicks and retries never double-charge, double-refund or double-confirm.
 */
import { and, desc, eq, inArray, sql as dsql } from 'drizzle-orm'
import { db, schema, type Tx } from '../db/client'
import { config } from '../config'
import { E } from '../lib/errors'
import { randomToken } from '../lib/crypto'
import { toSar } from '../lib/money'
import { publish } from '../lib/events'
import { payments as activeProvider, providers, type PaymentAction, type WebhookEvent } from '../providers/payments'
import { onOrderPaid } from './notify'

type OrderRow = typeof schema.orders.$inferSelect
type PaymentRow = typeof schema.payments.$inferSelect

export const PAID_STATES = ['paid', 'partially_refunded'] as const

/** Only allow returning customers to our own web origins (no open redirects). */
export function safeReturnUrl(url: string | undefined) {
  if (!url) return null
  try {
    const u = new URL(url)
    const allowed = config.CORS_ORIGINS.split(',').map((s) => s.trim())
    return allowed.includes(u.origin) ? u.toString() : null
  } catch { return null }
}

/** Create a payment attempt for a pending order and ask the provider how the customer pays. */
export async function startPayment(order: Pick<OrderRow, 'id' | 'total' | 'paymentMethod' | 'paymentStatus'>, returnUrl?: string | null): Promise<{ payment: PaymentRow; action: PaymentAction }> {
  if (order.paymentStatus !== 'pending') throw E.conflict('payment_closed', 'لا يمكن دفع هذا الطلب', `This order can't be paid (${order.paymentStatus})`)
  const [payment] = await db.insert(schema.payments).values({
    orderId: order.id, provider: activeProvider.name, method: order.paymentMethod, amount: order.total,
    checkoutToken: randomToken(18), returnUrl: returnUrl ?? null,
  }).returning()
  const action = await activeProvider.start({ paymentId: payment.id, orderId: order.id, amount: order.total, checkoutToken: payment.checkoutToken })
  return { payment, action }
}

export const actionBody = (action: PaymentAction, paymentId: string) => ({ provider: activeProvider.name, demo: activeProvider.name === 'demo', test: activeProvider.isTest, paymentId, ...action })

/**
 * Provider confirmed the money. Marks the attempt and the order paid (once). If the order was cancelled
 * or expired meanwhile (customer paid too late), the payment is refunded automatically.
 */
export async function confirmPayment(paymentId: string, providerRef: string, actorUserId: string | null) {
  const out = await db.transaction(async (tx) => {
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, paymentId)).for('update')
    if (!p) throw E.notFound('payment')
    if (p.status === 'paid') return { already: true as const, orderId: p.orderId }
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, p.orderId)).for('update')
    const now = new Date()
    await tx.update(schema.payments).set({ status: 'paid', providerRef, paidAt: now, updatedAt: now }).where(eq(schema.payments.id, p.id))
    if (o.paymentStatus !== 'pending') {
      // Late or duplicate payment for an order that is no longer payable → give the money back.
      const refund = await refundInTx(tx, o, { amount: p.amount, reason: `late_payment:${o.paymentStatus}`, requestedBy: null, payment: { ...p, providerRef }, standalone: true })
      return { already: false as const, orderId: o.id, lateRefund: refund.id }
    }
    await tx.update(schema.orders).set({ paymentStatus: 'paid', paymentRef: providerRef, paidAt: now, paymentProvider: p.provider }).where(eq(schema.orders.id, o.id))
    const subs = await tx.select().from(schema.subOrders).where(eq(schema.subOrders.orderId, o.id))
    await tx.insert(schema.orderEvents).values([
      { orderId: o.id, status: 'paid', actorUserId, note: `${p.provider}:${providerRef}`, at: now },
      ...subs.map((s) => ({ orderId: o.id, merchantId: s.merchantId, status: 'placed', at: now })),
    ])
    return { already: false as const, orderId: o.id, merchantIds: subs.map((s) => s.merchantId), at: now }
  })
  if (!out.already && 'merchantIds' in out && out.merchantIds) {
    await publish({ type: 'order.paid', orderId: out.orderId, merchantIds: out.merchantIds, at: out.at!.toISOString() })
    void onOrderPaid(out.orderId)
  }
  return out
}

export async function failPayment(paymentId: string, reason: string) {
  await db.update(schema.payments).set({ status: 'failed', failureReason: reason.slice(0, 200), updatedAt: new Date() })
    .where(and(eq(schema.payments.id, paymentId), eq(schema.payments.status, 'requires_action')))
}

/** Verify, de-duplicate and apply a provider webhook. Returns a short result for the HTTP response. */
export async function processWebhook(providerName: string, rawBody: string, header: (n: string) => string | undefined) {
  const provider = providers[providerName]
  if (!provider) throw E.notFound('provider')
  const event = provider.parseWebhook(rawBody, header)
  if (!event) throw E.badRequest('invalid_signature', 'توقيع غير صالح', 'Invalid or expired webhook signature')
  const inserted = await db.insert(schema.paymentEvents).values({ provider: providerName, eventId: event.id, type: event.type, paymentId: event.paymentId, payload: event })
    .onConflictDoNothing().returning({ id: schema.paymentEvents.id })
  if (!inserted.length) return { duplicate: true }
  const result = await applyEvent(event)
  await db.update(schema.paymentEvents).set({ result }).where(eq(schema.paymentEvents.id, inserted[0].id))
  return { duplicate: false, result }
}

async function applyEvent(e: WebhookEvent) {
  const [p] = await db.select().from(schema.payments).where(eq(schema.payments.id, e.paymentId))
  if (!p) return 'unknown_payment'
  if (e.type === 'payment.succeeded') {
    if (e.amount !== p.amount) { await failPayment(p.id, `amount_mismatch:${e.amount}`); return 'amount_mismatch' }
    const r = await confirmPayment(p.id, e.providerRef ?? e.id, null)
    return r.already ? 'already_paid' : 'lateRefund' in r ? 'late_payment_refunded' : 'paid'
  }
  if (e.type === 'payment.failed') { await failPayment(p.id, e.reason ?? 'declined'); return 'failed' }
  return 'ignored'
}

/* ---------------------------------------------------------------- refunds */

/** What a store's part is worth to the customer: its items + delivery, minus its share of the order discount. */
export function subOrderValue(o: Pick<OrderRow, 'subtotal' | 'discount'>, s: { subtotal: number; deliveryFee: number; discount?: number; discountFundedBy?: string | null }) {
  const discountShare = s.discountFundedBy ? (s.discount ?? 0) : o.subtotal ? Math.round((o.discount * s.subtotal) / o.subtotal) : 0
  return s.subtotal + s.deliveryFee - discountShare
}

/**
 * Refund inside the caller's transaction. Amount is capped at what is still refundable.
 * (Calls the provider inside the transaction — fine for sandbox; move to an outbox job for real gateways.)
 */
export async function refundInTx(tx: Tx, o: OrderRow, r: { amount: number; reason: string; requestedBy: string | null; subOrderId?: number | null; payment?: PaymentRow; standalone?: boolean }) {
  const payment = r.payment ?? (await tx.select().from(schema.payments).where(and(eq(schema.payments.orderId, o.id), eq(schema.payments.status, 'paid'))).orderBy(desc(schema.payments.paidAt)).limit(1))[0]
  const refundable = r.standalone ? r.amount : o.total - o.refundedAmount
  const amount = Math.min(r.amount, refundable)
  if (amount <= 0) throw E.conflict('nothing_to_refund', 'لا يوجد مبلغ متبقٍ للاسترداد', 'Nothing left to refund')
  const [row] = await tx.insert(schema.refunds).values({ orderId: o.id, paymentId: payment?.id ?? null, subOrderId: r.subOrderId ?? null, amount, reason: r.reason, requestedBy: r.requestedBy }).returning()
  const provider = providers[payment?.provider ?? o.paymentProvider] ?? activeProvider
  const res = await provider.refund({ providerRef: payment?.providerRef ?? o.paymentRef, amount })
  const now = new Date()
  if (!res.ok) {
    await tx.update(schema.refunds).set({ status: 'failed', processedAt: now }).where(eq(schema.refunds.id, row.id))
    return { ...row, status: 'failed' as const }
  }
  await tx.update(schema.refunds).set({ status: 'succeeded', providerRef: res.ref, processedAt: now }).where(eq(schema.refunds.id, row.id))
  if (!r.standalone) {
    const refunded = o.refundedAmount + amount
    const status = refunded >= o.total ? 'refunded' : 'partially_refunded'
    await tx.update(schema.orders).set({ refundedAmount: refunded, paymentStatus: status }).where(eq(schema.orders.id, o.id))
    o.refundedAmount = refunded; o.paymentStatus = status
  }
  await tx.insert(schema.orderEvents).values({ orderId: o.id, status: 'refund', note: `SAR ${toSar(amount)} · ${r.reason}`, actorUserId: r.requestedBy, at: now })
  return { ...row, status: 'succeeded' as const, providerRef: res.ref }
}

/** Admin / support refund: full remainder, one store's part, or a custom amount. */
export async function refundOrder(orderId: string, r: { amount?: number; subOrderId?: number; reason: string; requestedBy: string }) {
  return db.transaction(async (tx) => {
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for('update')
    if (!o) throw E.notFound('order')
    if (o.paymentStatus === 'refunded') throw E.conflict('nothing_to_refund', 'لا يوجد مبلغ متبقٍ للاسترداد', 'Nothing left to refund')
    if (!(PAID_STATES as readonly string[]).includes(o.paymentStatus)) throw E.conflict('not_refundable', 'الطلب غير مدفوع', `Order is ${o.paymentStatus}`)
    let amount = r.amount
    if (r.subOrderId) {
      const [s] = await tx.select().from(schema.subOrders).where(and(eq(schema.subOrders.id, r.subOrderId), eq(schema.subOrders.orderId, orderId)))
      if (!s) throw E.notFound('sub-order')
      amount ??= subOrderValue(o, s)
    }
    return refundInTx(tx, o, { amount: amount ?? o.total - o.refundedAmount, reason: r.reason, requestedBy: r.requestedBy, subOrderId: r.subOrderId ?? null })
  })
}

export async function refundsFor(orderIds: string[]) {
  if (!orderIds.length) return []
  return db.select().from(schema.refunds).where(inArray(schema.refunds.orderId, orderIds)).orderBy(schema.refunds.createdAt)
}

export async function paymentsFor(orderId: string) {
  return db.select().from(schema.payments).where(eq(schema.payments.orderId, orderId)).orderBy(dsql`${schema.payments.createdAt} desc`)
}
