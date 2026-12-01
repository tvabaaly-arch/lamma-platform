/* In-app notifications. Every important event lands in the bell of the people concerned. */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/client'

type L = { ar: string; en: string }
export async function notifyUsers(userIds: (string | null | undefined)[], n: { type: string; title: L; body?: L; link?: string }) {
  const ids = [...new Set(userIds.filter(Boolean))] as string[]
  if (!ids.length) return
  await db.insert(schema.notifications).values(ids.map((userId) => ({ userId, type: n.type, title: n.title, body: n.body ?? null, link: n.link ?? null })))
}

export async function staffOf(merchantId: string) {
  return (await db.select({ id: schema.merchantStaff.userId }).from(schema.merchantStaff).where(eq(schema.merchantStaff.merchantId, merchantId))).map((r) => r.id)
}

export async function notifyStore(merchantId: string, n: Parameters<typeof notifyUsers>[1]) {
  await notifyUsers(await staffOf(merchantId), n)
}
