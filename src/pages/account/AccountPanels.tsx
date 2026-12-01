/* Customer account panels (live API): profile, addresses, wishlists, returns, notifications. */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CITIES, PRODUCTS, productById, type CityId } from '../../data/catalog'
import { useI18n } from '../../lib/i18n'
import { useStore } from '../../lib/store'
import { api } from '../../lib/api'
import { ProductArt } from '../../components/ProductArt'
import { Panel, Table, Td, Badge, Btn, Field, Loading, inputCls, useResource, useAction, send, fmtDate } from '../../components/console'

export function Profile() {
  const { tx } = useI18n()
  const user = useStore((s) => s.user)
  const { run, busy } = useAction()
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.email ?? '' })
  return (
    <Panel title={tx('بياناتي', 'My details')}>
      <div className="grid max-w-xl gap-3 sm:grid-cols-2">
        <Field label={tx('الاسم', 'Name')}><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={tx('البريد الإلكتروني (لتأكيد الطلبات)', 'Email (order confirmations)')}><input dir="ltr" className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={tx('رقم الجوال', 'Mobile')}><input dir="ltr" className={inputCls} value={user?.phone ?? ''} disabled /></Field>
      </div>
      <div className="mt-4"><Btn disabled={busy || f.name.trim().length < 2} onClick={() => run(async () => {
        await send('PATCH', '/me', { name: f.name.trim(), email: f.email.trim() || null })
        await api.auth.reload()
      }, tx('تم حفظ بياناتك', 'Details saved'))}>{tx('حفظ', 'Save')}</Btn></div>
    </Panel>
  )
}

export function Addresses() {
  const { tx, l } = useI18n()
  const list = useResource<{ items: any[] }>('/me/addresses')
  const { run, busy } = useAction()
  const [f, setF] = useState({ label: tx('البيت', 'Home'), name: '', phone: '', city: 'riyadh' as CityId, district: '', address: '' })
  return (
    <>
      <Panel title={tx('عناويني', 'My addresses')}>
        {!list.data ? <Loading error={list.error} /> : list.data.items.length === 0 ? <p className="text-sm text-ink/50">{tx('لا توجد عناوين محفوظة بعد.', 'No saved addresses yet.')}</p> : (
          <ul className="grid gap-3 sm:grid-cols-2">{list.data.items.map((a) => (
            <li key={a.id} className="rounded-2xl bg-cream-50 p-4 text-sm">
              <div className="flex items-center justify-between"><Badge tone="green">{a.label}</Badge>
                <Btn small variant="ghost" disabled={busy} onClick={() => run(() => send('DELETE', `/me/addresses/${a.id}`), tx('حُذف العنوان', 'Address removed')).then(list.reload)}>{tx('حذف', 'Delete')}</Btn></div>
              <div className="mt-2 font-medium text-green">{a.name} · <span dir="ltr">{a.phone}</span></div>
              <div className="text-ink/60">{l(CITIES.find((c) => c.id === a.city)!.name)}، {a.district}{a.address ? ` — ${a.address}` : ''}</div>
            </li>))}</ul>
        )}
      </Panel>
      <Panel title={tx('إضافة عنوان', 'Add an address')}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tx('التسمية', 'Label')}><input className={inputCls} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
          <Field label={tx('اسم المستلم', 'Recipient name')}><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={tx('الجوال', 'Mobile')}><input dir="ltr" className={inputCls} placeholder="05XXXXXXXX" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></Field>
          <Field label={tx('المدينة', 'City')}><select className={inputCls} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value as CityId })}>{CITIES.map((c) => <option key={c.id} value={c.id}>{l(c.name)}</option>)}</select></Field>
          <Field label={tx('الحي', 'District')}><input className={inputCls} value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></Field>
          <Field label={tx('تفاصيل العنوان', 'Address details')}><input className={inputCls} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        </div>
        <div className="mt-3"><Btn disabled={busy || f.name.trim().length < 2 || !/^05\d{8}$/.test(f.phone) || f.district.trim().length < 2} onClick={() => run(() => send('POST', '/me/addresses', f), tx('حُفظ العنوان', 'Address saved')).then((ok) => { if (ok) { setF({ ...f, name: '', phone: '', district: '', address: '' }); void list.reload() } })}>{tx('حفظ العنوان', 'Save address')}</Btn></div>
      </Panel>
    </>
  )
}

