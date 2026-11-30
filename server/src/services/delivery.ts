/*
 * Delivery zones: which districts a city's zones cover, the delivery fee per store, and any extra
 * preparation lead time. Unknown districts fall back to the city default fee (never blocks checkout).
 */
import { asc, eq } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { DELIVERY_PER_MERCHANT } from '../../../src/lib/model'

type Zone = typeof schema.deliveryZones.$inferSelect
let zones: Zone[] = []
export async function refreshZones() { zones = await db.select().from(schema.deliveryZones).orderBy(asc(schema.deliveryZones.sort)) }
export const allZones = () => zones

/** Normalise an Arabic district name: drop "حي", diacritics and letter variants. */
export function normDistrict(s: string) {
  return s.trim().toLowerCase()
    .replace(/[ً-ْـ]/g, '').replace(/^(حي|حى)\s+/, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ')
}

export function zoneFor(city: string | undefined, district: string | undefined): Zone | null {
  if (!city || !district) return null
  const d = normDistrict(district)
  return zones.find((z) => z.active && z.city === city && z.districts.some((x) => normDistrict(x) === d)) ?? null
}

/** Delivery fee per store (halalas) and extra lead time for an address. */
export function deliveryTerms(city?: string, district?: string) {
  const z = zoneFor(city, district)
  return { fee: z?.fee ?? DELIVERY_PER_MERCHANT * 100, minLeadHours: z?.minLeadHours ?? 0, zone: z ? { code: z.code, name: { ar: z.nameAr, en: z.nameEn } } : null }
}

export async function upsertZone(code: string, v: Omit<Zone, 'code'>) {
  const [z] = await db.insert(schema.deliveryZones).values({ code, ...v }).onConflictDoUpdate({ target: schema.deliveryZones.code, set: v }).returning()
  await refreshZones()
  return z
}
export async function getZone(code: string) { return (await db.select().from(schema.deliveryZones).where(eq(schema.deliveryZones.code, code)))[0] }
