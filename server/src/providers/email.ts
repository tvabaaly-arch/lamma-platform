import { config } from '../config'
import type { Email } from '../emails/templates'

/** Email delivery. The console provider logs instead of sending; add SES / SendGrid / Postmark here later. */
export interface EmailProvider {
  readonly name: string
  send(to: string, email: Email): Promise<void>
}

export const sentInMemory: { to: string; email: Email }[] = []

const consoleProvider: EmailProvider = {
  name: 'console',
  async send(to, email) {
    if (config.NODE_ENV === 'test') { sentInMemory.push({ to, email }); return }
    console.log(`[email:console] to=${to.replace(/(.).+(@.+)/, '$1•••$2')} subject="${email.subject}"`)
  },
}

export const emailProvider: EmailProvider = consoleProvider

/** Fire-and-forget: a failed email never breaks an order flow. */
export function sendEmail(to: string | null | undefined, email: Email) {
  if (!to) return
  emailProvider.send(to, email).catch((e) => console.error('[email] failed', e))
}
