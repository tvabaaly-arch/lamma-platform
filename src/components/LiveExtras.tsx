/* Live-API storefront pieces: verified reviews, add-to-wishlist, notification bell, homepage CMS. */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useI18n } from '../lib/i18n'
import { useStore } from '../lib/store'
import { apiMode, request } from '../lib/api'
import { I } from './Icons'
import { useResource, useAction, send, fmtDate } from './console'

type L = { ar: string; en: string }

export function VerifiedReviews({ productId }: { productId: string }) {
  const { tx, lang } = useI18n()
  const r = useResource<{ count: number; average: number | null; items: { id: string; rating: number; body: string; author: string; merchantReply: string | null; createdAt: number }[] }>(`/products/${encodeURIComponent(productId)}/reviews`, [productId])
  if (!r.data) return <p className="text-sm text-ink/50">{tx('جارٍ تحميل التقييمات…', 'Loading reviews…')}</p>
  if (!r.data.count) return <p className="rounded-3xl bg-white p-5 text-sm text-ink/55 shadow-soft">{tx('لا توجد تقييمات موثّقة بعد — التقييم متاح لمن اشترى المنتج بعد التوصيل.', 'No verified reviews yet — buyers can review after delivery.')}</p>
  return (
    <div>
      <p className="mb-3 text-sm text-green"><span className="font-serif text-2xl">{r.data.average}</span> / 5 · {tx(`${r.data.count} تقييم موثّق`, `${r.data.count} verified reviews`)}</p>
      <ul className="space-y-4">{r.data.items.map((x) => (
        <li key={x.id} className="rounded-3xl bg-white p-5 shadow-soft">
          <div className="flex items-center justify-between"><span className="font-medium text-green">{x.author} <span className="text-xs text-gold-700">✓ {tx('مشترٍ موثّق', 'Verified buyer')}</span></span><span className="text-gold">{'★'.repeat(x.rating)}<span className="text-ink/15">{'★'.repeat(5 - x.rating)}</span></span></div>
          {x.body && <p className="mt-2 text-sm">{x.body}</p>}
          {x.merchantReply && <p className="mt-2 rounded-2xl bg-cream-50 px-3 py-2 text-xs text-cocoa">↳ {tx('رد المتجر', 'Store reply')}: {x.merchantReply}</p>}
          <p className="mt-2 text-[11px] text-ink/40">{fmtDate(x.createdAt, lang)}</p>
        </li>))}</ul>
    </div>
  )
}

export function AddToWishlist({ productId }: { productId: string }) {
  const { tx } = useI18n()
  const user = useStore((s) => s.user)
  const [open, setOpen] = useState(false)
  const lists = useResource<{ items: { id: string; name: string; products: string[] }[] }>(open && user ? '/me/wishlists' : null, [open])
  const { run } = useAction()
  if (!apiMode || !user || user.role !== 'customer') return null
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="text-sm text-cocoa underline underline-offset-4">{tx('أضف لقائمة أمنيات', 'Add to a wishlist')}</button>
      {open && <div className="absolute z-20 mt-2 w-64 rounded-2xl bg-white p-3 shadow-lift">
        {lists.data?.items.length ? lists.data.items.map((w) => (
          <button key={w.id} disabled={w.products.includes(productId)} onClick={() => run(() => send('PUT', `/me/wishlists/${w.id}/items/${productId}`), tx(`أضيف إلى «${w.name}»`, `Added to “${w.name}”`)).then(() => setOpen(false))}
            className="block w-full rounded-xl px-3 py-2 text-start text-sm text-green hover:bg-green/5 disabled:opacity-40">{w.name}{w.products.includes(productId) ? ' ✓' : ''}</button>
        )) : <Link to="/account?tab=wishlists" className="block px-3 py-2 text-sm text-green underline">{tx('أنشئ قائمة أولاً', 'Create a list first')}</Link>}
      </div>}
    </div>
  )
}

export function NotificationBell() {
  const { tx } = useI18n()
  const user = useStore((s) => s.user)
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    if (!apiMode || !user) return
    let alive = true
    const tick = () => request<{ unread: number }>('GET', '/me/notifications').then((r) => alive && setUnread(r.unread)).catch(() => {})
    tick()
    const h = setInterval(tick, 30_000)
    return () => { alive = false; clearInterval(h) }
  }, [user?.phone])
  if (!apiMode || !user) return null
  return (
    <Link to="/account?tab=notifications" className="relative grid h-10 w-10 place-items-center rounded-full text-green hover:bg-green/5" aria-label={tx(`الإشعارات${unread ? ` (${unread})` : ''}`, `Notifications${unread ? ` (${unread})` : ''}`)}>
      <I.clock size={19} />{unread > 0 && <span className="absolute end-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-blush px-1 text-[10px] text-white">{unread > 9 ? '9+' : unread}</span>}
    </Link>
  )
}

type Block = { id: number; kind: string; title: L; subtitle: L | null; imageUrl: string | null; link: string | null }
function useCms() {
  const [items, setItems] = useState<Block[] | null>(null)
  useEffect(() => { if (apiMode) request<{ items: Block[] }>('GET', '/cms').then((r) => setItems(r.items)).catch(() => setItems([])) }, [])
  return items
}

/** Announcement bar + campaign banners managed in the owner console (Homepage & banners). */
export function CmsHome() {
  const { l } = useI18n()
  const items = useCms()
  if (!apiMode || !items?.length) return null
  const ann = items.filter((b) => b.kind === 'announcement')
  const banners = items.filter((b) => b.kind === 'banner')
  return (
    <section className="mx-auto mt-6 max-w-[1440px] space-y-4 px-4 md:px-8" aria-label="campaigns">
      {ann.map((a) => (
        <Link key={a.id} to={a.link ?? '/shop'} className="flex items-center justify-center gap-2 rounded-full bg-gold-100 px-5 py-2.5 text-center text-sm text-cocoa hover:bg-gold-300/50"><I.sparkle size={15} />{l(a.title)}</Link>
      ))}
      {banners.length > 0 && <div className={`grid grid-cols-1 gap-4 ${banners.length > 1 ? 'md:grid-cols-2' : ''}`}>
        {banners.map((b) => (
          <Link key={b.id} to={b.link ?? '/shop'} className="group relative flex min-h-[140px] items-end overflow-hidden rounded-[28px] bg-green p-6 text-cream-50">
            {b.imageUrl && <img src={b.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-50 transition group-hover:scale-105" />}
            <div className="relative"><div className="font-display text-2xl font-semibold">{l(b.title)}</div>{b.subtitle && <div className="mt-1 text-sm text-cream/80">{l(b.subtitle)}</div>}</div>
            <I.arrow className="rtl-flip absolute end-6 top-6 rotate-180 text-gold" />
          </Link>
        ))}
      </div>}
    </section>
  )
}
