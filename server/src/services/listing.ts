/*
 * Product publishing workflow and reapproval rules.
 *
 *   draft ─submit→ submitted ─claim→ in_review ─approve→ approved ─publish→ published
 *                      │                 ├─request changes→ changes_requested ─submit→ …
 *                      └─withdraw→ draft └─reject→ rejected ─submit→ …
 *
 * Edits to a published product that touch "critical" fields (see settings.catalog.reapprove)
 * are held as a pending revision: customers keep seeing the approved version until the
 * platform approves the change. Other edits (stock, preparation time, availability) apply at once.
 */
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db, schema, type Tx } from '../db/client'
import { config } from '../config'
import { toHalalas, toSar } from '../lib/money'
import { E } from '../lib/errors'
import { zCategory, zOccasion, zRecipient, zAge, zInterest, zL } from '../lib/schemas'
import { settings, type CatalogRules } from './settings'
import { notifyStore, notifyUsers } from './inbox'
import { adminsWith } from '../routes/engage'

type Row = typeof schema.products.$inferSelect
export type ListingStatus = Row['listingStatus']
export type Actor = { userId: string; kind: 'merchant' | 'admin' | 'system' }

/* ------------------------------------------------------------------ input */

const zImageUrl = z.string().trim().url().max(500)
  .refine((u) => u.startsWith('https://') || u.startsWith(`${config.PUBLIC_API_URL}/`), 'Use an https image link or upload the photo')

export const zVariantGroups = z.array(z.object({
  key: z.string().regex(/^[a-z0-9_-]{1,24}$/),
  label: zL,
  options: z.array(z.object({ id: z.string().regex(/^[a-z0-9_-]{1,24}$/), label: zL, delta: z.number().min(0).max(100000) })).min(1).max(12),
})).max(4)

const zShortL = z.object({ ar: z.string().trim().max(200), en: z.string().trim().max(200) })
export const zSeo = z.object({ title: zShortL, description: z.object({ ar: z.string().trim().max(320), en: z.string().trim().max(320) }), keywords: z.array(z.string().trim().min(1).max(40)).max(15) })
export const zSku = z.string().trim().regex(/^[A-Za-z0-9._-]{1,40}$/, 'SKU: letters, digits, dot, dash or underscore (max 40)')
export const AI_FIELDS = ['desc', 'category', 'occasions', 'recipients', 'seo'] as const

export const zProductInput = z.object({
  name: zL,
  /** May be empty in a draft; required (both languages) before submitting for review. */
  desc: z.object({ ar: z.string().trim().max(2000), en: z.string().trim().max(2000) }),
  category: zCategory,
  extraCategories: z.array(zCategory).max(4).default([]),
  price: z.number().positive().max(100000),
  was: z.number().positive().max(100000).nullable().optional(),
  stock: z.number().int().min(0).max(100000),
  leadHours: z.number().int().min(1).max(24 * 14),
  occasions: z.array(zOccasion).min(1),
  recipients: z.array(zRecipient).min(1),
  ages: z.array(zAge).min(1).nullable().optional(),
  interests: z.array(zInterest).nullable().optional(),
  variants: zVariantGroups.default([]),
  personalize: zL.nullable().optional(),
  imageUrl: zImageUrl.nullable().optional(),
  gallery: z.array(zImageUrl).max(8).optional(),
  badge: z.enum(['new', 'best', 'sameday', 'limited']).nullable().optional(),
  active: z.boolean().default(true),
  sku: zSku.nullable().optional(),
  seo: zSeo.nullable().optional(),
})
export type ProductInput = z.infer<typeof zProductInput>
/** Extra keys accepted with a product write (not product data). */
export const zWriteMeta = z.object({ aiAccepted: z.array(z.enum(AI_FIELDS)).max(AI_FIELDS.length).optional(), submit: z.boolean().optional() })

