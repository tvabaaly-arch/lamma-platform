// Merchant catalogue journey in real browsers against the live API:
// onboarding (documents, IBAN) → owner verification & approval → Excel import (template, photo mapping,
// validation, duplicates, preview) → product review (changes requested → resubmitted → approved) →
// publication → customer visibility → product update → reapproval → API restart → isolation.
// Usage: RESTART_CMD="…" node e2e/catalog-flow.mjs <webBaseUrl> <apiBaseUrl>
import { chromium } from 'playwright'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(new URL('../server/package.json', import.meta.url))
const ExcelJS = require('exceljs')
const base = process.argv[2] || 'http://localhost:4173/'
const API = (process.argv[3] || 'http://localhost:8787').replace(/\/$/, '')
const b = await chromium.launch()
const errs = []
const ok = (cond, msg) => { console.log(cond ? '✓' : '✗', msg); if (!cond) errs.push('FAIL ' + msg) }
const stamp = Date.now().toString().slice(-6)
const PHONE = `05571${stamp.slice(-5)}`
const STORE_AR = `بيت الهدايا ${stamp}`, STORE_EN = `Gift House ${stamp}`
const A_AR = `صندوق ورد ${stamp}`, B_AR = `شمعة عود ${stamp}`
const dir = mkdtempSync(path.join(tmpdir(), 'lamma-e2e-'))
const PHOTO = path.resolve('public/products/flowers-garden-vase.webp')

async function browser(name) {
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errs.push(`${name} PAGEERR ${e.message}`))
  p.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) errs.push(`${name} 5xx ${r.url()}`) })
  p.on('dialog', (d) => d.accept())
  return p
}
const token = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('lamma-api-session') || 'null')?.accessToken)
const api = async (p, pth) => { const r = await fetch(API + '/api/v1' + pth, { headers: { authorization: `Bearer ${await token(p)}` } }); return { status: r.status, body: await r.json().catch(() => null) } }
async function quick(p, label) { await p.goto(base + '#/account'); await p.waitForTimeout(1200); await p.click(`button:has-text("${label}")`); await p.waitForTimeout(1800) }
const section = async (p, label) => { await p.click(`nav[aria-label=sections] button:has-text("${label}")`); await p.waitForTimeout(1300) }
const dialog = (p) => p.locator('[role=dialog]')

/* 1 — onboarding: apply with IBAN and a CR document */
const seller = await browser('seller')
await seller.goto(base + '#/sell'); await seller.waitForTimeout(1200)
await seller.fill('#lname', 'عبير السبيعي'); await seller.fill('#lphone', PHONE)
await seller.click('button:has-text("أرسل رمز التحقق")'); await seller.waitForTimeout(1200)
await seller.fill('#otp', '1234'); await seller.click('button:has-text("تأكيد")'); await seller.waitForTimeout(2000)
await seller.getByLabel('اسم المتجر (عربي)').fill(STORE_AR)
await seller.getByLabel('اسم المتجر (English)').fill(STORE_EN)
await seller.click('button:has-text("هدايا") >> nth=0')
await seller.getByLabel('السجل التجاري (١٠ أرقام، اختياري الآن)').fill('1010555666')
await seller.getByLabel('حساب الإيداع IBAN (لتحويل المستحقات)').fill('SA0380000000608010167519')
const pdf = path.join(dir, 'cr-certificate.pdf'); writeFileSync(pdf, '%PDF-1.4\n% LAMMA e2e certificate\n')
await seller.setInputFiles('input[type=file][accept^="application/pdf"]', pdf); await seller.waitForTimeout(1200)
ok(await seller.isVisible('text=cr-certificate.pdf'), 'applicant attached a CR document (stored privately)')
await seller.click('button:has-text("إرسال الطلب")'); await seller.waitForTimeout(1500)
ok(await seller.isVisible('text=قيد المراجعة'), 'application submitted')

