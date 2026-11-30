import { createHmac } from 'node:crypto'
import { config } from '../config'
import { randomToken, safeEqual } from '../lib/crypto'

/*
 * Payment gateway abstraction. LAMMA never sees card data: customers pay on the provider's hosted page
 * or SDK, and the provider confirms through a signed webhook.
 *
 *  demo     — development shortcut: POST /orders/:id/pay marks the order paid instantly. Not allowed in production.
 *  sandbox  — behaves like a real gateway: hosted checkout page (/sandbox/checkout/:paymentId) with test
 *             outcomes, then a signed webhook (HMAC-SHA256) to /api/v1/webhooks/payments/sandbox.
 *  (moyasar / hyperpay / tap — add here with their sandbox keys; same interface.)
 */
export type PaymentAction =
  | { kind: 'confirm'; method: 'POST'; path: string; note: string }
  | { kind: 'redirect'; url: string }

export type WebhookEvent = { id: string; type: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded'; paymentId: string; amount: number; providerRef?: string; reason?: string }

export interface PaymentProvider {
  readonly name: string
  readonly isTest: boolean
  start(p: { paymentId: string; orderId: string; amount: number; checkoutToken: string }): Promise<PaymentAction>
  refund(p: { providerRef: string | null; amount: number }): Promise<{ ok: true; ref: string } | { ok: false; reason: string }>
  /** Verify a webhook's signature and parse it. Returns null when the signature is invalid or stale. */
  parseWebhook(rawBody: string, headers: (name: string) => string | undefined): WebhookEvent | null
}

/* ---- signing (sandbox uses the same scheme real gateways use: timestamped HMAC) ---- */
const TOLERANCE_SEC = 300
export function signWebhook(rawBody: string, secret = config.SANDBOX_WEBHOOK_SECRET, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`
}
export function verifySignature(rawBody: string, header: string | undefined, secret: string) {
  if (!header) return false
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.trim().split('=') as [string, string]))
  const t = Number(parts.t)
  if (!t || !parts.v1 || Math.abs(Date.now() / 1000 - t) > TOLERANCE_SEC) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')
  return safeEqual(expected, parts.v1)
}

const demo: PaymentProvider = {
  name: 'demo',
  isTest: true,
  async start(p) {
    return { kind: 'confirm', method: 'POST', path: `/api/v1/orders/${p.orderId}/pay`, note: 'Demo payment — nothing is charged.' }
  },
  async refund() { return { ok: true, ref: `demo_refund_${randomToken(6)}` } },
  parseWebhook() { return null },
}

const sandbox: PaymentProvider = {
  name: 'sandbox',
  isTest: true,
  async start(p) {
    return { kind: 'redirect', url: `${config.PUBLIC_API_URL}/sandbox/checkout/${p.paymentId}?token=${p.checkoutToken}` }
  },
  async refund(p) {
    if (!p.providerRef) return { ok: false, reason: 'no provider reference' }
    return { ok: true, ref: `sbx_rf_${randomToken(8)}` }
  },
  parseWebhook(rawBody, headers) {
    if (!verifySignature(rawBody, headers('lamma-signature'), config.SANDBOX_WEBHOOK_SECRET)) return null
    try { return JSON.parse(rawBody) as WebhookEvent } catch { return null }
  },
}

export const providers: Record<string, PaymentProvider> = { demo, sandbox }
export let payments: PaymentProvider = providers[config.PAYMENT_PROVIDER]
/** Tests only: switch the active provider (ES module live binding updates every importer). */
export function useProviderForTests(name: keyof typeof providers) { payments = providers[name] }