export function productValues(b: Partial<ProductInput>, existingArt?: Row['art']) {
  const out: Partial<typeof schema.products.$inferInsert> = {}
  if (b.name) { out.nameAr = b.name.ar; out.nameEn = b.name.en }
  if (b.desc) { out.descAr = b.desc.ar; out.descEn = b.desc.en }
  if (b.category) out.category = b.category
  if (b.extraCategories) out.extraCategories = b.extraCategories
  if (b.price !== undefined) out.priceHalalas = toHalalas(b.price)
  if (b.was !== undefined) out.wasHalalas = b.was == null ? null : toHalalas(b.was)
  if (b.stock !== undefined) out.stock = b.stock
  if (b.leadHours !== undefined) out.leadHours = b.leadHours
  if (b.occasions) out.occasions = b.occasions
  if (b.recipients) out.recipients = b.recipients
  if (b.ages !== undefined) out.ages = b.ages ?? null
  if (b.interests !== undefined) out.interests = b.interests ?? null
  if (b.variants) out.variants = b.variants
  if (b.personalize !== undefined) out.personalize = b.personalize ?? null
  if (b.badge !== undefined) out.badge = b.badge ?? null
  if (b.active !== undefined) out.active = b.active
  if (b.sku !== undefined) out.sku = b.sku || null
  if (b.gallery) out.gallery = b.gallery
  if (b.seo !== undefined) out.seo = b.seo ?? null
  if (b.imageUrl !== undefined) {
    const art = { ...(existingArt ?? { k: 'giftbox' as const, c: 0 }) }
    if (b.imageUrl) { art.url = b.imageUrl; delete art.img } else delete art.url
    out.art = art
  }
  return out
}

