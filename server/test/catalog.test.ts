/* Merchant catalogue & onboarding: verification, Excel/CSV import, review workflow, reapproval, admin tools. */
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { eq } from 'drizzle-orm'
import { db, schema, sql } from '../src/db/client'
import { resetDatabase } from '../src/db/reset'
import { DEMO } from '../src/db/seed'
import { STATIC_MERCHANTS } from '../src/db/static-data'
import { refreshCatalog } from '../src/services/catalog'
import { config } from '../src/config'
import { app, get, post, put, patch, del, login } from './helpers'

const phoneOf = (id: string) => DEMO.merchantPhone(STATIC_MERCHANTS.findIndex((m) => m.id === id))
type S = Awaited<ReturnType<typeof login>>
let admin: S, customer: S, najd: S, owner: S
let storeId = '', applicationId = ''
const IMG = `${config.PUBLIC_API_URL}/uploads/products/2026-12/test-photo.jpg`

async function upload(path: string, token: string, fields: Record<string, string | Blob>, fileName?: string) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) v instanceof Blob ? fd.append(k, v, k === 'file' ? fileName ?? 'file.bin' : undefined) : fd.append(k, v)
  const res = await app.request(`/api/v1${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: fd })
  return { status: res.status, body: await res.json() as any }
}
const t = (s: S) => ({ token: s.accessToken })

beforeAll(async () => {
  await resetDatabase({ withOrders: false, log: false })
  await refreshCatalog()
  admin = await login(DEMO.admin.phone); customer = await login(DEMO.customers[3].phone); najd = await login(phoneOf('najd'))
})
afterAll(async () => { await sql.end() })

describe('merchant onboarding with verification', () => {
  it('applicant uploads documents; admin asks for more info; applicant resubmits; approval needs the checklist', async () => {
    const applicant = await login('0553330001', 'ليان')
    const pdf = new Blob([new TextEncoder().encode('%PDF-1.4\n% test certificate\n')], { type: 'application/pdf' })
    const doc = await upload('/merchant-applications/documents', applicant.accessToken, { file: pdf }, 'cr.pdf')
    expect(doc.status).toBe(201)
    expect((await upload('/merchant-applications/documents', applicant.accessToken, { file: new Blob(['hello']) }, 'x.txt')).status).toBe(400)
    const a = await post('/merchant-applications', {
      storeNameAr: 'هدايا ليان', storeNameEn: 'Layan Gifts', categories: ['gifts'], cities: ['riyadh'], contactName: 'ليان', phone: '0553330001',
      crNumber: '1010999888', iban: 'SA03 8000 0000 6080 1016 7519', documents: [{ kind: 'cr', url: doc.body.key, name: 'cr.pdf' }],
    }, t(applicant))
    expect(a.status).toBe(201)
    expect(a.body.application.iban).toBe('SA03 •••• 7519') // masked
    applicationId = a.body.application.id
    // The document is private: the applicant and reviewers can open it, nobody else.
    const docPath = `/merchant-applications/documents/${doc.body.key}`
    expect((await app.request(`/api/v1${docPath}`, { headers: { authorization: `Bearer ${applicant.accessToken}` } })).status).toBe(200)
    expect((await app.request(`/api/v1${docPath}`, { headers: { authorization: `Bearer ${admin.accessToken}` } })).status).toBe(200)
    expect((await app.request(`/api/v1${docPath}`, { headers: { authorization: `Bearer ${customer.accessToken}` } })).status).toBe(404)

    expect((await post(`/admin/applications/${applicationId}/request-info`, { note: 'أرفق خطاب الآيبان من البنك' }, t(admin))).status).toBe(200)
    expect((await get('/merchant-applications/mine', t(applicant))).body.items[0]).toMatchObject({ status: 'needs_info', reviewNote: 'أرفق خطاب الآيبان من البنك' })
    const doc2 = await upload('/merchant-applications/documents', applicant.accessToken, { file: pdf }, 'iban.pdf')
    const re = await patch(`/merchant-applications/${applicationId}`, { documents: [{ kind: 'cr', url: doc.body.key, name: 'cr.pdf' }, { kind: 'iban', url: doc2.body.key, name: 'iban.pdf' }] }, t(applicant))
    expect(re.body.application.status).toBe('pending')

    expect((await post(`/admin/applications/${applicationId}/approve`, {}, t(admin))).body.error.code).toBe('verification_incomplete')
    const v = await patch(`/admin/applications/${applicationId}/verification`, { cr: true, iban: true, contact: true, documents: true }, t(admin))
    expect(v.body.verification).toEqual({ cr: true, iban: true, contact: true, documents: true })
    const ok = await post(`/admin/applications/${applicationId}/approve`, { commission: 0.12 }, t(admin))
    expect(ok.status).toBe(200)
    expect(ok.body.merchant).toMatchObject({ verified: true, iban: 'SA03 •••• 7519', catalogTrusted: false })
    storeId = ok.body.merchant.id
    owner = { ...applicant, ...(await post('/auth/refresh', { refreshToken: applicant.refreshToken })).body }
    const ob = (await get('/merchant/onboarding', t(owner))).body
    expect(ob.steps.find((s: any) => s.id === 'verified').done).toBe(true)
    expect(ob.steps.find((s: any) => s.id === 'published').done).toBe(false)
    const log = (await get('/admin/audit?limit=100', t(admin))).body.items.map((e: any) => e.action)
    for (const a of ['application.request_info', 'application.verify', 'application.approve']) expect(log).toContain(a)
  })
})

let imported: string[] = []
describe('bulk import (Excel / CSV)', () => {
  it('serves Excel and CSV templates', async () => {
    const x = await app.request('/api/v1/merchant/imports/template?format=xlsx', { headers: { authorization: `Bearer ${owner.accessToken}` } })
    expect(x.status).toBe(200)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await x.arrayBuffer())
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Products', 'Values', 'Help'])
    expect(wb.getWorksheet('Products')!.getRow(1).getCell(2).value).toBe('name_ar')
    const csv = await (await app.request('/api/v1/merchant/imports/template?format=csv', { headers: { authorization: `Bearer ${owner.accessToken}` } })).text()
    expect(csv.split('\r\n')[0]).toContain('sku,name_ar,name_en')
  })

  it('previews an Excel file: validation, image mapping, duplicates; commits once as drafts', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Products')
    ws.addRow(['sku', 'الاسم بالعربي', 'name_en', 'desc_ar', 'desc_en', 'الفئة', 'price', 'stock', 'lead_hours', 'occasions', 'recipients', 'image'])
    ws.addRow(['LY-1', 'صندوق ورد', 'Rose box', 'ورد جوري طبيعي', 'Natural roses', 'ورود', '٢٤٠', '8', '4', 'عيد ميلاد، ذكرى سنوية', 'wife', 'rose.jpg'])
    ws.addRow(['LY-2', 'شمعة معطرة', 'Scented candle', '', '', 'lifestyle', '75.5', '20', '24', 'newhome', '', ''])
    ws.addRow(['LY-1', 'مكرر', 'Duplicate', '', '', 'gifts', '50', '1', '24', '', '', ''])           // duplicate SKU in file
    ws.addRow(['LY-4', 'منتج خاطئ', 'Bad', '', '', 'cars', '-3', '1', '24', 'birthday', '', 'missing.png']) // invalid
    ws.addRow([])
    const file = new Blob([await wb.xlsx.writeBuffer()])
    const r = await upload('/merchant/imports/preview', owner.accessToken, { file, images: JSON.stringify({ 'rose.jpg': IMG }) }, 'catalogue.xlsx')
    expect(r.status).toBe(201)
    expect(r.body.import.summary).toMatchObject({ total: 4, new: 2, error: 2 })
    const [a, b, dup, bad] = r.body.rows
    expect(a).toMatchObject({ status: 'new', sku: 'LY-1', input: { category: 'flowers', price: 240, imageUrl: IMG, occasions: ['birthday', 'anniversary'] } })
    expect(b.warnings.join(' ')).toMatch(/image: no photo/)
    expect(dup.errors.join(' ')).toMatch(/duplicate of row 2/)
    expect(bad.errors.join(' ')).toMatch(/category: unknown "cars"/)
    expect(bad.errors.join(' ')).toMatch(/missing\.png/)
    expect(bad.errors.join(' ')).toMatch(/price/)

    // Another store cannot see or commit this preview.
    expect((await get(`/merchant/imports/${r.body.import.id}`, t(najd))).status).toBe(404)
    expect((await post(`/merchant/imports/${r.body.import.id}/commit`, {}, t(najd))).status).toBe(409)

    const c = await post(`/merchant/imports/${r.body.import.id}/commit`, { submit: true }, t(owner))
    expect(c.body).toMatchObject({ created: 2, skipped: 2, submitted: 1 }) // the candle has no photo/description → stays a draft
    imported = c.body.productIds
    expect((await post(`/merchant/imports/${r.body.import.id}/commit`, {}, t(owner))).status).toBe(409) // only once
    const mine = (await get('/merchant/products', t(owner))).body.items
    expect(mine.find((p: any) => p.sku === 'LY-1').listing.status).toBe('submitted')
    expect(mine.find((p: any) => p.sku === 'LY-2').listing.status).toBe('draft')
    expect((await get(`/products/${imported[0]}`)).status).toBe(404) // nothing public yet
  })

  it('a re-import detects existing SKUs (skip) or updates them (update mode); CSV works too', async () => {
    const csv = 'sku,name_ar,name_en,category,price,stock\r\nLY-2,شمعة معطرة,Scented candle,lifestyle,80,35\r\nLY-9,"كوب ""مميز""",Mug,lifestyle,45,10\r\n'
    const skip = await upload('/merchant/imports/preview', owner.accessToken, { file: new Blob(['﻿' + csv]) }, 'more.csv')
    expect(skip.body.rows.map((r: any) => r.status)).toEqual(['duplicate', 'new'])
    expect(skip.body.rows[1].input.name.ar).toBe('كوب "مميز"')
    const upd = await upload('/merchant/imports/preview', owner.accessToken, { file: new Blob([csv]), mode: 'update' }, 'more.csv')
    expect(upd.body.rows.map((r: any) => r.status)).toEqual(['update', 'new'])
    const c = await post(`/merchant/imports/${upd.body.import.id}/commit`, {}, t(owner))
    expect(c.body).toMatchObject({ created: 1, updated: 1 })
    const candle = (await get('/merchant/products', t(owner))).body.items.find((p: any) => p.sku === 'LY-2')
    expect(candle).toMatchObject({ price: 80, stock: 35 })
    expect((await get(`/merchant/products/${candle.id}/inventory`, t(owner))).body.items[0]).toMatchObject({ reason: 'import', delta: 15 })
  })

  it('fulfilment staff and customers cannot import', async () => {
    expect((await upload('/merchant/imports/preview', customer.accessToken, { file: new Blob(['a']) }, 'x.csv')).status).toBe(403)
  })
})

describe('publishing workflow', () => {
  it('review: claim → request changes → resubmit → approve → published and visible to customers', async () => {
    const id = imported[0]
    const queue = (await get('/admin/listings', t(admin))).body
    expect(queue.items.some((x: any) => x.id === id && x.kind === 'listing')).toBe(true)
    expect((await post(`/admin/listings/${id}/claim`, {}, t(admin))).body.listing.status).toBe('in_review')
    expect((await post(`/admin/listings/${id}/request-changes`, {}, t(admin))).body.error.code).toBe('note_required')
    expect((await post(`/admin/listings/${id}/request-changes`, { note: 'الصورة غير واضحة، أضف صورة أوضح' }, t(admin))).body.listing.status).toBe('changes_requested')
    const notes = (await get('/me/notifications', t(owner))).body.items
    expect(notes.some((n: any) => n.type === 'listing.changes_requested')).toBe(true)
    const mine = (await get('/merchant/products', t(owner))).body.items.find((p: any) => p.id === id)
    expect(mine.listing).toMatchObject({ status: 'changes_requested', note: 'الصورة غير واضحة، أضف صورة أوضح' })
    await patch(`/merchant/products/${id}`, { imageUrl: `${IMG}?v=2` }, t(owner))
    expect((await post(`/merchant/products/${id}/submit`, {}, t(owner))).body.product.listing.status).toBe('submitted')
    expect((await post(`/admin/listings/${id}/approve`, {}, t(admin))).body.listing.status).toBe('published')
    const pub = await get(`/products/${id}`)
    expect(pub.body.product).toMatchObject({ price: 240, available: true })
    expect((await get(`/products?merchant=${storeId}`)).body.items.map((p: any) => p.id)).toContain(id)
    const hist = (await get(`/merchant/products/${id}/history`, t(owner))).body.items.map((e: any) => e.action)
    expect(hist).toEqual(expect.arrayContaining(['import', 'submit', 'claim', 'request_changes', 'approve']))
  })

  it('rejection carries a reason; a rejected product can be fixed and resubmitted', async () => {
    const p = await post('/merchant/products', { name: { ar: 'ساعة', en: 'Watch' }, desc: { ar: 'ساعة', en: 'Watch' }, category: 'men', price: 900, stock: 2, leadHours: 24, occasions: ['birthday'], recipients: ['husband'], imageUrl: IMG, submit: true }, t(owner))
    const id = p.body.product.id
    const r = await post(`/admin/listings/${id}/reject`, { note: 'منتج غير مسموح دون ضمان الوكيل' }, t(admin))
    expect(r.body.listing).toMatchObject({ status: 'rejected', note: 'منتج غير مسموح دون ضمان الوكيل' })
    expect((await post(`/admin/listings/${id}/approve`, {}, t(admin))).status).toBe(409)
    expect((await post(`/merchant/products/${id}/submit`, {}, t(owner))).body.product.listing.status).toBe('submitted')
    expect((await post(`/merchant/products/${id}/withdraw`, {}, t(owner))).body.product.listing.status).toBe('draft')
  })

  it('incomplete products cannot be submitted', async () => {
    const candle = (await get('/merchant/products', t(owner))).body.items.find((p: any) => p.sku === 'LY-2')
    const r = await post(`/merchant/products/${candle.id}/submit`, {}, t(owner))
    expect(r.body.error.code).toBe('incomplete_listing')
  })
})

describe('reapproval rules', () => {
  it('critical edits to a live product wait for review; the approved version stays live; small edits apply at once', async () => {
    const id = imported[0]
    const r = await patch(`/merchant/products/${id}`, { price: 330, imageUrl: `${IMG}?v=3`, stock: 5, leadHours: 6 }, t(owner))
    expect(r.body.heldForReview.sort()).toEqual(['imageUrl', 'price'])
    const live = (await get(`/products/${id}`)).body.product
    expect(live).toMatchObject({ price: 240, stock: 5, leadHours: 6 }) // stock & preparation time are immediate, price is not
    expect(live.art.url).toBe(`${IMG}?v=2`)
    const rev = r.body.product.listing.revision
    expect(rev.status).toBe('submitted')
    expect(rev.diff).toEqual(expect.arrayContaining([{ field: 'price', before: 240, after: 330 }]))
    // a small price change (≤ 10%) does not need review
    const small = await patch(`/merchant/products/${id}`, { price: 250 }, t(owner))
    expect(small.body.heldForReview).toEqual([])
    expect((await get(`/products/${id}`)).body.product.price).toBe(250)
    // reviewer sees it in the queue as a revision and approves it
    const q = (await get('/admin/listings?status=revisions', t(admin))).body.items.find((x: any) => x.id === id)
    expect(q.kind).toBe('revision')
    expect((await post(`/admin/listings/${id}/approve`, {}, t(admin))).body.listing.revision).toBe(null)
    const after = (await get(`/products/${id}`)).body.product
    expect(after.price).toBe(330)
    expect(after.art.url).toBe(`${IMG}?v=3`)
    expect((await get('/me/notifications', t(owner))).body.items.some((n: any) => n.type === 'listing.revision_approved')).toBe(true)
  })

  it('a rejected revision leaves the live product untouched; the merchant can discard it', async () => {
    const id = imported[0]
    await patch(`/merchant/products/${id}`, { name: { ar: 'أفضل ورد في العالم', en: 'Best roses in the world' } }, t(owner))
    expect((await post(`/admin/listings/${id}/reject`, { note: 'ادعاء غير موثّق في الاسم' }, t(admin))).body.listing.revision.status).toBe('rejected')
    expect((await get(`/products/${id}`)).body.product.name.ar).toBe('صندوق ورد')
    expect((await del(`/merchant/products/${id}/revision`, t(owner))).body.product.listing.revision).toBe(null)
  })

  it('rules are configurable: thresholds, switched-off review, trusted stores', async () => {
    const id = imported[0]
    expect((await put('/admin/settings/catalog', { reapprove: { price: false } }, t(customer))).status).toBe(403)
    const s = await put('/admin/settings/catalog', { reapprove: { price: false, priceThresholdPct: 10, images: true, name: true, description: true, category: true, variants: false, occasions: false } }, t(admin))
    expect(s.body.catalog.reapprove.price).toBe(false)
    expect((await patch(`/merchant/products/${id}`, { price: 500 }, t(owner))).body.heldForReview).toEqual([])
    expect((await get(`/products/${id}`)).body.product.price).toBe(500)
    await put('/admin/settings/catalog', { reapprove: { price: true, priceThresholdPct: 10, images: true, name: true, description: true, category: true, variants: false, occasions: false } }, t(admin))
    // a trusted store skips review entirely
    await patch(`/admin/merchants/${storeId}`, { catalogTrusted: true }, t(admin))
    expect((await patch(`/merchant/products/${id}`, { price: 900 }, t(owner))).body.heldForReview).toEqual([])
    const mug = (await get('/merchant/products', t(owner))).body.items.find((p: any) => p.sku === 'LY-9')
    await patch(`/merchant/products/${mug.id}`, { desc: { ar: 'كوب سيراميك', en: 'Ceramic mug' }, imageUrl: IMG }, t(owner))
    expect((await post(`/merchant/products/${mug.id}/submit`, {}, t(owner))).body.product.listing.status).toBe('published')
    await patch(`/admin/merchants/${storeId}`, { catalogTrusted: false }, t(admin))
  })
})

describe('platform catalogue tools', () => {
  it('admin creates and edits a product on behalf of a store (published, audited, no reapproval)', async () => {
    const h = { ...t(admin), headers: { 'x-merchant-id': storeId } }
    const c = await post('/merchant/products', { name: { ar: 'صندوق العيد', en: 'Eid box' }, desc: { ar: 'هدايا العيد', en: 'Eid gifts' }, category: 'gifts', price: 150, stock: 4, leadHours: 24, occasions: ['eid'], recipients: ['friend'] }, h)
    expect(c.body.product.listing.status).toBe('published')
    expect((await get(`/products/${c.body.product.id}`)).status).toBe(200)
    expect((await patch(`/merchant/products/${c.body.product.id}`, { price: 300 }, h)).body.heldForReview).toEqual([])
    const hist = (await get(`/admin/listings/${c.body.product.id}`, t(admin))).body.history.map((e: any) => [e.action, e.actorKind])
    expect(hist).toEqual(expect.arrayContaining([['admin_create', 'admin'], ['admin_edit', 'admin']]))
    expect((await post('/merchant/products', {}, { ...t(admin), headers: { 'x-merchant-id': 'no-such-store' } })).status).toBe(404)
  })

  it('admin adds a category; merchants can use it; suspension hides a listing', async () => {
    const c = await post('/admin/categories', { id: 'stationery', name: { ar: 'قرطاسية', en: 'Stationery' }, blurb: { ar: 'دفاتر وأقلام', en: 'Notebooks and pens' }, icon: 'frame' }, t(admin))
    expect(c.status).toBe(201)
    expect((await post('/admin/categories', { id: 'stationery', name: { ar: 'x', en: 'x' }, blurb: { ar: 'x', en: 'x' } }, t(admin))).status).toBe(409)
    expect((await get('/categories')).body.items.some((x: any) => x.id === 'stationery')).toBe(true)
    const p = await post('/merchant/products', { name: { ar: 'دفتر', en: 'Notebook' }, desc: { ar: 'دفتر جلد', en: 'Leather notebook' }, category: 'stationery', price: 60, stock: 3, leadHours: 24, occasions: ['graduation'], recipients: ['friend'], imageUrl: IMG, submit: true }, t(owner))
    expect(p.status).toBe(201)
    await post(`/admin/listings/${p.body.product.id}/approve`, {}, t(admin))
    expect((await get('/products?cat=stationery')).body.items.map((x: any) => x.id)).toContain(p.body.product.id)
    await post(`/admin/products/${p.body.product.id}/block`, { reason: 'مراجعة حقوق العلامة' }, t(admin))
    expect((await get('/products?cat=stationery')).body.items).toHaveLength(0)
  })

  it('rule-based assistant suggests copy, category, occasions and SEO — never prices; merchant opt-in is recorded', async () => {
    const r = await post('/merchant/ai/product-assist', { name: { ar: 'باقة ورد جوري لعيد الميلاد', en: 'Rose bouquet for birthdays' }, leadHours: 4 }, t(owner))
    expect(r.body.simulated).toBe(true)
    expect(r.body.categories[0].id).toBe('flowers')
    expect(r.body.occasions[0].id).toBe('birthday')
    expect(r.body.desc.ar).toContain('باقة ورد جوري')
    expect(r.body.seo.title.en.length).toBeLessThanOrEqual(60)
    const { notice: _n, ...suggestions } = r.body
    expect(JSON.stringify(suggestions)).not.toMatch(/ر\.س|\bSAR\b|ريال|\briyals?\b|\bprice\b/i)
    expect(r.body.occasions.map((o: any) => o.id)).not.toContain('eid') // "عيد الميلاد" is a birthday
    const p = await post('/merchant/products', { name: { ar: 'باقة ورد جوري', en: 'Rose bouquet' }, desc: r.body.desc, seo: r.body.seo, category: 'flowers', price: 199, stock: 3, leadHours: 4, occasions: ['birthday'], recipients: ['wife'], aiAccepted: ['desc', 'seo'] }, t(owner))
    expect(p.body.product.listing.aiAssisted).toEqual(['desc', 'seo'])
    await put('/admin/settings/ai', { productAssistEnabled: false }, t(admin))
    expect((await post('/merchant/ai/product-assist', { name: { ar: 'x', en: 'x' } }, t(owner))).status).toBe(403)
    await put('/admin/settings/ai', { productAssistEnabled: true }, t(admin))
  })

  it('isolation: other stores and customers cannot reach this store’s catalogue workflow', async () => {
    const id = imported[0]
    expect((await post(`/merchant/products/${id}/submit`, {}, t(najd))).status).toBe(404)
    expect((await get(`/merchant/products/${id}/history`, t(najd))).status).toBe(404)
    expect((await get('/admin/listings', t(customer))).status).toBe(403)
    expect((await post(`/admin/listings/${id}/approve`, {}, t(owner))).status).toBe(403)
    const [row] = await db.select().from(schema.products).where(eq(schema.products.id, id))
    expect(row.merchantId).toBe(storeId)
  })
})
