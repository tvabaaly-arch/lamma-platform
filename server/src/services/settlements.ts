/*
 * Merchant settlements. A statement gathers a store's delivered, paid order parts that are not yet settled
 * (up to a date), so the same part is never paid out twice. net = items + delivery − commission − refunds
 * − store-funded discounts. Lifecycle: draft → approved (finance) → paid (bank reference).
 */
import { and, eq, isNull, inArray, lte, sql } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { E } from '../lib/errors'
import { toSar } from '../lib/money'
import { notifyStore } from './inbox'

const endOfDay = (d: string) => new Date(`${d}T23:59:59.999+03:00`)

async function eligible(merchantId: string, until: string, tx: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db) {
  const subs = await tx.select({ s: schema.subOrders }).from(schema.subOrders)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.subOrders.orderId))
    .where(and(eq(schema.subOrders.merchantId, merchantId), eq(schema.subOrders.status, 'delivered'), isNull(schema.subOrders.settlementId),
      inArray(schema.orders.paymentStatus, ['paid', 'partially_refunded']), lte(schema.subOrders.deliveredAt, endOfDay(until))))
  const ids = subs.map((r) => r.s.id)
  const refundRows = ids.length ? await tx.select({ amount: schema.refunds.amount }).from(schema.refunds).where(and(inArray(schema.refunds.subOrderId, ids), eq(schema.refunds.status, 'succeeded'))) : []
  const gross = subs.reduce((a, r) => a + r.s.subtotal, 0)
  const deliveryFees = subs.reduce((a, r) => a + r.s.deliveryFee, 0)
  const commission = subs.reduce((a, r) => a + r.s.commission, 0)
  const merchantDiscounts = subs.reduce((a, r) => a + (r.s.discountFundedBy === 'merchant' ? r.s.discount : 0), 0)
  const refunds = refundRows.reduce((a, r) => a + r.amount, 0)
  return { ids, orderCount: new Set(subs.map((r) => r.s.orderId)).size, gross, deliveryFees, commission, refunds: refunds + merchantDiscounts, net: gross + deliveryFees - commission - refunds - merchantDiscounts }
}

export const sarify = <T extends Record<string, unknown>>(x: T, keys: (keyof T)[]) => ({ ...x, ...Object.fromEntries(keys.map((k) => [k, toSar(x[k] as number)])) })
const MONEY = ['gross', 'deliveryFees', 'commission', 'refunds', 'net'] as const

export async function preview(merchantId: string, until: string) {
  const e = await eligible(merchantId, until)
  return sarify({ merchantId, until, orderCount: e.orderCount, parts: e.ids.length, gross: e.gross, deliveryFees: e.deliveryFees, commission: e.commission, refunds: e.refunds, net: e.net }, [...MONEY])
}

export async function createSettlement(merchantId: string, until: string, userId: string) {
  return db.transaction(async (tx) => {
    // Serialise per store so two finance users can't settle the same parts.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'settle:' + merchantId}))`)
    const e = await eligible(merchantId, until, tx)
    if (!e.ids.length) throw E.conflict('nothing_to_settle', 'لا توجد طلبات مكتملة غير مسوّاة', 'No delivered, unsettled orders in this period')
    const [first] = await tx.select({ d: sql<string>`to_char(min(${schema.subOrders.deliveredAt}) at time zone 'Asia/Riyadh', 'YYYY-MM-DD')` }).from(schema.subOrders).where(inArray(schema.subOrders.id, e.ids))
    const [s] = await tx.insert(schema.settlements).values({ merchantId, periodStart: first.d, periodEnd: until, orderCount: e.orderCount, gross: e.gross, deliveryFees: e.deliveryFees, commission: e.commission, refunds: e.refunds, net: e.net, createdBy: userId }).returning()
    await tx.update(schema.subOrders).set({ settlementId: s.id }).where(inArray(schema.subOrders.id, e.ids))
    return s
  })
}

export async function advanceSettlement(id: string, to: 'approved' | 'paid', reference?: string) {
  const [s] = await db.select().from(schema.settlements).where(eq(schema.settlements.id, id))
  if (!s) throw E.notFound('settlement')
  if (to === 'approved' && s.status !== 'draft') throw E.conflict('invalid_transition', 'الحالة لا تسمح', `Settlement is ${s.status}`)
  if (to === 'paid' && s.status !== 'approved') throw E.conflict('invalid_transition', 'يجب اعتماد التسوية أولاً', 'Approve the settlement before marking it paid')
  if (to === 'paid' && !reference) throw E.badRequest('reference_required', 'أدخل مرجع التحويل', 'Enter the bank transfer reference')
  const [u] = await db.update(schema.settlements).set({ status: to, ...(to === 'paid' ? { paidAt: new Date(), reference } : {}) }).where(eq(schema.settlements.id, id)).returning()
  if (to === 'paid') await notifyStore(u.merchantId, { type: 'store.settlement_paid', title: { ar: `تم تحويل مستحقاتك ${toSar(u.net)} ر.س`, en: `Payout sent: SAR ${toSar(u.net)}` }, body: { ar: `مرجع ${reference}`, en: `Ref ${reference}` }, link: '/dashboard/merchant' })
  return u
}

export const settlementView = (s: typeof schema.settlements.$inferSelect) => ({ ...sarify(s, [...MONEY]), createdAt: s.createdAt.getTime(), paidAt: s.paidAt?.getTime() ?? null })
