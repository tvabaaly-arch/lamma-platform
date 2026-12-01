/* Store operations (live API): catalogue editor, returns, reviews, coupons, team, finance, settings, support. */
import { useState } from 'react'
import { CATEGORIES, CITIES, OCCASIONS, RECIPIENTS, type L } from '../../data/catalog'
import { AGE_GROUPS } from '../../lib/ai'
import { useI18n } from '../../lib/i18n'
import { useStore } from '../../lib/store'
import { uploadImage, ApiError } from '../../lib/api'
import { bootstrapCatalog } from '../../lib/sync'
import { ProductArt } from '../../components/ProductArt'
import { SupportTickets } from '../../components/SupportTickets'
import { Panel, Stat, Table, Td, Badge, Btn, Field, Modal, Loading, LField, inputCls, useResource, useAction, send, fmtDate } from '../../components/console'
import { cx } from '../../components/ui'
import { Catalog, Chips, OnboardingChecklist } from './CatalogOps'

export const STORE_TABS = ['catalog', 'returns', 'reviews', 'promos', 'team', 'finance', 'settings', 'support'] as const
export type StoreTab = (typeof STORE_TABS)[number]

export function StoreOps({ tab, merchantId, onNav }: { tab: string; merchantId: string; onNav?: (tab: string) => void }) {
  const user = useStore((s) => s.user)
  const as = user?.role === 'admin' ? merchantId : undefined // admins act on a store via X-Merchant-Id
  switch (tab) {
    case 'catalog': return <Catalog as={as} onGo={onNav} />
    case 'returns': return <Returns as={as} />
    case 'reviews': return <Reviews as={as} />
    case 'promos': return <Promos as={as} />
    case 'team': return <Team as={as} />
    case 'finance': return <Finance as={as} />
    case 'settings': return <StoreSettings as={as} />
    case 'support': return <SupportTickets />
    default: return null
  }
}

