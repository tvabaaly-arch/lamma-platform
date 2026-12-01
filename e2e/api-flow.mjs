// End-to-end: web app in API mode + LAMMA API. Customer, merchant, recipient and admin in separate browsers.
// Usage: node e2e/api-flow.mjs <webBaseUrl> <apiBaseUrl> [width] [height] [screenshotPrefix]
// Needs a freshly seeded API (`cd server && npm run db:reset`) with OTP_DEV_CODE=1234.
import { chromium } from 'playwright'
const base = process.argv[2] || 'http://localhost:4173/'
const API = (process.argv[3] || 'http://localhost:8787').replace(/\/$/, '')
const W = +(process.argv[4] || 1440), H = +(process.argv[5] || 900)
const tag = process.argv[6] || ''
const b = await chromium.launch()
const errs = []
const ok = (cond, msg) => { console.log(cond ? '✓' : '✗', msg); if (!cond) errs.push('FAIL ' + msg) }
async function page(name) {
  const ctx = await b.newContext({ viewport: { width: W, height: H } })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errs.push(`${name} PAGEERR ${e.message}`))
  p.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push(`${name} console ${m.text()}`) })
  p.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) errs.push(`${name} 5xx ${r.url()}`) })
  return p
}
const shot = (p, n) => (tag ? p.screenshot({ path: `${tag}-${n}.png` }) : null)
async function quickLogin(p, label) {
  await p.goto(base + '#/account'); await p.waitForTimeout(1200)
  await p.click(`button:has-text("${label}")`); await p.waitForTimeout(1800)
}

// ---------- customer ----------
const c = await page('customer')
await c.goto(base + '#/'); await c.waitForTimeout(2500)
ok((await c.$$eval('img', (i) => i.filter((x) => x.complete && x.naturalWidth > 0).length)) > 10, 'home renders photos from the API catalogue')
await c.goto(base + '#/merchants'); await c.waitForTimeout(800)
ok(!(await c.content()).includes('قمرية'), 'pending store (Qamariya) is not listed')
await quickLogin(c, 'عميلة: نورة القحطاني')
ok(await c.isVisible('text=أهلاً نورة القحطاني'), 'customer signed in via OTP')
const seededOrders = await c.$$eval('a[href*="#/order/LM-"]', (a) => a.length)
ok(seededOrders > 0, `customer sees their ${seededOrders} orders from the server`)
await shot(c, '1-account')
await c.goto(base + '#/product/ph01'); await c.waitForTimeout(1200)
await c.click('main button:has-text("أضف للسلة")'); await c.waitForTimeout(800)
await c.click('[role=dialog] >> text=إتمام الطلب'); await c.waitForTimeout(1200)
await c.fill('#rname', 'هيفاء'); await c.fill('#rphone', '0551234567'); await c.fill('#rdist', 'حي النرجس'); await c.fill('#sender', 'نورة')
await c.click('text=التالي'); await c.waitForTimeout(600)
await c.click('button:has-text("كل عام")').catch(async () => { await c.fill('#cmsg', 'كل عام وأنتِ بخير') })
await c.click('text=التالي'); await c.waitForTimeout(600)
await c.fill('#promo', 'LAMMA10'); await c.click('button:has-text("تطبيق")'); await c.waitForTimeout(800)
ok(await c.isVisible('text=خصم ١٠٪ مفعّل'), 'promo validated by the server')
await c.fill('#promo', 'NOPE'); await c.click('button:has-text("تطبيق")'); await c.waitForTimeout(800)
ok(await c.isVisible('text=كود الخصم غير صحيح'), 'invalid promo shows the server message')
await c.fill('#promo', 'LAMMA10'); await c.click('button:has-text("تطبيق")'); await c.waitForTimeout(800)
ok(await c.isVisible('text=شمال الرياض'), 'checkout total uses the server quote (delivery zone shown)')
await shot(c, '2-pay')
await c.click('button:has-text("تأكيد الطلب")'); await c.waitForTimeout(3000)
const oid = (c.url().split('/order/')[1] || '').split('?')[0]
ok(/^LM-\d{6}$/.test(oid), `order created on the server: ${oid}`)
await shot(c, '3-order')
const surpriseHref = await c.$eval('a[href*="/surprise/"]', (a) => a.getAttribute('href')).catch(() => '')
ok(/\?t=/.test(surpriseHref), 'surprise link carries the secret token')
ok(!(await c.isVisible('text=افتح لوحة التاجر')), 'customers do not get the merchant-hub shortcut')

