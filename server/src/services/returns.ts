/* Return requests: customer asks within the return window; the store (or an admin) approves → refund, or rejects. */
import { and, eq } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { E } from '../lib/errors'
import { settings } from './settings'
import { refundInTx, subOrderValue, PAID_STATES } from './payments'
import { notifyUsers, notifyStore } from './inbox'

export async function requestReturn(userId: string, orderId: string, b: { merchantId: string; reason: string; details?: string }) {
  if (!settings().features.returnsEnabled) throw E.forbidden()
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId))
  if (!o || o.userId !== userId) throw E.notFound('order')
  const [s] = await db.select().from(schema.subOrders).where(and(eq(schema.subOrders.orderId, orderId), eq(schema.subOrders.merchantId, b.merchantId)))
  if (!s) throw E.notFound('order')
  if (s.status !== 'delivered') throw E.conflict('not_delivered', 'يمكن طلب الإرجاع بعد التوصيل فقط', 'Returns can be requested after delivery only')
  const windowMs = settings().features.returnWindowDays * 86400e3
  if (s.deliveredAt && Date.now() - s.deliveredAt.getTime() > windowMs)
    throw E.conflict('return_window_closed', `انتهت مهلة الإرجاع (${settings().features.returnWindowDays} أيام)`, `The return window (${settings().features.returnWindowDays} days) has closed`)
  const [existing] = await db.select({ id: schema.returnRequests.id }).from(schema.returnRequests).where(eq(schema.returnRequests.subOrderId, s.id))
  if (existing) throw E.conflict('return_exists', 'يوجد طلب إرجاع لهذا الجزء', 'A return was already requested for this part')
  const [r] = await db.insert(schema.returnRequests).values({ orderId, subOrderId: s.id, merchantId: s.merchantId, userId, reason: b.reason, details: b.details ?? '', amount: subOrderValue(o, s) }).returning()
  await notifyStore(s.merchantId, { type: 'store.return_requested', title: { ar: `طلب إرجاع ${orderId}`, en: `Return requested ${orderId}` }, body: { ar: b.reason, en: b.reason }, link: '/dashboard/merchant' })
  return r
}

/** Approve (refund up to the part's value) or reject. `merchantId` restricts to that store's returns. */
export async function resolveReturn(id: string, actorUserId: string, d: { decision: 'approve' | 'reject'; note?: string; amount?: number }, merchantId?: string) {
  const out = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(schema.returnRequests).where(eq(schema.returnRequests.id, id)).for('update')
    if (!r || (merchantId && r.merchantId !== merchantId)) throw E.notFound('return')
    if (r.status !== 'requested') throw E.conflict('already_resolved', 'تمت معالجة هذا الطلب', 'This return was already resolved')
    const now = new Date()
    if (d.decision === 'reject') {
      if (!d.note) throw E.badRequest('reason_required', 'اذكر سبب الرفض', 'Give a reason for rejecting')
      await tx.update(schema.returnRequests).set({ status: 'rejected', resolutionNote: d.note, resolvedBy: actorUserId, resolvedAt: now }).where(eq(schema.returnRequests.id, id))
      return { r, status: 'rejected' as const }
    }
    const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, r.orderId)).for('update')
    if (!(PAID_STATES as readonly string[]).includes(o.paymentStatus)) throw E.conflict('not_refundable', 'الطلب غير قابل للاسترداد', `Order is ${o.paymentStatus}`)
    const amount = Math.min(d.amount ?? r.amount ?? 0, r.amount ?? 0)
    const refund = await refundInTx(tx, o, { amount, reason: `return:${r.merchantId}`, requestedBy: actorUserId, subOrderId: r.subOrderId })
    const status = refund.status === 'succeeded' ? 'refunded' as const : 'approved' as const
    await tx.update(schema.returnRequests).set({ status, amount, refundId: refund.id, resolutionNote: d.note ?? null, resolvedBy: actorUserId, resolvedAt: now }).where(eq(schema.returnRequests.id, id))
    return { r, status }
  })
  await notifyUsers([out.r.userId], {
    type: `return.${out.status}`,
    title: out.status === 'rejected' ? { ar: 'تعذّر قبول طلب الإرجاع', en: 'Your return was not accepted' } : { ar: 'تم قبول الإرجاع واسترداد المبلغ', en: 'Return accepted and refunded' },
    body: { ar: d.note ?? out.r.orderId, en: d.note ?? out.r.orderId }, link: `/order/${out.r.orderId}`,
  })
  return out.status
}