export function Wishlists() {
  const { tx, l } = useI18n()
  const list = useResource<{ items: any[] }>('/me/wishlists')
  const { run, busy } = useAction()
  const toast = useStore((s) => s.showToast)
  const [name, setName] = useState('')
  const [adding, setAdding] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const shareUrl = (t: string) => `${location.origin}${location.pathname}#/wishlist/${t}`
  return (
    <>
      <Panel title={tx('قوائم الأمنيات', 'Wishlists')} action={<div className="flex gap-2"><input className={`${inputCls} w-52`} placeholder={tx('اسم القائمة: عيد ميلاد ليان', 'List name: Layan’s birthday')} value={name} onChange={(e) => setName(e.target.value)} />
        <Btn disabled={busy || name.trim().length < 2} onClick={() => run(() => send('POST', '/me/wishlists', { name: name.trim(), isPublic: true }), tx('أُنشئت القائمة', 'List created')).then((ok) => { if (ok) { setName(''); void list.reload() } })}>{tx('إنشاء', 'Create')}</Btn></div>}>
        {!list.data ? <Loading error={list.error} /> : list.data.items.length === 0 ? <p className="text-sm text-ink/50">{tx('أنشئ قائمة وشاركها مع الأهل والأصدقاء ليعرفوا ما تتمناه.', 'Create a list and share it so family and friends know what you’d love.')}</p> : (
          <div className="space-y-4">{list.data.items.map((w) => (
            <div key={w.id} className="rounded-2xl bg-cream-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium text-green">{w.name} <span className="text-xs text-ink/45">· {w.products.length} {tx('منتج', 'items')}</span></div>
                <div className="flex gap-2">
                  {w.isPublic && <Btn small variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(shareUrl(w.shareToken)) } catch { /* ignore */ } toast(tx('نُسخ رابط المشاركة', 'Share link copied')) }}>{tx('نسخ رابط المشاركة', 'Copy share link')}</Btn>}
                  <Btn small variant="ghost" onClick={() => run(() => send('PATCH', `/me/wishlists/${w.id}`, { isPublic: !w.isPublic }), w.isPublic ? tx('أصبحت خاصة', 'Now private') : tx('أصبحت قابلة للمشاركة', 'Now shareable')).then(list.reload)}>{w.isPublic ? tx('اجعلها خاصة', 'Make private') : tx('اجعلها عامة', 'Make shareable')}</Btn>
                  <Btn small onClick={() => setAdding(adding === w.id ? null : w.id)}>{tx('إضافة منتجات', 'Add products')}</Btn>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-3">{w.products.map((pid: string) => { const p = productById(pid); return p ? (
                <div key={pid} className="w-28 text-xs"><Link to={`/product/${pid}`} className="block aspect-[4/5] overflow-hidden rounded-xl"><ProductArt art={p.art} className="h-full w-full" /></Link>
                  <div className="mt-1 line-clamp-1 text-green">{l(p.name)}</div><button className="text-ink/45 underline" onClick={() => run(() => send('DELETE', `/me/wishlists/${w.id}/items/${pid}`)).then(list.reload)}>{tx('إزالة', 'Remove')}</button></div>) : null })}</div>
              {adding === w.id && <div className="mt-3 rounded-2xl bg-white p-3">
                <input className={inputCls} placeholder={tx('ابحث في المنتجات…', 'Search products…')} value={q} onChange={(e) => setQ(e.target.value)} />
                <ul className="mt-2 max-h-56 overflow-y-auto">{PRODUCTS.filter((p) => !w.products.includes(p.id) && (!q || (l(p.name)).includes(q))).slice(0, 12).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 border-b border-green/5 py-1.5 text-sm"><span>{l(p.name)}</span><Btn small variant="outline" onClick={() => run(() => send('PUT', `/me/wishlists/${w.id}/items/${p.id}`), tx('أضيف للقائمة', 'Added')).then(list.reload)}>+</Btn></li>))}</ul>
              </div>}
            </div>))}</div>
        )}
      </Panel>
    </>
  )
}

export function MyReturns() {
  const { tx, money, lang } = useI18n()
  const list = useResource<{ items: any[] }>('/me/returns')
  const label = (s: string) => ({ requested: tx('قيد المراجعة', 'Under review'), approved: tx('مقبول', 'Approved'), refunded: tx('تم الاسترداد', 'Refunded'), rejected: tx('مرفوض', 'Not accepted') } as Record<string, string>)[s] ?? s
  return (
    <Panel title={tx('طلبات الإرجاع', 'My returns')}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('الطلب', 'Order'), tx('السبب', 'Reason'), tx('المبلغ', 'Amount'), tx('الحالة', 'Status'), tx('ملاحظة المتجر', 'Store note')]} empty={tx('لا توجد طلبات إرجاع. يمكنك طلب الإرجاع من صفحة الطلب بعد التوصيل.', 'No returns. You can request one from the order page after delivery.')}>
          {list.data.items.map((r) => <tr key={r.id}><Td><Link to={`/order/${r.orderId}`} dir="ltr" className="text-green underline">{r.orderId}</Link><div className="text-xs text-ink/45">{fmtDate(r.createdAt, lang)}</div></Td><Td>{r.reason}</Td><Td>{money(r.amount)}</Td>
            <Td><Badge tone={r.status === 'refunded' ? 'green' : r.status === 'rejected' ? 'grey' : 'gold'}>{label(r.status)}</Badge></Td><Td className="text-xs">{r.resolutionNote ?? '—'}</Td></tr>)}
        </Table>
      )}
    </Panel>
  )
}

export function Notifications() {
  const { tx, l, lang } = useI18n()
  const list = useResource<{ unread: number; items: any[] }>('/me/notifications')
  const { run } = useAction()
  const nav = useNavigate()
  return (
    <Panel title={tx('الإشعارات', 'Notifications')} action={!!list.data?.unread && <Btn small variant="outline" onClick={() => run(() => send('POST', '/me/notifications/read', {})).then(list.reload)}>{tx('تحديد الكل كمقروء', 'Mark all read')}</Btn>}>
      {!list.data ? <Loading error={list.error} /> : list.data.items.length === 0 ? <p className="text-sm text-ink/50">{tx('لا توجد إشعارات بعد.', 'No notifications yet.')}</p> : (
        <ul className="divide-y divide-green/5">{list.data.items.map((n) => (
          <li key={n.id}><button className="flex w-full items-start gap-3 py-3 text-start" onClick={() => { void send('POST', '/me/notifications/read', { ids: [n.id] }); if (n.link) nav(n.link) }}>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-blush'}`} />
            <span className="flex-1"><span className="block font-medium text-green">{l(n.title)}</span>{n.body && <span className="block text-sm text-ink/55">{l(n.body)}</span>}</span>
            <span className="shrink-0 text-xs text-ink/40">{fmtDate(n.createdAt, lang)}</span></button></li>))}</ul>
      )}
    </Panel>
  )
}