/* 2 — owner verifies and approves */
const admin = await browser('admin')
await quick(admin, 'مدير المنصة')
await admin.goto(base + '#/dashboard/admin'); await admin.waitForTimeout(1500)
await section(admin, 'المتاجر والطلبات')
await admin.click(`tr:has-text("${STORE_AR}") button:has-text("مراجعة واعتماد")`); await admin.waitForTimeout(800)
ok(await dialog(admin).locator('button:has-text("اعتماد المتجر")').isDisabled(), 'approval is blocked until the verification checklist is complete')
ok(await dialog(admin).locator('text=cr-certificate.pdf').isVisible(), 'reviewer sees the uploaded document')
for (const cb of await dialog(admin).locator('input[type=checkbox]').all()) { await cb.check(); await admin.waitForTimeout(150) }
await dialog(admin).locator('button:has-text("اعتماد المتجر")').click(); await admin.waitForTimeout(1800)
ok(await admin.isVisible(`tr:has-text("${STORE_AR}") >> text=نشط`), 'store approved after verification')

/* 3 — merchant opens the hub and imports an Excel file */
await seller.reload(); await seller.waitForTimeout(2000)
await seller.click('button:has-text("افتح لوحة التاجر")'); await seller.waitForTimeout(2000)
ok(await seller.isVisible(`h1:has-text("${STORE_AR}")`), 'merchant hub opens')
ok(await seller.isVisible('text=تجهيز متجرك'), 'storefront onboarding checklist is shown')
await seller.click('nav[aria-label] button:has-text("كتالوج المنتجات")'); await seller.waitForTimeout(1200)
await seller.click('button:has-text("استيراد Excel / CSV")'); await seller.waitForTimeout(600)
const [dl] = await Promise.all([seller.waitForEvent('download'), dialog(seller).locator('button:has-text("قالب Excel")').click()])
ok(dl.suggestedFilename() === 'lamma-products-template.xlsx', 'Excel template downloads')
const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Products')
ws.addRow(['sku', 'name_ar', 'name_en', 'desc_ar', 'desc_en', 'category', 'price', 'stock', 'lead_hours', 'occasions', 'recipients', 'image'])
ws.addRow([`A-${stamp}`, A_AR, `Rose box ${stamp}`, 'ورد طبيعي في صندوق أنيق', 'Natural roses in an elegant box', 'ورود', 240, 9, 4, 'عيد ميلاد، ذكرى سنوية', 'wife', 'vase.webp'])
ws.addRow([`B-${stamp}`, B_AR, `Oud candle ${stamp}`, 'شمعة معطرة بالعود', 'Oud-scented candle', 'lifestyle', 95, 20, 24, 'newhome', 'friend', 'vase.webp'])
ws.addRow([`A-${stamp}`, 'مكرر', 'Duplicate', '', '', 'gifts', 50, 1, 24, '', '', ''])
ws.addRow([`C-${stamp}`, 'منتج خاطئ', 'Bad', '', '', 'cars', 70, 1, 24, '', '', ''])
const xlsx = path.join(dir, 'catalogue.xlsx'); await wb.xlsx.writeFile(xlsx)
const vase = path.join(dir, 'vase.webp'); writeFileSync(vase, (await import('node:fs')).readFileSync(PHOTO))
await dialog(seller).locator('input[type=file][multiple]').setInputFiles(vase); await seller.waitForTimeout(1500)
ok(await dialog(seller).locator('text=1 صورة جاهزة للربط').isVisible(), 'product photo uploaded for mapping')
await dialog(seller).locator('input[aria-label="import file"]').setInputFiles(xlsx)
await dialog(seller).locator('button:has-text("معاينة قبل الاستيراد")').click(); await seller.waitForTimeout(1800)
const summary = await dialog(seller).locator('[aria-label="import summary"]').innerText()
ok(/جديد: 2/.test(summary) && /أخطاء: 2/.test(summary), `preview validates rows (${summary.replace(/\s+/g, ' ')})`)
ok(await dialog(seller).locator('text=duplicate of row 2').isVisible() && await dialog(seller).locator('text=category: unknown "cars"').isVisible(), 'preview flags the duplicate SKU and the invalid category')
await dialog(seller).locator('button:has-text("استيراد 2 منتج")').click(); await seller.waitForTimeout(2200)
ok(await dialog(seller).locator('text=أُنشئ 2 منتج').isVisible(), 'import committed: 2 products created')
ok(await dialog(seller).locator('text=أُرسل 2 منتج للمراجعة').isVisible(), 'complete imported products were submitted for review')
await dialog(seller).locator('button:has-text("تم")').click(); await seller.waitForTimeout(800)
const mine = (await api(seller, '/merchant/products')).body.items
const A = mine.find((p) => p.name.ar === A_AR), B = mine.find((p) => p.name.ar === B_AR)
ok(A?.listing.status === 'submitted' && B?.listing.status === 'submitted' && !!A?.art.url, 'imported products are "submitted" with the mapped photo')
ok((await fetch(`${API}/api/v1/products/${A.id}`)).status === 404, 'not visible to customers before approval')

