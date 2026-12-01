/*
 * Small UI kit for the live-API dashboards (owner console, store operations, account panels).
 * Brand tokens only; RTL-first; every list loads from the API through useResource().
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { request, ApiError } from '../lib/api'
import { useStore } from '../lib/store'
import { useI18n } from '../lib/i18n'
import { cx } from './ui'

/* ---------- data ---------- */
export function useResource<T>(path: string | null, deps: unknown[] = [], merchantId?: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(false)
  const load = useCallback(async () => {
    if (!path) return
    setLoading(true)
    try { setData(await request<T>('GET', path, { merchantId })); setError(null) } catch (e) { setError(e as ApiError) } finally { setLoading(false) }
  }, [path, merchantId, ...deps])
  useEffect(() => { void load() }, [load])
  return { data, error, loading, reload: load }
}

/** Run an API action with a toast on success or error. Returns true when it worked. */
export function useAction() {
  const toast = useStore((s) => s.showToast)
  const { lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true)
    try { await fn(); if (ok) toast(ok); return true } catch (e) { toast(e instanceof ApiError ? e.text(lang) : String(e)); return false } finally { setBusy(false) }
  }, [lang, toast])
  return { run, busy }
}

export const send = <T = unknown>(method: string, path: string, body?: unknown, merchantId?: string) => request<T>(method, path, { body: body ?? {}, merchantId })

/* ---------- layout ---------- */
export type NavItem = { id: string; label: string; badge?: number }
export function ConsoleShell({ title, subtitle, nav, active, onNav, actions, children }: { title: ReactNode; subtitle?: ReactNode; nav: NavItem[]; active: string; onNav: (id: string) => void; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-24 pt-6 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><div className="text-[13px] text-ink/50">{subtitle}</div><h1 className="font-display text-2xl font-semibold text-green md:text-3xl">{title}</h1></div>
        {actions}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible" aria-label="sections">
          {nav.map((n) => (
            <button key={n.id} onClick={() => onNav(n.id)} aria-current={active === n.id ? 'page' : undefined}
              className={cx('flex shrink-0 items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-start text-[15px] transition', active === n.id ? 'bg-green text-cream-50' : 'text-green hover:bg-green/5')}>
              <span>{n.label}</span>
              {!!n.badge && <span className={cx('grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px]', active === n.id ? 'bg-gold text-green-950' : 'bg-blush text-white')}>{n.badge}</span>}
            </button>
          ))}
        </nav>
        <div className="min-w-0 space-y-6">{children}</div>
      </div>
    </div>
  )
}

export function Panel({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-[26px] bg-white p-5 shadow-soft md:p-6', className)}>
      {(title || action) && <div className="mb-4 flex flex-wrap items-center justify-between gap-3">{title && <h2 className="font-display text-lg font-semibold text-green">{title}</h2>}{action}</div>}
      {children}
    </section>
  )
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return <div className="rounded-[22px] bg-white p-4 shadow-soft"><div className="text-[13px] text-ink/55">{label}</div><div className="tabular mt-1 font-display text-2xl font-semibold text-green">{value}</div>{hint && <div className="mt-0.5 text-xs text-ink/50">{hint}</div>}</div>
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: string }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : !!children
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead><tr className="border-b border-green/10 text-xs text-ink/50">{head.map((h, i) => <th key={i} className="p-3 text-start font-medium">{h}</th>)}</tr></thead>
        <tbody>{hasRows ? children : <tr><td colSpan={head.length} className="p-6 text-center text-ink/45">{empty ?? '—'}</td></tr>}</tbody>
      </table>
    </div>
  )
}
export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => <td className={cx('border-b border-green/5 p-3 align-middle', className)}>{children}</td>

const TONES: Record<string, string> = {
  green: 'bg-green/10 text-green', gold: 'bg-gold/20 text-cocoa', coral: 'bg-blush-100 text-blush-700', grey: 'bg-ink/5 text-ink/60', solid: 'bg-green text-cream-50',
}
export function Badge({ tone = 'grey', children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', TONES[tone])}>{children}</span>
}

export function Btn({ children, onClick, variant = 'primary', disabled, small, type = 'button' }: { children: ReactNode; onClick?: () => void; variant?: 'primary' | 'ghost' | 'danger' | 'outline'; disabled?: boolean; small?: boolean; type?: 'button' | 'submit' }) {
  const v = { primary: 'bg-green text-cream-50 hover:bg-green-900', ghost: 'text-green hover:bg-green/5', danger: 'bg-blush-100 text-blush-700 hover:bg-blush-300/40', outline: 'border border-green/20 text-green hover:border-green/50' }[variant]
  return <button type={type} onClick={onClick} disabled={disabled} className={cx('inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition disabled:opacity-40', small ? 'h-8 px-3 text-xs' : 'h-10 px-4 text-sm', v)}>{children}</button>
}

export const inputCls = 'h-11 w-full rounded-2xl border border-green/15 bg-white px-3.5 text-[15px] text-green outline-none transition focus:border-gold'
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="block"><span className="mb-1.5 block text-sm font-medium text-green">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-ink/45">{hint}</span>}</label>
}

export function Modal({ open, title, onClose, children, wide }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  // Portal: animated (transformed) page containers would otherwise trap the fixed overlay.
  return createPortal(
    <div className="fixed inset-0 z-[90] grid place-items-center bg-ink/40 p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div className={cx('max-h-[90vh] w-full overflow-y-auto rounded-[28px] bg-cream-50 p-5 shadow-lift md:p-7', wide ? 'max-w-3xl' : 'max-w-lg')} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between gap-3"><h3 className="font-display text-xl font-semibold text-green">{title}</h3><button onClick={onClose} aria-label="close" className="grid h-9 w-9 place-items-center rounded-full text-green hover:bg-green/5">✕</button></div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

export function Loading({ error }: { error?: ApiError | null }) {
  const { lang } = useI18n()
  return <p className="py-8 text-center text-sm text-ink/50" role="status">{error ? error.text(lang) : lang === 'ar' ? 'جارٍ التحميل…' : 'Loading…'}</p>
}

/** Bilingual name/description editor pair. */
export function LField({ label, value, onChange, textarea }: { label: string; value: { ar: string; en: string }; onChange: (v: { ar: string; en: string }) => void; textarea?: boolean }) {
  const C = textarea ? 'textarea' : 'input'
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={`${label} (عربي)`}><C dir="rtl" value={value.ar} onChange={(e) => onChange({ ...value, ar: e.target.value })} className={cx(inputCls, textarea && 'h-24 py-2')} /></Field>
      <Field label={`${label} (English)`}><C dir="ltr" value={value.en} onChange={(e) => onChange({ ...value, en: e.target.value })} className={cx(inputCls, textarea && 'h-24 py-2')} /></Field>
    </div>
  )
}

export const fmtDate = (ms: number | null | undefined, lang: 'ar' | 'en') =>
  ms ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ms)) : '—'
