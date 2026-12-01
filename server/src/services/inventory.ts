import { desc, eq } from 'drizzle-orm'
import { db, schema, type Tx } from '../db/client'

export type MovementReason = 'opening_balance' | 'order_reserve' | 'order_release' | 'store_adjust' | 'import'

/** Append one stock movement. Call inside the same transaction that changed the stock. */
export async function recordMovement(tx: Tx | typeof db, m: { productId: string; delta: number; reason: MovementReason; stockAfter: number | null; orderId?: string | null; actorUserId?: string | null }) {
  if (!m.delta) return
  await tx.insert(schema.inventoryMovements).values({ productId: m.productId, delta: m.delta, reason: m.reason, stockAfter: m.stockAfter, orderId: m.orderId ?? null, actorUserId: m.actorUserId ?? null })
}

export async function movementsFor(productId: string, limit = 100) {
  return db.select().from(schema.inventoryMovements).where(eq(schema.inventoryMovements.productId, productId)).orderBy(desc(schema.inventoryMovements.id)).limit(limit)
}