/* 4 — owner reviews: changes requested on A, B approved */
await section(admin, 'مراجعة المنتجات')
ok(await admin.isVisible(`tr:has-text("${A_AR}")`) && await admin.isVisible(`tr:has-text("${B_AR}")`), 'both products are in the review queue')
await admin.click(`tr:has-text("${A_AR}") button:has-text("مراجعة")`); await admin.waitForTimeout(1000)
await dialog(admin).locator('button:has-text("بدء المراجعة")').click(); await admin.waitForTimeout(1000)
await dialog(admin).locator('textarea').fill('أضف وصفاً يوضح عدد الورود ومقاس الصندوق')
await dialog(admin).locator('button:has-text("طلب تعديلات")').click(); await admin.waitForTimeout(1200)
ok(await dialog(admin).locator('text=مطلوب تعديلات').first().isVisible(), 'owner requested changes with a reason')
await admin.keyboard.press('Escape'); await admin.waitForTimeout(400)
await admin.click(`tr:has-text("${B_AR}") button:has-text("مراجعة")`); await admin.waitForTimeout(1000)
await dialog(admin).locator('button:has-text("اعتماد ونشر")').click(); await admin.waitForTimeout(1500)
await admin.keyboard.press('Escape')

/* 5 — merchant fixes A and resubmits */
await seller.reload(); await seller.waitForTimeout(1500)
await seller.click('nav[aria-label] button:has-text("كتالوج المنتجات")'); await seller.waitForTimeout(1200)
const rowA = seller.locator(`tr[data-product="${A.id}"]`)
ok(await rowA.locator('text=أضف وصفاً يوضح عدد الورود').isVisible(), 'merchant sees the reviewer’s note')
await rowA.locator('button:has-text("تعديل")').click(); await seller.waitForTimeout(600)
await dialog(seller).getByLabel('الوصف (عربي)').fill('٢٤ وردة جوري طبيعية في صندوق ٣٠×٣٠ سم')
await dialog(seller).locator('button:has-text("حفظ وإرسال للمراجعة")').click(); await seller.waitForTimeout(1800)
ok((await api(seller, '/merchant/products')).body.items.find((p) => p.id === A.id).listing.status === 'submitted', 'merchant edited and resubmitted')

/* 6 — owner approves A → published */
await admin.click('button:has-text("تحديث")'); await admin.waitForTimeout(1200)
await admin.click(`tr:has-text("${A_AR}") button:has-text("مراجعة")`); await admin.waitForTimeout(1000)
await dialog(admin).locator('button:has-text("اعتماد ونشر")').click(); await admin.waitForTimeout(1500)
await admin.keyboard.press('Escape')

