/* Platform settings (general, features, AI) stored as JSON rows; cached in memory, refreshed on write. */
import { db, schema } from '../db/client'

export type Settings = {
  general: { platformName: { ar: string; en: string }; supportPhone: string; supportEmail: string; launchCity: string; defaultCommission: number }
  features: { reviewsEnabled: boolean; returnsEnabled: boolean; returnWindowDays: number; groupGiftingEnabled: boolean }
  ai: { giftFinderEnabled: boolean; celebrationBuilderEnabled: boolean; engine: string; engineLabel: { ar: string; en: string }; maxBudget: number }
}
export const DEFAULTS: Settings = {
  general: { platformName: { ar: 'لَمّة', en: 'LAMMA' }, supportPhone: '', supportEmail: '', launchCity: 'riyadh', defaultCommission: 0.15 },
  features: { reviewsEnabled: true, returnsEnabled: true, returnWindowDays: 3, groupGiftingEnabled: false },
  ai: { giftFinderEnabled: true, celebrationBuilderEnabled: true, engine: 'rules-v1', engineLabel: { ar: 'محرك اقتراحات قائم على قواعد (بدون ذكاء اصطناعي خارجي)', en: 'Rule-based suggestion engine (no external AI)' }, maxBudget: 20000 },
}
let cache: Settings = structuredClone(DEFAULTS)

export async function refreshSettings() {
  const rows = await db.select().from(schema.platformSettings)
  const next = structuredClone(DEFAULTS) as Record<string, Record<string, unknown>>
  for (const r of rows) if (r.key in next) next[r.key] = { ...next[r.key], ...(r.value as object) }
  cache = next as Settings
}
export const settings = () => cache

export async function saveSetting<K extends keyof Settings>(key: K, value: Partial<Settings[K]>, userId: string) {
  const merged = { ...cache[key], ...value }
  await db.insert(schema.platformSettings).values({ key, value: merged, updatedBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.platformSettings.key, set: { value: merged, updatedBy: userId, updatedAt: new Date() } })
  await refreshSettings()
  return cache[key]
}

/** Safe subset for clients. */
export const publicSettings = () => ({ general: cache.general, features: cache.features, ai: { giftFinderEnabled: cache.ai.giftFinderEnabled, celebrationBuilderEnabled: cache.ai.celebrationBuilderEnabled, engine: cache.ai.engine, engineLabel: cache.ai.engineLabel, simulated: true } })