/** The product in API input shape (used to diff edits and to show reviewers before/after). */
export function currentInput(r: Row): Record<string, unknown> {
  return {
    name: { ar: r.nameAr, en: r.nameEn }, desc: { ar: r.descAr, en: r.descEn }, category: r.category, extraCategories: r.extraCategories,
    price: toSar(r.priceHalalas), was: r.wasHalalas ? toSar(r.wasHalalas) : null, stock: r.stock, leadHours: r.leadHours,
    occasions: r.occasions, recipients: r.recipients, ages: r.ages, interests: r.interests, variants: r.variants,
    personalize: r.personalize, imageUrl: r.art.url ?? null, gallery: r.gallery, badge: r.badge, active: r.active, sku: r.sku, seo: r.seo,
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
/** Keys of `body` whose value differs from the product as it is now. */
export function changedKeys(body: Partial<ProductInput>, r: Row) {
  const cur = currentInput(r)
  return (Object.keys(body) as (keyof ProductInput)[]).filter((k) => body[k] !== undefined && !same(body[k], cur[k]))
}

type Rule = keyof CatalogRules['reapprove']
const FIELD_RULE: Partial<Record<keyof ProductInput, Rule>> = {
  price: 'price', was: 'price', imageUrl: 'images', gallery: 'images', name: 'name',
  desc: 'description', seo: 'description', personalize: 'description', badge: 'description',
  category: 'category', extraCategories: 'category', variants: 'variants',
  occasions: 'occasions', recipients: 'occasions', ages: 'occasions', interests: 'occasions',
}
/** Which of the changed keys need platform review before they go live. */
export function criticalKeys(keys: (keyof ProductInput)[], body: Partial<ProductInput>, r: Row, rules = settings().catalog) {
  return keys.filter((k) => {
    const rule = FIELD_RULE[k]
    if (!rule || !rules.reapprove[rule]) return false
    if (k === 'price' && body.price !== undefined) {
      const before = toSar(r.priceHalalas)
      return Math.abs(body.price - before) / before * 100 > rules.reapprove.priceThresholdPct
    }
    return true
  })
}

/* ------------------------------------------------------------------ events */

export async function logListing(tx: Tx | typeof db, r: Pick<Row, 'id' | 'merchantId'>, e: { action: string; from?: string | null; to?: string | null; note?: string | null; changes?: unknown; actor: Actor }) {
  await tx.insert(schema.listingEvents).values({
    productId: r.id, merchantId: r.merchantId, action: e.action, fromStatus: e.from ?? null, toStatus: e.to ?? null,
    note: e.note ?? null, changes: (e.changes ?? null) as never, actorUserId: e.actor.kind === 'system' ? null : e.actor.userId, actorKind: e.actor.kind,
  })
}

const label = (r: Row) => ({ ar: r.nameAr, en: r.nameEn })
export async function notifyReviewers(r: Row, kind: 'listing' | 'revision') {
  await notifyUsers(await adminsWith(['super', 'ops', 'catalog']), {
    type: 'admin.listing', link: '/dashboard/admin',
    title: kind === 'listing' ? { ar: `منتج بانتظار المراجعة: ${r.nameAr}`, en: `Product awaiting review: ${r.nameEn}` } : { ar: `تعديل بانتظار المراجعة: ${r.nameAr}`, en: `Product change awaiting review: ${r.nameEn}` },
  })
}
async function notifyMerchant(r: Row, type: string, title: { ar: string; en: string }, note?: string | null) {
  await notifyStore(r.merchantId, { type, title, body: note ? { ar: note, en: note } : undefined, link: '/dashboard/merchant' })
}

/* ------------------------------------------------------------------ transitions */

export function readyForReview(r: Row) {
  const missing: string[] = []
  if (!r.descAr.trim() || !r.descEn.trim()) missing.push('desc')
  if (settings().catalog.requireImage && !r.art.url && !r.art.img) missing.push('image')
  if (!r.occasions.length) missing.push('occasions')
  return missing
}

async function isTrusted(merchantId: string) {
  const [m] = await db.select({ t: schema.merchants.catalogTrusted }).from(schema.merchants).where(eq(schema.merchants.id, merchantId))
  return !!m?.t
}

/** Merchant submits a draft (or a product sent back for changes / rejected). */
export async function submitListing(r: Row, actor: Actor) {
  if (!['draft', 'changes_requested', 'rejected'].includes(r.listingStatus)) throw E.conflict('not_submittable', 'لا يمكن إرسال المنتج في حالته الحالية', `A ${r.listingStatus} product cannot be submitted`)
  const missing = readyForReview(r)
  if (missing.length) throw E.badRequest('incomplete_listing', `أكمل بيانات المنتج قبل الإرسال: ${missing.join('، ')}`, `Complete the product before submitting: ${missing.join(', ')}`)
  const rules = settings().catalog
  const skip = !rules.requireReview || (await isTrusted(r.merchantId))
  const now = new Date()
  const to: ListingStatus = skip ? (rules.autoPublishOnApprove ? 'published' : 'approved') : 'submitted'
  const row = await db.transaction(async (tx) => {
    const [row] = await tx.update(schema.products).set({
      listingStatus: to, reviewNote: null, submittedAt: now, updatedAt: now,
      ...(skip ? { reviewedAt: now } : {}), ...(to === 'published' ? { publishedAt: now } : {}),
    }).where(eq(schema.products.id, r.id)).returning()
    await logListing(tx, r, { action: skip ? 'auto_approve' : 'submit', from: r.listingStatus, to, actor })
    return row
  })
  if (!skip) await notifyReviewers(row, 'listing')
  return row
}

export async function withdrawListing(r: Row, actor: Actor) {
  if (r.listingStatus !== 'submitted') throw E.conflict('not_withdrawable', 'يمكن سحب المنتج قبل بدء المراجعة فقط', 'Only a product not yet under review can be withdrawn')
  return db.transaction(async (tx) => {
    const [row] = await tx.update(schema.products).set({ listingStatus: 'draft', updatedAt: new Date() }).where(eq(schema.products.id, r.id)).returning()
    await logListing(tx, r, { action: 'withdraw', from: r.listingStatus, to: 'draft', actor })
    return row
  })
}

export async function publishListing(r: Row, actor: Actor) {
  if (r.listingStatus !== 'approved') throw E.conflict('not_approved', 'يجب اعتماد المنتج قبل نشره', 'The product must be approved before publishing')
  return db.transaction(async (tx) => {
    const now = new Date()
    const [row] = await tx.update(schema.products).set({ listingStatus: 'published', publishedAt: now, updatedAt: now }).where(eq(schema.products.id, r.id)).returning()
    await logListing(tx, r, { action: 'publish', from: 'approved', to: 'published', actor })
    return row
  })
}

export type ReviewAction = 'claim' | 'approve' | 'reject' | 'request_changes'

/** Platform review of a new listing or of a pending revision of a published product. */
export async function reviewListing(r: Row, action: ReviewAction, note: string | null, actor: Actor) {
  if ((action === 'reject' || action === 'request_changes') && !note) throw E.badRequest('note_required', 'اكتب السبب ليعرفه التاجر', 'Write the reason so the merchant knows what to fix')
  const rev = r.pendingRevision
  const now = new Date()
  if (r.listingStatus === 'published' && rev) {
    if (!['submitted', 'in_review'].includes(rev.status)) throw E.conflict('not_in_review', 'لا يوجد تعديل بانتظار المراجعة', 'No change is waiting for review')
    const row = await db.transaction(async (tx) => {
      if (action === 'approve') {
        const [row] = await tx.update(schema.products).set({ ...productValues(rev.changes as Partial<ProductInput>, r.art), pendingRevision: null, reviewNote: null, reviewedAt: now, updatedAt: now }).where(eq(schema.products.id, r.id)).returning()
        await logListing(tx, r, { action: 'revision_approve', from: 'published', to: 'published', note, changes: rev.changes, actor })
        return row
      }
      const status = action === 'claim' ? 'in_review' : action === 'reject' ? 'rejected' : 'changes_requested'
      const [row] = await tx.update(schema.products).set({ pendingRevision: { ...rev, status, note }, reviewedAt: action === 'claim' ? r.reviewedAt : now, updatedAt: now }).where(eq(schema.products.id, r.id)).returning()
      await logListing(tx, r, { action: `revision_${action}`, from: rev.status, to: status, note, actor })
      return row
    })
    if (action === 'approve') await notifyMerchant(row, 'listing.revision_approved', { ar: `اعتُمد تعديل «${r.nameAr}» وأصبح ظاهراً للعملاء`, en: `Your change to “${r.nameEn}” is approved and live` })
    if (action === 'reject') await notifyMerchant(row, 'listing.revision_rejected', { ar: `رُفض تعديل «${r.nameAr}»`, en: `Your change to “${r.nameEn}” was rejected` }, note)
    if (action === 'request_changes') await notifyMerchant(row, 'listing.revision_changes', { ar: `مطلوب تعديل على «${r.nameAr}»`, en: `Changes requested for “${r.nameEn}”` }, note)
    return row
  }

  const allowed: Record<ReviewAction, ListingStatus[]> = { claim: ['submitted'], approve: ['submitted', 'in_review'], reject: ['submitted', 'in_review'], request_changes: ['submitted', 'in_review'] }
  if (!allowed[action].includes(r.listingStatus)) throw E.conflict('bad_transition', 'لا يمكن تنفيذ هذا الإجراء على المنتج في حالته الحالية', `Cannot ${action} a ${r.listingStatus} product`)
  const autoPublish = settings().catalog.autoPublishOnApprove
  const to: ListingStatus = action === 'claim' ? 'in_review' : action === 'approve' ? (autoPublish ? 'published' : 'approved') : action === 'reject' ? 'rejected' : 'changes_requested'
  const row = await db.transaction(async (tx) => {
    const [row] = await tx.update(schema.products).set({
      listingStatus: to, reviewNote: action === 'claim' ? r.reviewNote : note, updatedAt: now,
      ...(action !== 'claim' ? { reviewedAt: now } : {}), ...(to === 'published' ? { publishedAt: now } : {}),
    }).where(eq(schema.products.id, r.id)).returning()
    await logListing(tx, r, { action, from: r.listingStatus, to, note, actor })
    return row
  })
  if (action === 'approve') await notifyMerchant(row, 'listing.approved', to === 'published' ? { ar: `نُشر منتجك «${r.nameAr}» في المتجر`, en: `“${r.nameEn}” is approved and published` } : { ar: `اعتُمد «${r.nameAr}» — يمكنك نشره الآن`, en: `“${r.nameEn}” is approved — you can publish it now` })
  if (action === 'reject') await notifyMerchant(row, 'listing.rejected', { ar: `رُفض المنتج «${r.nameAr}»`, en: `“${r.nameEn}” was rejected` }, note)
  if (action === 'request_changes') await notifyMerchant(row, 'listing.changes_requested', { ar: `مطلوب تعديلات على «${r.nameAr}»`, en: `Changes requested for “${r.nameEn}”` }, note)
  return row
}

/**
 * Apply a merchant edit. Returns the updated row and, when critical fields of a live product
 * changed, the fields held for review.
 */
export async function merchantEdit(tx: Tx, cur: Row, body: Partial<ProductInput>, actor: Actor, opts: { trusted: boolean }) {
  const keys = changedKeys(body, cur)
  const rules = settings().catalog
  const reviewApplies = rules.requireReview && !opts.trusted && actor.kind === 'merchant'
  let held: string[] = []
  if (reviewApplies && (cur.listingStatus === 'published' || cur.listingStatus === 'approved')) held = criticalKeys(keys, body, cur, rules)
  const now = new Date()
  const immediate: Partial<ProductInput> = {}
  for (const k of keys) if (!held.includes(k) || cur.listingStatus === 'approved') (immediate as Record<string, unknown>)[k] = body[k]

  const set: Partial<typeof schema.products.$inferInsert> = { ...productValues(immediate, cur.art), updatedAt: now }
  if (held.length && cur.listingStatus === 'published') {
    const prev = cur.pendingRevision
    const changes = { ...(prev?.changes ?? {}) } as Record<string, unknown>
    for (const k of held) changes[k] = body[k as keyof ProductInput]
    set.pendingRevision = { changes, fields: Object.keys(changes), status: 'submitted', note: null, submittedAt: now.toISOString(), byUserId: actor.userId }
  } else if (held.length && cur.listingStatus === 'approved') {
    // Approved but not yet live: the change is applied and the product goes back for review.
    set.listingStatus = 'submitted'
    set.submittedAt = now
  }
  const [row] = await tx.update(schema.products).set(set).where(eq(schema.products.id, cur.id)).returning()
  if (held.length) await logListing(tx, cur, { action: cur.listingStatus === 'published' ? 'revision_submit' : 'resubmit_after_edit', from: cur.listingStatus, to: row.listingStatus, changes: Object.fromEntries(held.map((k) => [k, body[k as keyof ProductInput]])), actor })
  else if (actor.kind === 'admin' && keys.length) await logListing(tx, cur, { action: 'admin_edit', from: cur.listingStatus, to: row.listingStatus, changes: { fields: keys }, actor })
  return { row, keys, held }
}

export async function discardRevision(r: Row, actor: Actor) {
  if (!r.pendingRevision) throw E.notFound('revision')
  return db.transaction(async (tx) => {
    const [row] = await tx.update(schema.products).set({ pendingRevision: null, updatedAt: new Date() }).where(eq(schema.products.id, r.id)).returning()
    await logListing(tx, r, { action: 'revision_discard', from: r.pendingRevision!.status, to: null, actor })
    return row
  })
}

/** Workflow fields for dashboards. */
export function listingView(r: Row) {
  const cur = currentInput(r)
  const rev = r.pendingRevision
  return {
    status: r.listingStatus, note: r.reviewNote, sku: r.sku, gallery: r.gallery, seo: r.seo, aiAssisted: r.aiAssisted,
    submittedAt: r.submittedAt?.getTime() ?? null, reviewedAt: r.reviewedAt?.getTime() ?? null, publishedAt: r.publishedAt?.getTime() ?? null,
    blocked: !!r.blockedAt, blockReason: r.blockReason,
    revision: rev ? { status: rev.status, note: rev.note, submittedAt: Date.parse(rev.submittedAt), fields: rev.fields, diff: rev.fields.map((f) => ({ field: f, before: cur[f] ?? null, after: rev.changes[f] ?? null })) } : null,
  }
}