/* ---------------- returns ---------------- */
function Returns({ as }: { as?: string }) {
  const { tx, money, lang } = useI18n()
  const list = useResource<{ items: any[] }>('/merchant/returns', [], as)
  const { run, busy } = useAction()
  return (
    <Panel title={tx('طلبات الإرجاع', 'Return requests')}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('الطلب', 'Order'), tx('السبب', 'Reason'), tx('المبلغ', 'Amount'), tx('الحالة', 'Status'), '']} empty={tx('لا توجد طلبات إرجاع', 'No return requests')}>
          {list.data.items.map((r) => (
            <tr key={r.id}>
              <Td><span dir="ltr" className="font-medium text-green">{r.orderId}</span><div className="text-xs text-ink/45">{fmtDate(r.createdAt, lang)}</div></Td>
              <Td><div>{r.reason}</div>{r.details && <div className="text-xs text-ink/50">{r.details}</div>}</Td><Td>{money(r.amount)}</Td>
              <Td><Badge tone={r.status === 'requested' ? 'coral' : r.status === 'rejected' ? 'grey' : 'green'}>{({ requested: tx('بانتظارك', 'Needs action'), refunded: tx('تم الاسترداد', 'Refunded'), approved: tx('مقبول', 'Approved'), rejected: tx('مرفوض', 'Rejected') } as Record<string, string>)[r.status]}</Badge></Td>
              <Td>{r.status === 'requested' && <div className="flex gap-2">
                <Btn small disabled={busy} onClick={() => run(() => send('POST', `/merchant/returns/${r.id}/resolve`, { decision: 'approve' }, as), tx('تم القبول والاسترداد للعميل', 'Approved — customer refunded')).then(list.reload)}>{tx('قبول واسترداد', 'Approve & refund')}</Btn>
                <Btn small variant="danger" disabled={busy} onClick={() => { const note = prompt(tx('سبب الرفض (يظهر للعميل)', 'Reason (shown to the customer)')); if (note) void run(() => send('POST', `/merchant/returns/${r.id}/resolve`, { decision: 'reject', note }, as), tx('تم الرفض', 'Rejected')).then(list.reload) }}>{tx('رفض', 'Reject')}</Btn></div>}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  )
}

/* ---------------- reviews ---------------- */
function Reviews({ as }: { as?: string }) {
  const { tx, l, lang } = useI18n()
  const list = useResource<{ items: any[] }>('/merchant/reviews', [], as)
  const { run, busy } = useAction()
  const products = useResource<{ items: any[] }>('/merchant/products', [], as)
  const name = (id: string) => { const p = products.data?.items.find((x) => x.id === id); return p ? l(p.name) : id }
  return (
    <Panel title={tx('تقييمات العملاء', 'Customer reviews')}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('المنتج', 'Product'), tx('التقييم', 'Rating'), tx('التعليق', 'Comment'), tx('ردّك', 'Your reply'), '']} empty={tx('لا توجد تقييمات بعد', 'No reviews yet')}>
          {list.data.items.map((r) => (
            <tr key={r.id}>
              <Td>{name(r.productId)}<div className="text-xs text-ink/45">{fmtDate(r.createdAt, lang)}</div></Td><Td className="text-gold-700">{'★'.repeat(r.rating)}</Td>
              <Td className="max-w-xs">{r.body || '—'}{r.status === 'hidden' && <Badge>{tx('مخفي', 'Hidden')}</Badge>}</Td><Td className="max-w-xs text-xs text-cocoa">{r.merchantReply ?? '—'}</Td>
              <Td><Btn small variant="outline" disabled={busy} onClick={() => { const reply = prompt(tx('ردّك على العميل', 'Your reply'), r.merchantReply ?? ''); if (reply) void run(() => send('POST', `/merchant/reviews/${r.id}/reply`, { reply }, as), tx('نُشر ردّك', 'Reply posted')).then(list.reload) }}>{tx('رد', 'Reply')}</Btn></Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  )
}

/* ---------------- coupons ---------------- */
function Promos({ as }: { as?: string }) {
  const { tx, num } = useI18n()
  const list = useResource<{ items: any[] }>('/merchant/promos', [], as)
  const { run, busy } = useAction()
  const [f, setF] = useState({ code: '', title: '', percent: '10', minSubtotal: '0', usageLimit: '', active: true })
  return (
    <>
      <Panel title={tx('حملة / كوبون للمتجر', 'Store campaign / coupon')}>
        <p className="mb-3 text-xs text-ink/50">{tx('كوبونات المتجر تُطبّق على منتجاتك فقط، وتُخصم قيمتها من مستحقاتك.', 'Store coupons apply to your products only; their value is deducted from your payout.')}</p>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Field label={tx('الكود', 'Code')}><input dir="ltr" className={inputCls} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
          <Field label={tx('اسم الحملة', 'Campaign name')}><input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="%"><input dir="ltr" className={inputCls} value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={tx('حد أدنى', 'Min order')}><input dir="ltr" className={inputCls} value={f.minSubtotal} onChange={(e) => setF({ ...f, minSubtotal: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
          <Field label={tx('عدد الاستخدام', 'Usage limit')}><input dir="ltr" className={inputCls} value={f.usageLimit} onChange={(e) => setF({ ...f, usageLimit: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={tx('مفعّل', 'Active')}><select className={inputCls} value={f.active ? '1' : '0'} onChange={(e) => setF({ ...f, active: e.target.value === '1' })}><option value="1">{tx('نعم', 'Yes')}</option><option value="0">{tx('لا', 'No')}</option></select></Field>
        </div>
        <div className="mt-3"><Btn disabled={busy || f.code.length < 3 || !Number(f.percent)} onClick={() => run(() => send('PUT', `/merchant/promos/${encodeURIComponent(f.code)}`, { title: f.title || undefined, percent: Number(f.percent), minSubtotal: Number(f.minSubtotal || 0), usageLimit: f.usageLimit ? Number(f.usageLimit) : null, active: f.active }, as), tx('تم حفظ الكوبون', 'Coupon saved')).then(list.reload)}>{tx('حفظ', 'Save')}</Btn></div>
      </Panel>
      <Panel title={tx('كوبونات المتجر', 'Store coupons')}>
        {!list.data ? <Loading error={list.error} /> : (
          <Table head={[tx('الكود', 'Code'), tx('الحملة', 'Campaign'), '%', tx('الاستخدام', 'Used'), tx('الحالة', 'Status'), '']} empty={tx('لا توجد كوبونات', 'No coupons yet')}>
            {list.data.items.map((p) => (
              <tr key={p.code}><Td><span dir="ltr" className="font-medium text-green">{p.code}</span></Td><Td>{p.title ?? '—'}</Td><Td>{p.percent}%</Td><Td>{num(p.usedCount)}{p.usageLimit ? ` / ${p.usageLimit}` : ''}</Td>
                <Td>{p.active ? <Badge tone="green">{tx('مفعّل', 'Active')}</Badge> : <Badge>{tx('متوقف', 'Off')}</Badge>}</Td>
                <Td><Btn small variant="outline" onClick={() => setF({ code: p.code, title: p.title ?? '', percent: String(p.percent), minSubtotal: String(p.minSubtotal), usageLimit: p.usageLimit ? String(p.usageLimit) : '', active: p.active })}>{tx('تعديل', 'Edit')}</Btn></Td></tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  )
}

/* ---------------- team ---------------- */
const ROLES = ['owner', 'manager', 'catalog', 'fulfilment', 'finance'] as const
function Team({ as }: { as?: string }) {
  const { tx, lang } = useI18n()
  const list = useResource<{ items: any[] }>('/merchant/staff', [], as)
  const { run, busy } = useAction()
  const [f, setF] = useState({ phone: '', name: '', role: 'fulfilment' })
  const roleName = (r: string) => ({ owner: tx('مالك', 'Owner'), manager: tx('مدير', 'Manager'), catalog: tx('محرر كتالوج', 'Catalogue editor'), fulfilment: tx('تجهيز الطلبات', 'Fulfilment'), finance: tx('مالية', 'Finance') } as Record<string, string>)[r] ?? r
  return (
    <>
      <Panel title={tx('فريق المتجر', 'Store team')}>
        {!list.data ? <Loading error={list.error} /> : (
          <Table head={[tx('الاسم', 'Name'), tx('الجوال', 'Mobile'), tx('الدور', 'Role'), tx('منذ', 'Since'), '']}>
            {list.data.items.map((u) => (
              <tr key={u.userId}><Td className="font-medium text-green">{u.name ?? '—'}</Td><Td><span dir="ltr">{u.phone}</span></Td>
                <Td><select aria-label="role" className="h-9 rounded-xl border border-green/15 px-2 text-sm" value={u.role} onChange={(e) => run(() => send('PATCH', `/merchant/staff/${u.userId}`, { role: e.target.value }, as), tx('تم تحديث الدور', 'Role updated')).then(list.reload)}>{ROLES.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}</select></Td>
                <Td className="text-xs">{fmtDate(u.createdAt, lang)}</Td>
                <Td><Btn small variant="danger" disabled={busy} onClick={() => { if (confirm(tx('إزالة من الفريق؟', 'Remove from the team?'))) void run(() => send('DELETE', `/merchant/staff/${u.userId}`, undefined, as), tx('أزيل من الفريق', 'Removed')).then(list.reload) }}>{tx('إزالة', 'Remove')}</Btn></Td></tr>
            ))}
          </Table>
        )}
      </Panel>
      <Panel title={tx('إضافة موظف', 'Add an employee')}>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_200px_auto] sm:items-end">
          <Field label={tx('رقم الجوال', 'Mobile')}><input dir="ltr" className={inputCls} placeholder="05XXXXXXXX" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></Field>
          <Field label={tx('الاسم', 'Name')}><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={tx('الدور', 'Role')}><select className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}</select></Field>
          <Btn disabled={busy || !/^05\d{8}$/.test(f.phone)} onClick={() => run(() => send('POST', '/merchant/staff', { phone: f.phone, name: f.name || undefined, role: f.role }, as), tx('أضيف للفريق — يسجّل الدخول برقمه', 'Added — they sign in with their number')).then((ok) => { if (ok) { setF({ phone: '', name: '', role: 'fulfilment' }); void list.reload() } })}>{tx('إضافة', 'Add')}</Btn>
        </div>
      </Panel>
    </>
  )
}

/* ---------------- finance ---------------- */
function Finance({ as }: { as?: string }) {
  const { tx, money, num, lang } = useI18n()
  const r = useResource<{ pending: any; settlements: any[] }>('/merchant/finance', [], as)
  if (!r.data) return <Loading error={r.error} />
  const p = r.data.pending
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label={tx('طلبات مكتملة غير مسوّاة', 'Delivered, unsettled')} value={num(p.orderCount)} />
        <Stat label={tx('المبيعات', 'Gross sales')} value={money(p.gross)} />
        <Stat label={tx('عمولة لمّة', 'LAMMA commission')} value={money(p.commission)} />
        <Stat label={tx('مستردات وكوبونات المتجر', 'Refunds & store coupons')} value={money(p.refunds)} />
        <Stat label={tx('المستحق لك', 'Owed to you')} value={money(p.net)} hint={tx('يُحوّل عند التسوية', 'Paid at settlement')} />
      </div>
      <Panel title={tx('كشوف التسوية', 'Settlement statements')}>
        <Table head={[tx('الفترة', 'Period'), tx('الطلبات', 'Orders'), tx('المبيعات', 'Gross'), tx('العمولة', 'Commission'), tx('الصافي', 'Net'), tx('الحالة', 'Status')]} empty={tx('لا توجد تسويات بعد', 'No settlements yet')}>
          {r.data.settlements.map((s) => (
            <tr key={s.id}><Td className="text-xs">{s.periodStart} → {s.periodEnd}</Td><Td>{num(s.orderCount)}</Td><Td>{money(s.gross)}</Td><Td>{money(s.commission)}</Td><Td className="font-medium text-green">{money(s.net)}</Td>
              <Td><Badge tone={s.status === 'paid' ? 'solid' : s.status === 'approved' ? 'green' : 'gold'}>{s.status === 'paid' ? tx('محوّلة', 'Paid') : s.status === 'approved' ? tx('معتمدة', 'Approved') : tx('قيد المراجعة', 'In review')}</Badge>{s.reference && <div className="text-xs text-ink/45" dir="ltr">{s.reference} · {fmtDate(s.paidAt, lang)}</div>}</Td></tr>
          ))}
        </Table>
      </Panel>
    </>
  )
}

/* ---------------- settings ---------------- */
function StoreSettings({ as }: { as?: string }) {
  const { tx, l } = useI18n()
  const r = useResource<{ merchant: any; myRole: string }>('/merchant/me', [], as)
  const { run, busy } = useAction()
  const [f, setF] = useState<any>(null)
  if (!r.data) return <Loading error={r.error} />
  const m = r.data.merchant
  const F = f ?? { tagline: m.tagline, about: m.about, prepTime: m.prepTime, cities: m.cities, contactPhone: m.contactPhone ?? '', contactEmail: m.contactEmail ?? '', logoUrl: m.logoUrl ?? null, iban: '' }
  const isOwner = r.data.myRole === 'owner' || r.data.myRole?.startsWith('admin')
  return (
    <Panel title={tx('إعدادات المتجر وصفحته', 'Store settings & storefront')} action={<Badge tone="gold">{tx('دورك', 'Your role')}: {r.data.myRole}</Badge>}>
      <div className="space-y-3">
        <LField label={tx('الشعار النصي', 'Tagline')} value={F.tagline} onChange={(v) => setF({ ...F, tagline: v })} />
        <LField label={tx('نبذة عن المتجر', 'About')} value={F.about} onChange={(v) => setF({ ...F, about: v })} textarea />
        <LField label={tx('مدة التجهيز المعتادة', 'Usual preparation time')} value={F.prepTime} onChange={(v) => setF({ ...F, prepTime: v })} />
        <Field label={tx('مدن التوصيل', 'Delivery cities')}><Chips options={CITIES} value={F.cities} onChange={(v) => setF({ ...F, cities: v })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx('جوال التواصل', 'Contact phone')}><input dir="ltr" className={inputCls} value={F.contactPhone} onChange={(e) => setF({ ...F, contactPhone: e.target.value })} /></Field>
          <Field label={tx('بريد التواصل (لإشعارات الطلبات)', 'Contact email (order alerts)')}><input dir="ltr" className={inputCls} value={F.contactEmail} onChange={(e) => setF({ ...F, contactEmail: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-[96px_1fr] sm:items-center">
          <div className="grid h-24 w-24 place-items-center overflow-hidden rounded-3xl bg-cream">{F.logoUrl ? <img src={F.logoUrl} alt="" className="h-full w-full object-cover" /> : <span className="font-display text-3xl text-green">{m.initials}</span>}</div>
          <div><label className="inline-block cursor-pointer rounded-full border border-green/20 px-4 py-1.5 text-xs text-green hover:border-green/50">{tx('رفع شعار المتجر', 'Upload store logo')}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={async (e) => { const file = e.target.files?.[0]; if (file) { try { setF({ ...F, logoUrl: await uploadImage(file, as) }) } catch { /* toast below */ } } }} /></label>
            <p className="mt-1 text-xs text-ink/45">{tx('مربع، ٥١٢×٥١٢ بكسل على الأقل', 'Square, at least 512×512 px')}</p></div>
        </div>
        <Field label={tx('حساب الإيداع (IBAN)', 'Payout account (IBAN)')} hint={m.iban ? tx(`الحالي: ${m.iban}${m.verified ? ' · موثّق' : ' · بانتظار التوثيق'} — تغييره يتطلب توثيقاً جديداً`, `Current: ${m.iban}${m.verified ? ' · verified' : ' · awaiting verification'} — changing it requires new verification`) : tx('مطلوب لتحويل المستحقات', 'Needed for payouts')}>
          <input dir="ltr" disabled={!isOwner} placeholder="SA00 0000 0000 0000 0000 0000" className={inputCls} value={F.iban} onChange={(e) => setF({ ...F, iban: e.target.value.toUpperCase() })} />
        </Field>
        <p className="text-xs text-ink/50">{m.verified ? <Badge tone="green">{tx('متجر موثّق', 'Verified store')}</Badge> : <Badge>{tx('غير موثّق بعد', 'Not verified yet')}</Badge>} {m.catalogTrusted && <Badge tone="gold">{tx('نشر بدون مراجعة', 'Publishes without review')}</Badge>}</p>
        <p className="text-xs text-ink/50">{tx(`العمولة: ${Math.round(m.commission * 100)}٪ · الحالة: ${m.status}`, `Commission: ${Math.round(m.commission * 100)}% · status: ${m.status}`)} · {l(m.name)}</p>
        <Btn disabled={busy || !F.cities.length} onClick={() => run(() => send('PATCH', '/merchant/me', { tagline: F.tagline, about: F.about, prepTime: F.prepTime, cities: F.cities, contactPhone: F.contactPhone, ...(F.contactEmail ? { contactEmail: F.contactEmail } : {}), ...(F.logoUrl !== (m.logoUrl ?? null) ? { logoUrl: F.logoUrl } : {}), ...(F.iban.trim() ? { iban: F.iban } : {}) }, as), tx('تم حفظ إعدادات المتجر', 'Store settings saved')).then(async (ok) => { if (ok) setF(null); await r.reload(); await bootstrapCatalog() })}>{tx('حفظ', 'Save')}</Btn>
      </div>
    </Panel>
  )
}
