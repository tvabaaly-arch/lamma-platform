import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/client'
import { config, assetBase } from '../config'
import { E } from '../lib/errors'
import { safeEqual, randomToken } from '../lib/crypto'
import { toSar } from '../lib/money'
import { type AppEnv, rateLimit } from '../lib/http'
import { esc } from '../emails/layout'
import { signWebhook } from '../providers/payments'
import { processWebhook } from '../services/payments'

/** Provider webhooks — the only way a real (or sandbox) payment becomes "paid". */
export const webhookRoutes = new Hono<AppEnv>()
  .post('/payments/:provider', rateLimit('webhook', 600, 60e3), async (c) => {
    const raw = await c.req.text()
    const r = await processWebhook(c.req.param('provider'), raw, (n) => c.req.header(n))
    return c.json({ received: true, ...r })
  })

const sandboxEnabled = () => config.PAYMENT_PROVIDER === 'sandbox' || config.NODE_ENV !== 'production'

async function loadAttempt(id: string, token: string | undefined) {
  if (!sandboxEnabled() || !/^[0-9a-f-]{36}$/.test(id)) throw E.notFound('payment')
  const [p] = await db.select().from(schema.payments).where(eq(schema.payments.id, id))
  if (!p || p.provider !== 'sandbox' || !token || !safeEqual(p.checkoutToken, token)) throw E.notFound('payment')
  return p
}

const page = (title: string, body: string) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex">
<style>body{margin:0;background:#FFF5EC;font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif;color:#0B2A23;display:grid;min-height:100vh;place-items:center}
.card{background:#fff;border-radius:24px;box-shadow:0 8px 24px -8px rgba(15,90,72,.18);padding:28px;max-width:420px;width:calc(100% - 32px);box-sizing:border-box}
.badge{display:inline-block;background:#FFEDE8;color:#A44F38;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:600}
h1{color:#0F5A48;font-size:22px;margin:14px 0 4px}.amt{font-size:32px;font-weight:700;color:#0F5A48;margin:12px 0}.muted{color:#8E5B4E;font-size:13px;line-height:1.7}
button{width:100%;border:0;border-radius:999px;padding:14px;font-size:15px;font-weight:600;margin-top:10px;cursor:pointer;font-family:inherit}
.ok{background:#0F5A48;color:#FFF5EC}.no{background:#FFEDE8;color:#A44F38}.cancel{background:transparent;color:#8E5B4E;text-decoration:underline}
img{height:44px}</style></head><body><main class="card">${body}</main></body></html>`

/** Hosted checkout of the sandbox gateway: stands in for a real provider's payment page (no card fields, no real money). */
export const sandboxRoutes = new Hono<AppEnv>()
  .get('/checkout/:id', async (c) => {
    const p = await loadAttempt(c.req.param('id'), c.req.query('token'))
    if (p.status !== 'requires_action') return c.html(page('LAMMA Sandbox', `<p class="muted">هذه العملية مكتملة (${esc(p.status)}).</p>`))
    return c.html(page('LAMMA Sandbox Checkout', `
<img src="${esc(assetBase())}brand/lamma-wordmark.svg" alt="لَمّة LAMMA"><br><span class="badge">بيئة اختبار — لا تُخصم أي مبالغ · SANDBOX</span>
<h1>إتمام الدفع</h1><p class="muted">طلب <bdi dir="ltr">${esc(p.orderId)}</bdi> · ${esc(p.method)}</p>
<div class="amt">${esc(toSar(p.amount).toFixed(2))} ر.س</div>
<form method="post" action="${esc(p.id)}/complete"><input type="hidden" name="token" value="${esc(p.checkoutToken)}">
<button class="ok" name="outcome" value="approve">ادفع (موافقة تجريبية) · Approve</button>
<button class="no" name="outcome" value="decline">رفض البطاقة (تجربة) · Decline</button>
<button class="cancel" name="outcome" value="cancel">إلغاء والعودة · Cancel</button></form>
<p class="muted">لا تُدخل بيانات بطاقة حقيقية. This page simulates a payment provider for testing.</p>`))
  })
  .post('/checkout/:id/complete', async (c) => {
    const form = await c.req.parseBody()
    const p = await loadAttempt(c.req.param('id'), String(form.token ?? ''))
    const outcome = String(form.outcome ?? '')
    if (outcome === 'approve' || outcome === 'decline') {
      // Exactly what a real gateway does: a signed webhook. It goes through the same verification path.
      const event = outcome === 'approve'
        ? { id: `evt_${randomToken(10)}`, type: 'payment.succeeded', paymentId: p.id, amount: p.amount, providerRef: `sbx_${randomToken(10)}` }
        : { id: `evt_${randomToken(10)}`, type: 'payment.failed', paymentId: p.id, amount: p.amount, reason: 'card_declined' }
      const raw = JSON.stringify(event)
      const sig = signWebhook(raw)
      await processWebhook('sandbox', raw, (n) => (n.toLowerCase() === 'lamma-signature' ? sig : undefined))
    }
    const result = outcome === 'approve' ? 'succeeded' : outcome === 'decline' ? 'failed' : 'cancelled'
    if (p.returnUrl) {
      const u = p.returnUrl.includes('#') ? `${p.returnUrl}${encodeURIComponent(p.orderId)}?payment=${result}` : `${p.returnUrl}${p.returnUrl.includes('?') ? '&' : '?'}order=${encodeURIComponent(p.orderId)}&payment=${result}`
      return c.redirect(u, 303)
    }
    return c.html(page('LAMMA Sandbox', `<h1>${result === 'succeeded' ? 'تم الدفع (تجريبي)' : result === 'failed' ? 'تم رفض البطاقة (تجريبي)' : 'أُلغيت العملية'}</h1><p class="muted">Order ${esc(p.orderId)} — ${result}</p>`))
  })
