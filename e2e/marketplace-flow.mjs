// Full marketplace journey in real browsers against the live API, including a server restart.
// Usage: RESTART_CMD="<shell command that restarts the API and waits for /health>" \
//        node e2e/marketplace-flow.mjs <webBaseUrl> <apiBaseUrl>
// Needs a freshly seeded API (OTP_DEV_CODE=1234) and a web build with VITE_API_URL=<apiBaseUrl>.
import { chromium } from 'playwright'
import { execSync } from 'node:child_process'

const base = process.argv[2] || 'http://localhost:4173/'
const API = (process.argv[3] || 'http://localhost:8787').replace(/\/$/, '')
const tag = process.argv[4] || ''
const b = await chromium.launch()
const errs = []
const ok = (cond, msg) => { console.log(cond ? '✓' : '✗', msg); if (!cond) errs.push('FAIL ' + msg) }
const stamp = Date.now().toString().slice(-6)
const NEW_PHONE = `05561${stamp.slice(-5)}`
const STORE_AR = `متجر اختبار ${stamp}`, STORE_EN = `Test Store ${stamp}`, PRODUCT_AR = `صندوق هدايا ${stamp}`

async function browser(name) {
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errs.push(`${name} PAGEERR ${e.message}`))
  p.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) errs.push(`${name} 5xx ${r.url()}`) })
  return p
}
const token = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('lamma-api-session') || 'null')?.accessToken)
const api = async (p, path, method = 'GET') => { const r = await fetch(API + '/api/v1' + path, { method, headers: { authorization: `Bearer ${await token(p)}` } }); return { status: r.status, body: await r.json().catch(() => null) } }
const shot = (p, n) => (tag ? p.screenshot({ path: `${tag}-${n}.png` }) : null)
async function quick(p, label) { await p.goto(base + '#/account'); await p.waitForTimeout(1200); await p.click(`button:has-text("${label}")`); await p.waitForTimeout(1800) }

/* 1 — a new person applies to sell (signs up with OTP through the UI) */
const seller = await browser('seller')
await seller.goto(base + '#/sell'); await seller.waitForTimeout(1200)
await seller.fill('#lname', 'منى المطيري'); await seller.fill('#lphone', NEW_PHONE)
await seller.click('button:has-text("أرسل رمز التحقق")'); await seller.waitForTimeout(1200)
await seller.fill('#otp', '1234'); await seller.click('button:has-text("تأكيد")'); await seller.waitForTimeout(2000)
await seller.getByLabel('اسم المتجر (عربي)').fill(STORE_AR)
await seller.getByLabel('اسم المتجر (English)').fill(STORE_EN)
await seller.click('button:has-text("هدايا") >> nth=0')
await seller.click('button:has-text("إرسال الطلب")'); await seller.waitForTimeout(1500)
ok(await seller.isVisible('text=قيد المراجعة'), 'new seller submitted a store application')

/* 2 — owner approves it */
const admin = await browser('admin')
await quick(admin, 'مدير المنصة')
await admin.goto(base + '#/dashboard/admin'); await admin.waitForTimeout(1500)
await admin.click('nav[aria-label=sections] button:has-text("المتاجر والطلبات")'); await admin.waitForTimeout(1200)
await admin.click(`tr:has-text("${STORE_AR}") button:has-text("مراجعة واعتماد")`); await admin.waitForTimeout(800)
for (const cb of await admin.locator('[role=dialog] input[type=checkbox]').all()) { await cb.check(); await admin.waitForTimeout(150) } // verification checklist
await admin.click('[role=dialog] button:has-text("اعتماد المتجر")'); await admin.waitForTimeout(1800)
ok(await admin.isVisible(`tr:has-text("${STORE_AR}") >> text=نشط`), 'owner approved the store (now active)')
await shot(admin, '1-approved')