// ---------- merchant ----------
const m = await page('merchant')
await m.goto(base + '#/dashboard/merchant'); await m.waitForTimeout(1200)
ok(await m.isVisible('text=دخول التجار'), 'merchant hub asks for sign-in')
await quickLogin(m, 'تاجر: ورد الريم')
await m.goto(base + '#/dashboard/merchant'); await m.waitForTimeout(1500)
ok(await m.isVisible('h1:has-text("ورد الريم")'), 'merchant hub opens on their own store')
ok(!(await m.$('#msel')), 'merchant cannot switch to other stores')
await m.click('nav >> text=الطلبات'); await m.waitForTimeout(800)
const card = `article:has-text("${oid}")`
ok(!!(await m.$(card)), 'new paid order reached the merchant')
await shot(m, '4-merchant')
await m.click(`${card} >> text=قبول الطلب`); await m.waitForTimeout(1200)
await m.click(`${card} >> text=بدء التجهيز`); await m.waitForTimeout(1500)
await c.waitForTimeout(2500)
const subStatuses = await c.$$eval('li span.rounded-full.bg-white', (e) => e.map((x) => x.textContent))
ok(subStatuses.includes('قيد التجهيز'), `customer tracking updated live: ${JSON.stringify(subStatuses)}`)
await shot(c, '5-tracking')
await m.click('nav >> text=المنتجات والمخزون'); await m.waitForTimeout(800)
await (await m.$('#pr-ph01')).fill('399'); await m.waitForTimeout(1600)
const apiPrice = await (await fetch(`${API}/api/v1/products/ph01`)).json()
// A >10% price change is held for platform review (reapproval rules); the approved price stays live.
const held = (await (await fetch(`${API}/api/v1/merchant/products`, { headers: { authorization: `Bearer ${await m.evaluate(() => JSON.parse(localStorage.getItem('lamma-api-session')).accessToken)}` } })).json()).items.find((x) => x.id === 'ph01')
ok(apiPrice.product.price === 345 && held?.listing.revision?.diff.some((d) => d.field === 'price' && d.after === 399), `price edit sent for review; live price unchanged (${apiPrice.product.price} → pending ${held?.listing.revision?.diff.find((d) => d.field === 'price')?.after})`)

// ---------- recipient opens the surprise link (no account) ----------
const r = await page('recipient')
await r.goto(base + surpriseHref.replace(/^#?\/?/, '#/')); await r.waitForTimeout(2000)
ok(await r.isVisible('button[aria-label="افتح المفاجأة"]'), 'recipient opens the surprise without an account')
await r.click('button[aria-label="افتح المفاجأة"]'); await r.waitForTimeout(3000)
await shot(r, '6-surprise')
await r.goto(base + `#/surprise/${oid}?t=wrong`); await r.waitForTimeout(1500)
ok(await r.isVisible('text=الرابط غير صالح'), 'a wrong token is rejected')

// ---------- admin ----------
const a = await page('admin')
await quickLogin(a, 'مدير المنصة')
await a.goto(base + '#/dashboard/admin'); await a.waitForTimeout(2000)
ok(await a.isVisible('text=لوحة المالك'), 'owner console opens for the admin')
await shot(a, '7-admin')
await a.click('nav[aria-label=sections] button:has-text("المتاجر والطلبات")'); await a.waitForTimeout(1500)
const approve = await a.$('tr:has-text("قمرية") button:has-text("اعتماد")')
ok(!!approve, 'pending store shows an approve button')
if (approve) { await approve.click(); await a.waitForTimeout(2000) }
const q = await (await fetch(`${API}/api/v1/products?merchant=qamariya`)).json()
ok(q.total === 4, `approved store's products are now live (${q.total})`)
await c.goto(base + '#/dashboard/admin'); await c.waitForTimeout(1000)
ok(await c.isVisible('text=هذا الحساب ليس حساب إدارة'), 'customer is blocked from the admin console')
ok(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow')

console.log('ERRORS', JSON.stringify(errs))
await b.close()
process.exit(errs.length ? 1 : 0)