/* 7 — customer sees both products */
const customer = await browser('customer')
await quick(customer, 'عميلة: نورة القحطاني')
const storeId = (await api(seller, '/merchant/me')).body.merchant.id
await customer.goto(base + `#/merchant/${storeId}`); await customer.waitForTimeout(1800)
ok(await customer.isVisible(`text=${A_AR}`) && await customer.isVisible(`text=${B_AR}`), 'customer sees both published products on the store page')
await customer.goto(base + `#/product/${A.id}`); await customer.waitForTimeout(1500)
ok(await customer.isVisible('main >> text=٢٤ وردة جوري'), 'customer sees the approved description')
ok(/240|٢٤٠/.test(await customer.locator('main').innerText()), 'customer sees the approved price')

/* 8 — merchant changes the price (> 10%) → held for review; live price unchanged */
await seller.locator(`tr[data-product="${A.id}"] button:has-text("تعديل")`).click(); await seller.waitForTimeout(600)
await dialog(seller).getByLabel('السعر (ر.س)').fill('320')
await dialog(seller).getByLabel('المخزون').fill('15')
await dialog(seller).locator('button:has-text("حفظ التعديلات")').click(); await seller.waitForTimeout(1800)
const live1 = (await (await fetch(`${API}/api/v1/products/${A.id}`)).json()).product
ok(live1.price === 240 && live1.stock === 15, `price change waits for review; stock applied at once (price ${live1.price}, stock ${live1.stock})`)
ok(await seller.locator(`tr[data-product="${A.id}"] >> text=تعديل: مُرسل للمراجعة`).isVisible(), 'merchant sees the pending change')

/* 9 — owner approves the revision */
await admin.click('button:has-text("تعديلات على منتجات منشورة")'); await admin.waitForTimeout(1200)
await admin.click(`tr:has-text("${A_AR}") button:has-text("مراجعة")`); await admin.waitForTimeout(1000)
ok(await dialog(admin).locator('text=التعديل المطلوب').isVisible(), 'reviewer sees the before/after diff')
await dialog(admin).locator('button:has-text("اعتماد التعديل")').click(); await admin.waitForTimeout(1500)
await admin.keyboard.press('Escape')
await customer.reload(); await customer.waitForTimeout(1800)
ok(/320|٣٢٠/.test(await customer.locator('main').innerText()), 'after reapproval the customer sees the new price')

/* 10 — restart: workflow state and history persist */
if (process.env.RESTART_CMD) {
  execSync(process.env.RESTART_CMD, { stdio: 'inherit', shell: '/bin/bash' })
  const after = (await (await fetch(`${API}/api/v1/products/${A.id}`)).json()).product
  ok(after?.price === 320, 'after an API restart the approved change is still live')
  const hist = (await api(seller, `/merchant/products/${A.id}/history`)).body.items.map((e) => e.action)
  ok(['import', 'submit', 'claim', 'request_changes', 'approve', 'revision_submit', 'revision_approve'].every((x) => hist.includes(x)), 'after restart the full publishing history is intact')
} else ok(false, 'RESTART_CMD not provided — restart check skipped')

/* 11 — isolation */
await fetch(`${API}/api/v1/auth/otp/request`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '0500000108' }) })
const najd = await (await fetch(`${API}/api/v1/auth/otp/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '0500000108', code: '1234' }) })).json()
const asNajd = async (pth, method = 'GET') => (await fetch(API + '/api/v1' + pth, { method, headers: { authorization: `Bearer ${najd.accessToken}` } })).status
ok((await asNajd(`/merchant/products/${A.id}/history`)) === 404 && (await asNajd(`/merchant/products/${A.id}/submit`, 'POST')) === 404, 'another store cannot touch this store’s products')
ok((await api(customer, '/admin/listings')).status === 403 && (await api(seller, '/admin/listings')).status === 403, 'only platform admins see the review queue')
const log = (await api(admin, '/admin/audit?limit=200')).body.items.map((e) => e.action)
ok(['application.approve', 'product.import', 'listing.request-changes', 'listing.approve'].every((x) => log.includes(x)), 'audit log records onboarding, import and review actions')

console.log('ERRORS', JSON.stringify(errs))
await b.close()
process.exit(errs.length ? 1 : 0)
