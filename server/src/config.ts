import { z } from 'zod'
import { existsSync } from 'node:fs'

// Load server/.env (or $ENV_FILE) for local runs. Real environment variables always win, and tests never read it.
const envFile = process.env.ENV_FILE ?? '.env'
if (process.env.NODE_ENV !== 'test' && existsSync(envFile)) {
  const before = { ...process.env }
  process.loadEnvFile(envFile)
  for (const [k, v] of Object.entries(before)) process.env[k] = v
}

const DEV_SECRET = 'lamma-development-secret-do-not-use-in-production'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8787),
  DATABASE_URL: z.string().default('postgres://lamma:lamma@localhost:5432/lamma_dev'),
  JWT_SECRET: z.string().min(32).default(DEV_SECRET),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().positive().default(30),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:4173,https://tvabaaly-arch.github.io'),
  PUBLIC_API_URL: z.string().url().default('http://localhost:8787'),
  /** Where the bundled product photos are served from. Defaults to this API's /static/. */
  ASSET_BASE_URL: z.string().url().optional(),
  STATIC_DIR: z.string().default('../public'),
  UPLOAD_DIR: z.string().default('./uploads'),
  SMS_PROVIDER: z.enum(['console']).default('console'),
  OTP_DEV_CODE: z.string().regex(/^\d{4}$/).optional().or(z.literal('').transform(() => undefined)),
  PAYMENT_PROVIDER: z.enum(['demo', 'sandbox']).default('demo'),
  SANDBOX_WEBHOOK_SECRET: z.string().min(16).default('lamma-sandbox-webhook-secret-dev'),
  UNPAID_ORDER_TTL_MIN: z.coerce.number().int().positive().default(30),
  /** Minimum seconds between sign-in codes for one phone (production: at least 30). */
  OTP_RESEND_SECONDS: z.coerce.number().int().min(1).default(30),
})

export type Config = z.infer<typeof schema>

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Invalid configuration — ${issues}`)
  }
  const c = parsed.data
  if (c.NODE_ENV === 'production') {
    if (c.JWT_SECRET === DEV_SECRET) throw new Error('JWT_SECRET must be set in production')
    if (c.OTP_DEV_CODE) throw new Error('OTP_DEV_CODE must not be set in production')
    if (c.OTP_RESEND_SECONDS < 30) throw new Error('OTP_RESEND_SECONDS must be at least 30 in production')
    if (c.PAYMENT_PROVIDER === 'demo') throw new Error('The demo payment provider is not allowed in production (use sandbox for staging, or a real provider)')
  }
  return c
}

export const config = loadConfig()
export const assetBase = () => (config.ASSET_BASE_URL ?? `${config.PUBLIC_API_URL}/static/`).replace(/\/?$/, '/')
