import type { Context } from 'hono'
import { db, schema, type Tx } from '../db/client'
import { clientIp, type AppEnv } from './http'

/** Record a privileged action. Pass `tx` to make it part of the same transaction as the change. */
export async function audit(
  c: Context<AppEnv> | null,
  e: { action: string; entityType: string; entityId: string; before?: unknown; after?: unknown; merchantId?: string | null },
  tx: Tx | typeof db = db,
) {
  const u = c?.get('user')
  await tx.insert(schema.auditEvents).values({
    actorUserId: u?.sub ?? null,
    actorRole: u ? (u.role === 'admin' ? `admin:${c?.get('adminRole') ?? '?'}` : u.role === 'merchant' ? `staff:${c?.get('staffRole') ?? '?'}` : u.role) : 'system',
    merchantId: e.merchantId ?? c?.get('merchantId') ?? null,
    action: e.action, entityType: e.entityType, entityId: e.entityId,
    before: (e.before ?? null) as never, after: (e.after ?? null) as never,
    ip: c ? clientIp(c) : null, userAgent: c?.req.header('user-agent')?.slice(0, 200) ?? null,
  })
}