/* 3 — merchant publishes a product from the hub */
await seller.reload(); await seller.waitForTimeout(2000)
await seller.click('button:has-text("افتح لوحة التاجر")'); await seller.waitForTimeout(2000)
ok(await seller.isVisible(`h1:has-text("${STORE_AR}")`), 'approved seller opens their own merchant hub')
await seller.click('nav[aria-label] button:has-text("كتالوج المنتجات")'); await seller.waitForTimeout(1000)
await seller.click('button:has-text("منتج جديد")'); await seller.waitForTimeout(600)
await seller.getByLabel('الاسم (عربي)').fill(PRODUCT_AR)
await seller.getByLabel('الاسم (English)').fill(`Gift box ${stamp}`)
await seller.getByLabel('الوصف (عربي)').fill('صندوق هدايا فاخر مغلف بعناية')
await seller.getByLabel('الوصف (English)').fill('A carefully wrapped luxury gift box')
await seller.getByLabel('السعر (ر.س)').fill('180')
await seller.getByLabel('المخزون').fill('5')
await seller.getByLabel('وقت التجهيز (ساعة)').fill('3')
await seller.setInputFiles('[role=dialog] input[type=file] >> nth=0', 'public/products/flowers-garden-vase.webp'); await seller.waitForTimeout(1500)
await seller.click('button:has-text("حفظ وإرسال للمراجعة")'); await seller.waitForTimeout(2000)
const mine = (await api(seller, '/merchant/products')).body.items
const product = mine.find((x) => x.name.ar === PRODUCT_AR)
ok(!!product && product.price === 180 && product.listing.status === 'submitted', `merchant submitted "${PRODUCT_AR}" for review (${product?.id})`)
// The owner approves it in the review queue → published.
await admin.click('nav[aria-label=sections] button:has-text("مراجعة المنتجات")'); await admin.waitForTimeout(1300)
await admin.click(`tr:has-text("${PRODUCT_AR}") button:has-text("مراجعة")`); await admin.waitForTimeout(1000)
await admin.click('[role=dialog] button:has-text("اعتماد ونشر")'); await admin.waitForTimeout(1500)
await admin.keyboard.press('Escape')
const storeId = (await api(seller, '/merchant/me')).body.merchant.id
const listed = await (await fetch(`${API}/api/v1/products?merchant=${storeId}`)).json()
ok(listed.items.some((x) => x.id === product?.id), 'the product is live on the storefront API')
await shot(seller, '2-published')

/* 4 — customer finds it and buys with the demo checkout */
const customer = await browser('customer')
await quick(customer, 'عميلة: نورة القحطاني')
await customer.goto(base + `#/merchant/${storeId}`); await customer.waitForTimeout(1500)
ok(await customer.isVisible(`text=${PRODUCT_AR}`), 'customer sees the new product on the store page')
await customer.goto(base + `#/product/${product.id}`); await customer.waitForTimeout(1500)
await customer.click('main button:has-text("أضف للسلة")'); await customer.waitForTimeout(800)
await customer.click('[role=dialog] >> text=إتمام الطلب'); await customer.waitForTimeout(1200)
await customer.fill('#rname', 'ريم'); await customer.fill('#rphone', '0551234567'); await customer.fill('#rdist', 'حي الياسمين'); await customer.fill('#sender', 'نورة')
await customer.click('text=التالي'); await customer.waitForTimeout(500)
await customer.click('button:has-text("كل عام")').catch(async () => { await customer.fill('#cmsg', 'كل عام وأنتِ بخير') })
await customer.click('text=التالي'); await customer.waitForTimeout(500)
await customer.click('button:has-text("تأكيد الطلب")'); await customer.waitForTimeout(3500)
const oid = (customer.url().split('/order/')[1] || '').split('?')[0]
ok(/^LM-\d{6}$/.test(oid), `customer placed and paid order ${oid}`)

