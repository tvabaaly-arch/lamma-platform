// End-to-end payment journey with the sandbox gateway (hosted checkout + signed webhooks).
// Usage: node e2e/sandbox-flow.mjs <webBaseUrl> <apiBaseUrl>
// The API must run with PAYMENT_PROVIDER=sandbox, PUBLIC_API_URL=<apiBaseUrl>, OTP_DEV_CODE=1234 and
// CORS_ORIGINS including the web origin; the web app must be built with VITE_API_URL=<apiBaseUrl>.
import { chromium } from 'playwright'
const base = process.argv[2] || 'http://localhost:4174/'
const API = (process.argv[3] || 'http://localhost:8788').replace(/\/$/, '')
const tag = process.argv[4] || ''
const b = await chromium.launch()
const errs = []
const ok = (cond, msg) => { console.log(cond ? '✓' : '✗', msg); if (!cond) errs.push('FAIL ' + msg) }
const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } })
const p = await ctx.newPage()
p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message))
const shot = (n) => (tag ? p.screenshot({ path: `${tag}-${n}.png` }) : null)
const token = () => p.evaluate(() => JSON.parse(localStorage.getItem('lamma-api-session') || 'null')?.accessToken)
const apiGet = async (path) => (await fetch(API + '/api/v1' + path, { headers: { authorization: `Bearer ${await token()}` } })).json()

await p.goto(base + '#/account'); await p.waitForTimeout(1500)
await p.click('button:has-text("عميلة: نورة القحطاني")'); await p.waitForTimeout(1800)
const before = (await apiGet('/orders')).items.length

await p.goto(base + '#/product/ph23'); await p.waitForTimeout(1200)
await p.click('main button:has-text("أضف للسلة")'); await p.waitForTimeout(700)
await p.click('[role=dialog] >> text=إتمام الطلب'); await p.waitForTimeout(1000)
await p.fill('#rname', 'دانة'); await p.fill('#rphone', '0551234567'); await p.fill('#rdist', 'حي الملقا'); await p.fill('#sender', 'نورة')
await p.click('text=التالي'); await p.waitForTimeout(500)
await p.click('button:has-text("كل عام")').catch(async () => { await p.fill('#cmsg', 'كل عام وأنتِ بخير') })
await p.click('text=التالي'); await p.waitForTimeout(500)
const place = p.locator('button:has-text("تأكيد الطلب")')
await place.dblclick() // a double click must not create two orders
await p.waitForURL(/\/sandbox\/checkout\//, { timeout: 15000 })
ok(p.url().startsWith(API + '/sandbox/checkout/'), 'checkout redirects to the gateway’s hosted page')
ok(await p.isVisible('text=SANDBOX'), 'hosted page is clearly labelled as a test (no real money)')
await shot('1-gateway')

await p.click('button[value=decline]')
await p.waitForURL(/#\/order\/LM-/, { timeout: 15000 }); await p.waitForTimeout(2000)
const oid = p.url().split('/order/')[1].split('?')[0]
ok(await p.isVisible('text=لم يكتمل الدفع'), `declined card returns to the order with a clear message (${oid})`)
await shot('2-declined')
const after = (await apiGet('/orders')).items
ok(after.length === before + 1, `double click created exactly one order (${before} → ${after.length})`)
ok(after.find((o) => o.id === oid)?.paymentStatus === 'pending', 'order stays pending after a decline')

await p.click('button:has-text("أكمل الدفع")')
await p.waitForURL(/\/sandbox\/checkout\//, { timeout: 15000 })
await p.click('button[value=approve]')
await p.waitForURL(/#\/order\/LM-/, { timeout: 15000 }); await p.waitForTimeout(2500)
ok(!(await p.isVisible('text=الطلب بانتظار الدفع')), 'after approval the payment notice is gone')
const o = (await apiGet(`/orders/${oid}`)).order
ok(o.paymentStatus === 'paid', `order is paid via the signed webhook (${o.paymentStatus})`)
await shot('3-paid')

console.log('ERRORS', JSON.stringify(errs))
await b.close()
process.exit(errs.length ? 1 : 0)