/* 5 — merchant accepts and fulfils it */
await seller.reload(); await seller.waitForTimeout(1500)
await seller.click('nav[aria-label] button:has-text("الطلبات")'); await seller.waitForTimeout(1200)
const card = `article:has-text("${oid}")`
ok(!!(await seller.$(card)), 'merchant received the paid order')
for (const label of ['قبول الطلب', 'بدء التجهيز', 'جاهز للتوصيل', 'تسليم للمندوب', 'تأكيد التوصيل']) {
  await seller.click(`${card} >> text=${label}`); await seller.waitForTimeout(1300)
}
const sub = (await api(customer, `/orders/${oid}`)).body.order.sub[storeId]
ok(sub?.status === 'delivered', `merchant fulfilled the order (${sub?.status})`)

/* 6 — customer sees updated tracking (and a notification) */
await customer.goto(base + `#/order/${oid}`); await customer.waitForTimeout(2000)
ok(await customer.isVisible('text=تم التوصيل'), 'customer tracking shows "delivered"')
const inbox = (await api(customer, '/me/notifications')).body
ok(inbox.items.some((n) => n.type === 'order.delivered'), 'customer got a "delivered" notification')
await shot(customer, '3-tracking')

/* 7 — owner sees the transaction and the commission */
const ao = (await api(admin, `/admin/orders?q=${oid}`)).body.items[0]
ok(ao?.sub[storeId]?.commission === 27, `owner sees the order with commission SAR ${ao?.sub[storeId]?.commission} (15% of 180)`)
await admin.click('nav[aria-label=sections] button:has-text("العمولات والتسويات")'); await admin.waitForTimeout(1500)
ok(await admin.isVisible(`tr:has-text("${STORE_AR}")`), 'owner finance view lists the new store')
await shot(admin, '4-finance')

/* 8 — restart the API: everything must still be there */
if (process.env.RESTART_CMD) {
  execSync(process.env.RESTART_CMD, { stdio: 'inherit', shell: '/bin/bash' })
  await customer.goto(base + `#/order/${oid}`); await customer.waitForTimeout(2500)
  ok(await customer.isVisible('text=تم التوصيل'), 'after an API restart the order and its tracking are intact')
  const again = (await api(admin, `/admin/orders?q=${oid}`)).body.items[0]
  ok(again?.sub[storeId]?.commission === 27, 'after restart the owner still sees the commission')
  const p2 = await (await fetch(`${API}/api/v1/products/${product.id}`)).json()
  ok(p2.product?.stock === 4, `after restart stock is persisted (5 → ${p2.product?.stock})`)
  ok((await api(seller, '/merchant/me')).status === 200, 'after restart the merchant session still works')
} else ok(false, 'RESTART_CMD not provided — restart check skipped')

/* 9 — authorisation: nobody reaches another party's data */
// Another store (Najd Cacao), signed in through the API so the demo merchant used by other tests stays free.
await fetch(`${API}/api/v1/auth/otp/request`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '0500000108' }) })
const najd = await (await fetch(`${API}/api/v1/auth/otp/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '0500000108', code: '1234' }) })).json()
const asNajd = async (path) => (await fetch(API + '/api/v1' + path, { headers: { authorization: `Bearer ${najd.accessToken}` } })).status
ok((await asNajd(`/merchant/products/${product.id}/inventory`)) === 404, 'another merchant cannot read this store’s stock')
ok((await asNajd(`/merchant/orders/${oid}`)) === 404, 'another merchant cannot open this store’s order')
ok((await api(customer, '/admin/finance/summary')).status === 403, 'a customer cannot read owner finance')
ok((await api(seller, '/admin/orders')).status === 403, 'a merchant cannot use the owner console API')
await customer.goto(base + '#/dashboard/merchant'); await customer.waitForTimeout(1200)
ok(await customer.isVisible('text=هذا الحساب ليس حساب تاجر'), 'customer is blocked from the merchant hub UI')
await customer.goto(base + '#/dashboard/admin'); await customer.waitForTimeout(1200)
ok(await customer.isVisible('text=هذا الحساب ليس حساب إدارة'), 'customer is blocked from the owner console UI')

console.log('ERRORS', JSON.stringify(errs))
await b.close()
process.exit(errs.length ? 1 : 0)
