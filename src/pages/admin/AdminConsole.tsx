/* Platform owner console (live API). Every action persists to PostgreSQL and is audited server-side. */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { MERCHANTS, MERCHANT_ARCHIVE, CITIES, productById } from '../../data/catalog'
import { useI18n } from '../../lib/i18n'
import { refreshData, bootstrapCatalog } from '../../lib/sync'
import { STATUS_LABEL } from '../Order'
import { ProductArt } from '../../components/ProductArt'
import { ListingReview, StoreCatalogs, NewCategory, ApplicationReview, CatalogRulesPanel } from './CatalogAdmin'
import { ConsoleShell, Panel, Stat, Table, Td, Badge, Btn, Field, Modal, Loading, LField, inputCls, useResource, useAction, send, fmtDate } from '../../components/console'

type L = { ar: string; en: string }
const storeName = (id: string, l: (x: L) => string) => { const m = [...MERCHANTS, ...MERCHANT_ARCHIVE].find((x) => x.id === id); return m ? l(m.name) : id }
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)

export default function AdminConsole() {
  const { tx } = useI18n()
  const [tab, setTab] = useState('overview')
  const counts = useResource<{ counts: { applications_pending: number; merchants_pending: number } }>('/admin/stats?days=30')
  const tickets = useResource<{ items: unknown[] }>('/admin/tickets?status=open')
  const returns = useResource<{ items: unknown[] }>('/admin/returns?status=requested')
  const queue = useResource<{ counts: { queue: number } }>('/admin/listings?status=queue')
  const nav = [
    { id: 'overview', label: tx('نظرة عامة', 'Overview') },
    { id: 'merchants', label: tx('المتاجر والطلبات', 'Stores & applications'), badge: (counts.data?.counts.applications_pending ?? 0) + (counts.data?.counts.merchants_pending ?? 0) },
    { id: 'customers', label: tx('العملاء', 'Customers') },
    { id: 'listings', label: tx('مراجعة المنتجات', 'Product review'), badge: queue.data?.counts.queue },
    { id: 'products', label: tx('المنتجات', 'Products') },
    { id: 'storecatalog', label: tx('كتالوج المتاجر', 'Store catalogues') },
    { id: 'categories', label: tx('الأقسام', 'Categories') },
    { id: 'orders', label: tx('الطلبات', 'Orders') },
    { id: 'finance', label: tx('العمولات والتسويات', 'Commissions & settlements') },
    { id: 'promos', label: tx('الكوبونات', 'Coupons') },
    { id: 'cms', label: tx('الواجهة والبنرات', 'Homepage & banners') },
    { id: 'support', label: tx('الدعم', 'Support'), badge: tickets.data?.items.length },
    { id: 'reviews', label: tx('التقييمات والإرجاع', 'Reviews & returns'), badge: returns.data?.items.length },
    { id: 'staff', label: tx('فريق الإدارة والصلاحيات', 'Staff & permissions') },
    { id: 'settings', label: tx('الإعدادات والذكاء', 'Settings & AI') },
    { id: 'audit', label: tx('سجل التدقيق', 'Audit log') },
  ]
  return (
    <ConsoleShell title={tx('لوحة المالك', 'Owner console')} subtitle={tx('لَمّة · إدارة المنصة', 'LAMMA · platform administration')} nav={nav} active={tab} onNav={setTab}>
      {tab === 'overview' && <Overview />}
      {tab === 'merchants' && <Merchants onChange={() => counts.reload()} />}
      {tab === 'customers' && <Customers />}
      {tab === 'listings' && <ListingReview onChange={() => queue.reload()} />}
      {tab === 'products' && <Products />}
      {tab === 'storecatalog' && <StoreCatalogs />}
      {tab === 'categories' && <Categories />}
      {tab === 'orders' && <Orders />}
      {tab === 'finance' && <Finance />}
      {tab === 'promos' && <Promos />}
      {tab === 'cms' && <Cms />}
      {tab === 'support' && <Support onChange={() => tickets.reload()} />}
      {tab === 'reviews' && <ReviewsReturns onChange={() => returns.reload()} />}
      {tab === 'staff' && <Staff />}
      {tab === 'settings' && <SettingsPanel />}
      {tab === 'audit' && <Audit />}
    </ConsoleShell>
  )
}

/* ---------------- overview ---------------- */
function Overview() {
  const { tx, money, num, l } = useI18n()
  const s = useResource<any>('/admin/stats?days=30')
  if (!s.data) return <Loading error={s.error} />
  const d = s.data
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={tx('قيمة الطلبات (٣٠ يوم)', 'GMV (30 days)')} value={money(d.gmv)} hint={tx(`${num(d.paidOrders)} طلب مدفوع`, `${num(d.paidOrders)} paid orders`)} />
        <Stat label={tx('عمولة المنصة', 'Platform commission')} value={money(d.commission)} hint={tx(`نسبة ${(d.takeRate * 100).toFixed(1)}٪`, `${(d.takeRate * 100).toFixed(1)}% take rate`)} />
        <Stat label={tx('العملاء', 'Customers')} value={num(d.counts.users)} hint={tx(`${num(d.customers)} اشتروا هذا الشهر`, `${num(d.customers)} bought this month`)} />
        <Stat label={tx('المتاجر النشطة', 'Live stores')} value={num(d.counts.merchants_active)} hint={tx(`${d.counts.applications_pending} طلب انضمام`, `${d.counts.applications_pending} applications`)} />
      </div>
      <Panel title={tx('حسب المتجر', 'By store')}>
        <Table head={[tx('المتجر', 'Store'), tx('الطلبات', 'Orders'), tx('المبيعات', 'Sales'), tx('العمولة', 'Commission')]} empty={tx('لا توجد مبيعات بعد', 'No sales yet')}>
          {d.byMerchant.map((m: any) => <tr key={m.merchantId}><Td>{storeName(m.merchantId, l)}</Td><Td>{num(m.orders)}</Td><Td>{money(m.gross)}</Td><Td>{money(m.commission)}</Td></tr>)}
        </Table>
      </Panel>
      <Panel title={tx('حسب المدينة', 'By city')}>
        <Table head={[tx('المدينة', 'City'), tx('الطلبات', 'Orders'), tx('القيمة', 'GMV')]}>
          {d.byCity.map((c: any) => <tr key={c.city}><Td>{l(CITIES.find((x) => x.id === c.city)?.name ?? { ar: c.city, en: c.city })}</Td><Td>{num(c.orders)}</Td><Td>{money(c.gmv)}</Td></tr>)}
        </Table>
      </Panel>
    </>
  )
}

/* ---------------- stores & applications ---------------- */
function Merchants({ onChange }: { onChange: () => void }) {
  const { tx, l, num, lang } = useI18n()
  const list = useResource<{ items: any[] }>('/admin/merchants')
  const apps = useResource<{ items: any[] }>('/admin/applications')
  const [reviewing, setReviewing] = useState<any | null>(null)
  const openApps = (apps.data?.items ?? []).filter((a) => a.status === 'pending' || a.status === 'needs_info')
  const { run, busy } = useAction()
  const [commission, setCommission] = useState<Record<string, string>>({})
  const after = async () => { await Promise.all([list.reload(), apps.reload(), bootstrapCatalog()]); onChange() }
  return (
    <>
      <Panel title={tx('طلبات الانضمام', 'Store applications')}>
        {!apps.data ? <Loading error={apps.error} /> : (
          <Table head={[tx('المتجر', 'Store'), tx('التواصل', 'Contact'), tx('الأقسام والمدن', 'Categories & cities'), tx('السجل التجاري', 'CR'), '']} empty={tx('لا توجد طلبات معلّقة', 'No pending applications')}>
            {openApps.map((a) => (
              <tr key={a.id}>
                <Td><div className="font-medium text-green">{a.storeNameAr}</div><div className="text-xs text-ink/50">{a.storeNameEn}</div></Td>
                <Td><div>{a.contactName}</div><div className="text-xs text-ink/50" dir="ltr">{a.phone}</div></Td>
                <Td className="text-xs">{a.categories.join('، ')}<br />{a.cities.join('، ')}</Td>
                <Td className="text-xs"><div>{a.crNumber ?? '—'}</div><div className="text-ink/45">{tx(`${a.documents?.length ?? 0} مستند`, `${a.documents?.length ?? 0} documents`)} · {tx('تحقق', 'checks')} {Object.values(a.verification ?? {}).filter(Boolean).length}/4</div></Td>
                <Td><div className="flex flex-wrap items-center gap-2">
                  {a.status === 'needs_info' && <Badge tone="coral">{tx('بانتظار المتقدم', 'Waiting on applicant')}</Badge>}
                  <Btn small disabled={busy} onClick={() => setReviewing(a)}>{tx('مراجعة واعتماد', 'Review & approve')}</Btn>
                </div></Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      <Modal open={!!reviewing} wide title={tx('مراجعة طلب متجر', 'Review store application')} onClose={() => setReviewing(null)}>
        {reviewing && <ApplicationReview app={reviewing} onDone={() => { setReviewing(null); void after() }} />}
      </Modal>
      <Panel title={tx('المتاجر', 'Stores')} action={<Btn small variant="outline" disabled={busy} onClick={() => { if (confirm(tx('إيقاف كل المتاجر المؤقتة (التجريبية)؟', 'Suspend all placeholder (demo) stores?'))) void run(() => send('POST', '/admin/merchants/bulk-status', { status: 'suspended', placeholdersOnly: true }), tx('تم إيقاف المتاجر المؤقتة', 'Placeholder stores suspended')).then(after) }}>{tx('إيقاف المتاجر المؤقتة', 'Suspend placeholders')}</Btn>}>
        {!list.data ? <Loading error={list.error} /> : (
          <Table head={[tx('المتجر', 'Store'), tx('الحالة', 'Status'), tx('المنتجات', 'Products'), tx('العمولة', 'Commission'), '']}>
            {list.data.items.map((m) => (
              <tr key={m.id}>
                <Td><div className="font-medium text-green">{l(m.name)} {m.verified && <span title={tx('موثّق', 'Verified')} className="text-xs text-gold-700">✓</span>}</div><div className="text-xs text-ink/50">{m.id}{m.isPlaceholder ? tx(' · مؤقت', ' · placeholder') : ''} · {fmtDate(m.createdAt, lang)}</div>
                  <label className="mt-1 flex items-center gap-1.5 text-[11px] text-ink/60"><input type="checkbox" checked={!!m.catalogTrusted} disabled={busy} onChange={(e) => void run(() => send('PATCH', `/admin/merchants/${m.id}`, { catalogTrusted: e.target.checked }), e.target.checked ? tx('المتجر موثوق — ينشر دون مراجعة', 'Trusted — publishes without review') : tx('منتجات المتجر تُراجع قبل النشر', 'Store products are reviewed again')).then(after)} /> {tx('متجر موثوق (نشر دون مراجعة)', 'Trusted (no product review)')}</label></Td>
                <Td><Badge tone={m.status === 'active' ? 'green' : m.status === 'pending' ? 'gold' : 'coral'}>{m.status === 'active' ? tx('نشط', 'Active') : m.status === 'pending' ? tx('بانتظار الاعتماد', 'Pending') : tx('موقوف', 'Suspended')}</Badge></Td>
                <Td>{num(m.productCount)}</Td>
                <Td><div className="flex items-center gap-1"><input aria-label="commission %" className="h-8 w-16 rounded-xl border border-green/15 px-2 text-sm" dir="ltr" value={commission[m.id] ?? String(Math.round(m.commission * 100))} onChange={(e) => setCommission({ ...commission, [m.id]: e.target.value.replace(/[^\d.]/g, '') })} />%
                  {commission[m.id] !== undefined && <Btn small variant="ghost" onClick={() => run(() => send('PATCH', `/admin/merchants/${m.id}`, { commission: Number(commission[m.id]) / 100 }), tx('تم تحديث العمولة', 'Commission updated')).then(after)}>{tx('حفظ', 'Save')}</Btn>}</div></Td>
                <Td><div className="flex gap-2">
                  {m.status !== 'active' && <Btn small disabled={busy} onClick={() => run(() => send('PATCH', `/admin/merchants/${m.id}`, { status: 'active' }), tx('تم التفعيل', 'Activated')).then(after)}>{m.status === 'pending' ? tx('اعتماد', 'Approve') : tx('إعادة تفعيل', 'Reactivate')}</Btn>}
                  {m.status === 'active' && <Btn small variant="danger" disabled={busy} onClick={() => run(() => send('PATCH', `/admin/merchants/${m.id}`, { status: 'suspended' }), tx('تم الإيقاف', 'Suspended')).then(after)}>{tx('إيقاف', 'Suspend')}</Btn>}
                  <Link to={`/merchant/${m.id}`} className="self-center text-xs text-cocoa underline">{tx('المتجر', 'Storefront')}</Link>
                </div></Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  )
}

/* ---------------- customers ---------------- */
function Customers() {
  const { tx, money, num, lang } = useI18n()
  const [q, setQ] = useState('')
  const list = useResource<{ items: any[] }>(`/admin/customers?q=${encodeURIComponent(q)}`, [q])
  const { run, busy } = useAction()
  return (
    <Panel title={tx('العملاء', 'Customers')} action={<input className={`${inputCls} max-w-xs`} placeholder={tx('بحث بالاسم أو الجوال', 'Search name or mobile')} value={q} onChange={(e) => setQ(e.target.value)} />}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('العميل', 'Customer'), tx('الطلبات', 'Orders'), tx('الإنفاق', 'Spend'), tx('آخر دخول', 'Last sign-in'), tx('الحالة', 'Status'), '']} empty={tx('لا يوجد عملاء', 'No customers')}>
          {list.data.items.map((c) => (
            <tr key={c.id}>
              <Td><div className="font-medium text-green">{c.name ?? '—'}</div><div className="text-xs text-ink/50" dir="ltr">{c.phone}</div></Td>
              <Td>{num(c.orders)}</Td><Td>{money(c.spend)}</Td><Td className="text-xs">{fmtDate(c.lastLoginAt, lang)}</Td>
              <Td>{c.blocked ? <Badge tone="coral">{tx('موقوف', 'Suspended')}</Badge> : <Badge tone="green">{tx('نشط', 'Active')}</Badge>}</Td>
              <Td>{c.blocked
                ? <Btn small variant="outline" disabled={busy} onClick={() => run(() => send('POST', `/admin/users/${c.id}/unblock`), tx('تمت إعادة التفعيل', 'Restored')).then(list.reload)}>{tx('إعادة تفعيل', 'Restore')}</Btn>
                : <Btn small variant="danger" disabled={busy} onClick={() => { const reason = prompt(tx('سبب الإيقاف', 'Reason for suspending')); if (reason) void run(() => send('POST', `/admin/users/${c.id}/block`, { reason }), tx('تم إيقاف الحساب', 'Account suspended')).then(list.reload) }}>{tx('إيقاف', 'Suspend')}</Btn>}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  )
}

/* ---------------- products ---------------- */
function Products() {
  const { tx, l, money, num } = useI18n()
  const [state, setState] = useState('')
  const [q, setQ] = useState('')
  const list = useResource<{ items: any[] }>(`/admin/products?state=${state}&q=${encodeURIComponent(q)}`.replace('state=&', ''), [state, q])
  const { run, busy } = useAction()
  const after = async () => { await list.reload(); await bootstrapCatalog() }
  return (
    <Panel title={tx('المنتجات', 'Products')} action={<div className="flex gap-2">
      <input className={`${inputCls} w-48`} placeholder={tx('بحث', 'Search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <select className={`${inputCls} w-36`} value={state} onChange={(e) => setState(e.target.value)} aria-label="state">
        <option value="">{tx('الكل', 'All')}</option><option value="live">{tx('معروض', 'Live')}</option><option value="inactive">{tx('مخفي من المتجر', 'Off by store')}</option><option value="blocked">{tx('محجوب', 'Blocked')}</option>
      </select></div>}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('المنتج', 'Product'), tx('المتجر', 'Store'), tx('السعر', 'Price'), tx('المخزون', 'Stock'), tx('الحالة', 'Status'), '']} empty={tx('لا توجد منتجات', 'No products')}>
          {list.data.items.map((p) => (
            <tr key={p.id}>
              <Td><div className="flex items-center gap-3"><div className="h-12 w-10 shrink-0 overflow-hidden rounded-lg"><ProductArt art={p.art} className="h-full w-full" /></div><div><div className="font-medium text-green">{l(p.name)}</div><div className="text-xs text-ink/45">{p.id}</div></div></div></Td>
              <Td>{storeName(p.merchantId, l)}</Td><Td>{money(p.price)}</Td><Td>{num(p.stock)}</Td>
              <Td>{p.blocked ? <Badge tone="coral">{tx('محجوب', 'Blocked')}</Badge> : p.active ? <Badge tone="green">{tx('معروض', 'Live')}</Badge> : <Badge>{tx('مخفي', 'Off')}</Badge>}{p.blockReason && <div className="mt-1 text-xs text-ink/45">{p.blockReason}</div>}</Td>
              <Td>{p.blocked
                ? <Btn small variant="outline" disabled={busy} onClick={() => run(() => send('POST', `/admin/products/${p.id}/unblock`), tx('أعيد عرض المنتج', 'Product restored')).then(after)}>{tx('رفع الحجب', 'Unblock')}</Btn>
                : <Btn small variant="danger" disabled={busy} onClick={() => { const reason = prompt(tx('سبب الحجب (يظهر للتاجر)', 'Reason (shown to the store)')); if (reason) void run(() => send('POST', `/admin/products/${p.id}/block`, { reason }), tx('تم حجب المنتج', 'Product blocked')).then(after) }}>{tx('حجب', 'Block')}</Btn>}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  )
}

/* ---------------- categories ---------------- */
function Categories() {
  const { tx, num } = useI18n()
  const list = useResource<{ items: any[] }>('/admin/categories')
  const { run, busy } = useAction()
  const [edit, setEdit] = useState<any | null>(null)
  const after = async () => { await list.reload(); await bootstrapCatalog() }
  return (
    <Panel title={tx('الأقسام', 'Categories')} action={<NewCategory onSaved={() => void after()} />}>
      <p className="mb-3 text-xs text-ink/50">{tx('يمكن إضافة أقسام جديدة وتعديل الأسماء والترتيب والإظهار. معرّف القسم لا يتغير بعد إنشائه.', 'Add new categories and edit names, order and visibility. A category id cannot change once created.')}</p>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('القسم', 'Category'), tx('المنتجات', 'Products'), tx('الترتيب', 'Order'), tx('الحالة', 'Status'), '']}>
          {list.data.items.map((c) => (
            <tr key={c.id}>
              <Td><div className="font-medium text-green">{c.nameAr}</div><div className="text-xs text-ink/50">{c.nameEn} · {c.id}</div></Td>
              <Td>{num(c.productCount)}</Td><Td>{c.sort}</Td>
              <Td>{c.active ? <Badge tone="green">{tx('ظاهر', 'Visible')}</Badge> : <Badge tone="coral">{tx('مخفي', 'Hidden')}</Badge>}</Td>
              <Td><div className="flex gap-2"><Btn small variant="outline" onClick={() => setEdit({ id: c.id, name: { ar: c.nameAr, en: c.nameEn }, blurb: { ar: c.blurbAr, en: c.blurbEn }, sort: c.sort })}>{tx('تعديل', 'Edit')}</Btn>
                <Btn small variant={c.active ? 'danger' : 'primary'} disabled={busy} onClick={() => run(() => send('PATCH', `/admin/categories/${c.id}`, { active: !c.active }), tx('تم التحديث', 'Updated')).then(after)}>{c.active ? tx('إخفاء', 'Hide') : tx('إظهار', 'Show')}</Btn></div></Td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!edit} title={tx('تعديل القسم', 'Edit category')} onClose={() => setEdit(null)}>
        {edit && <div className="space-y-3">
          <LField label={tx('الاسم', 'Name')} value={edit.name} onChange={(v) => setEdit({ ...edit, name: v })} />
          <LField label={tx('الوصف', 'Blurb')} value={edit.blurb} onChange={(v) => setEdit({ ...edit, blurb: v })} />
          <Field label={tx('الترتيب', 'Order')}><input type="number" className={inputCls} value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: Number(e.target.value) })} /></Field>
          <Btn disabled={busy} onClick={() => run(() => send('PATCH', `/admin/categories/${edit.id}`, { name: edit.name, blurb: edit.blurb, sort: edit.sort }), tx('تم الحفظ', 'Saved')).then((ok) => { if (ok) { setEdit(null); void after() } })}>{tx('حفظ', 'Save')}</Btn>
        </div>}
      </Modal>
    </Panel>
  )
}

/* ---------------- orders ---------------- */
const SUB_STATUSES = ['placed', 'accepted', 'preparing', 'ready', 'out', 'delivered', 'exception', 'rejected', 'cancelled'] as const
function Orders() {
  const { tx, l, money, lang } = useI18n()
  const [q, setQ] = useState('')
  const [payment, setPayment] = useState('')
  const list = useResource<{ items: any[] }>(`/admin/orders?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${payment ? `&payment=${payment}` : ''}`, [q, payment])
  const [open, setOpen] = useState<any | null>(null)
  return (
    <Panel title={tx('الطلبات', 'Orders')} action={<div className="flex gap-2">
      <input className={`${inputCls} w-44`} placeholder={tx('رقم الطلب أو المرسل', 'Order no. or sender')} value={q} onChange={(e) => setQ(e.target.value)} />
      <select className={`${inputCls} w-40`} value={payment} onChange={(e) => setPayment(e.target.value)} aria-label="payment">
        <option value="">{tx('كل حالات الدفع', 'All payments')}</option>
        {['paid', 'pending', 'partially_refunded', 'refunded', 'expired'].map((p) => <option key={p} value={p}>{p}</option>)}
      </select></div>}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('الطلب', 'Order'), tx('التاريخ', 'Date'), tx('المتاجر', 'Stores'), tx('الدفع', 'Payment'), tx('الإجمالي', 'Total'), tx('العمولة', 'Commission'), '']} empty={tx('لا توجد طلبات', 'No orders')}>
          {list.data.items.map((o) => {
            const commission = Object.values(o.sub as Record<string, any>).reduce((a, s) => a + (s.commission ?? 0), 0)
            return (
              <tr key={o.id}>
                <Td><span className="tabular font-medium text-green" dir="ltr">{o.id}</span><div className="text-xs text-ink/50">{l(STATUS_LABEL[o.status as keyof typeof STATUS_LABEL] ?? { ar: o.status, en: o.status })}</div></Td>
                <Td className="text-xs">{fmtDate(o.createdAt, lang)}</Td>
                <Td className="text-xs">{Object.keys(o.sub).map((m) => storeName(m, l)).join('، ')}</Td>
                <Td><Badge tone={o.paymentStatus === 'paid' ? 'green' : o.paymentStatus === 'pending' ? 'gold' : 'grey'}>{o.paymentStatus}</Badge></Td>
                <Td>{money(o.totals.total)}</Td><Td>{money(commission)}</Td>
                <Td><Btn small variant="outline" onClick={() => setOpen(o)}>{tx('إدارة', 'Manage')}</Btn></Td>
              </tr>
            )
          })}
        </Table>
      )}
      <Modal open={!!open} wide title={open ? `${tx('الطلب', 'Order')} ${open.id}` : ''} onClose={() => setOpen(null)}>
        {open && <OrderManager order={open} onDone={async () => { await list.reload(); setOpen(null) }} />}
      </Modal>
    </Panel>
  )
}
function OrderManager({ order, onDone }: { order: any; onDone: () => void }) {
  const { tx, l, money } = useI18n()
  const { run, busy } = useAction()
  const [refund, setRefund] = useState({ amount: '', reason: '' })
  return (
    <div className="space-y-5">
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div><div className="text-xs text-ink/50">{tx('المستلم', 'Recipient')}</div>{order.recipient.name} · <span dir="ltr">{order.recipient.phone}</span><br />{order.recipient.district}</div>
        <div><div className="text-xs text-ink/50">{tx('الإجمالي', 'Total')}</div>{money(order.totals.total)} · {tx('مسترد', 'refunded')} {money(order.refundedAmount ?? 0)} · <Badge>{order.paymentStatus}</Badge></div>
      </div>
      {Object.entries(order.sub as Record<string, any>).map(([mid, s]) => (
        <div key={mid} className="rounded-2xl bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-green">{storeName(mid, l)} <span className="text-xs text-ink/50">· {tx('عمولة', 'commission')} {money(s.commission ?? 0)}</span></div>
            <div className="flex items-center gap-2"><Badge tone="gold">{l(STATUS_LABEL[s.status as keyof typeof STATUS_LABEL])}</Badge>
              <select aria-label="override" className="h-8 rounded-xl border border-green/15 px-2 text-xs" defaultValue="" onChange={(e) => { const to = e.target.value; if (to && confirm(tx(`تغيير الحالة إلى ${to}؟`, `Set status to ${to}?`))) void run(() => send('POST', `/admin/orders/${order.id}/status`, { merchantId: mid, to, note: 'admin override' }), tx('تم التحديث', 'Updated')).then(() => { refreshData(); onDone() }) }}>
                <option value="">{tx('تجاوز الحالة…', 'Override…')}</option>{SUB_STATUSES.map((x) => <option key={x} value={x}>{l(STATUS_LABEL[x])}</option>)}
              </select></div>
          </div>
          <ul className="mt-2 text-xs text-ink/60">{order.lines.filter((ln: any) => ln.merchant === mid).map((ln: any) => <li key={ln.key}>{l(ln.name)} × {ln.qty} · {money(ln.unit * ln.qty)}</li>)}</ul>
        </div>
      ))}
      <div className="rounded-2xl bg-white p-4">
        <div className="mb-2 font-medium text-green">{tx('استرداد', 'Refund')}</div>
        <div className="grid gap-2 sm:grid-cols-[120px_1fr_auto]">
          <input className={inputCls} dir="ltr" placeholder={tx('المبلغ (فارغ = الكل)', 'Amount (empty = all)')} value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value.replace(/[^\d.]/g, '') })} />
          <input className={inputCls} placeholder={tx('السبب', 'Reason')} value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.target.value })} />
          <Btn disabled={busy || refund.reason.trim().length < 3} onClick={() => run(() => send('POST', `/admin/orders/${order.id}/refunds`, { reason: refund.reason, ...(refund.amount ? { amount: Number(refund.amount) } : {}) }), tx('تم الاسترداد', 'Refunded')).then((ok) => ok && onDone())}>{tx('استرداد', 'Refund')}</Btn>
        </div>
      </div>
      {!order.cancelled && <Btn variant="danger" disabled={busy} onClick={() => { if (confirm(tx('إلغاء الطلب بالكامل واسترداد المتبقي؟', 'Cancel the whole order and refund the remainder?'))) void run(() => send('POST', `/admin/orders/${order.id}/cancel`), tx('أُلغي الطلب', 'Order cancelled')).then((ok) => ok && onDone()) }}>{tx('إلغاء الطلب', 'Cancel order')}</Btn>}
    </div>
  )
}

/* ---------------- finance ---------------- */
function Finance() {
  const { tx, l, money, num, lang } = useI18n()
  const sum = useResource<{ items: any[] }>('/admin/finance/summary')
  const st = useResource<{ items: any[] }>('/admin/settlements')
  const { run, busy } = useAction()
  const [form, setForm] = useState({ merchantId: '', until: today() })
  const pv = useResource<any>(form.merchantId ? `/admin/settlements/preview?merchant=${form.merchantId}&until=${form.until}` : null, [form.merchantId, form.until])
  const after = async () => { await Promise.all([sum.reload(), st.reload(), pv.reload()]) }
  return (
    <>
      <Panel title={tx('العمولات والمستحقات حسب المتجر', 'Commission & balances by store')}>
        {!sum.data ? <Loading error={sum.error} /> : (
          <Table head={[tx('المتجر', 'Store'), tx('عمولة مكتسبة', 'Commission earned'), tx('مستحق غير مسوّى', 'Unsettled net'), tx('طلبات مفتوحة', 'Open parts'), tx('محوّل', 'Paid out')]} empty={tx('لا توجد بيانات', 'No data')}>
            {sum.data.items.map((r) => <tr key={r.merchantId}><Td>{storeName(r.merchantId, l)}</Td><Td>{money(r.commissionEarned)}</Td><Td>{money(r.unsettledNet)} <span className="text-xs text-ink/45">({num(r.unsettledParts)})</span></Td><Td>{num(r.openParts)}</Td><Td>{money(r.paidOut)}</Td></tr>)}
          </Table>
        )}
      </Panel>
      <Panel title={tx('إنشاء تسوية', 'Create a settlement')}>
        <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
          <Field label={tx('المتجر', 'Store')}><select className={inputCls} value={form.merchantId} onChange={(e) => setForm({ ...form, merchantId: e.target.value })}><option value="">—</option>{[...MERCHANTS, ...MERCHANT_ARCHIVE].map((m) => <option key={m.id} value={m.id}>{l(m.name)}</option>)}</select></Field>
          <Field label={tx('حتى تاريخ', 'Up to')}><input type="date" className={inputCls} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} /></Field>
        </div>
        {pv.data && <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label={tx('الطلبات', 'Orders')} value={num(pv.data.orderCount)} /><Stat label={tx('المبيعات', 'Gross')} value={money(pv.data.gross)} /><Stat label={tx('العمولة', 'Commission')} value={money(pv.data.commission)} />
          <Stat label={tx('مستردات وخصومات المتجر', 'Refunds & store discounts')} value={money(pv.data.refunds)} /><Stat label={tx('الصافي للتحويل', 'Net payout')} value={money(pv.data.net)} />
        </div>}
        <div className="mt-4"><Btn disabled={busy || !pv.data?.parts} onClick={() => run(() => send('POST', '/admin/settlements', form), tx('أُنشئت التسوية', 'Settlement created')).then(after)}>{tx('إنشاء مسودة تسوية', 'Create draft settlement')}</Btn></div>
      </Panel>
      <Panel title={tx('التسويات', 'Settlements')}>
        {!st.data ? <Loading error={st.error} /> : (
          <Table head={[tx('المتجر', 'Store'), tx('الفترة', 'Period'), tx('الطلبات', 'Orders'), tx('الصافي', 'Net'), tx('الحالة', 'Status'), '']} empty={tx('لا توجد تسويات بعد', 'No settlements yet')}>
            {st.data.items.map((s) => (
              <tr key={s.id}>
                <Td>{storeName(s.merchantId, l)}</Td><Td className="text-xs" >{s.periodStart} → {s.periodEnd}</Td><Td>{num(s.orderCount)}</Td><Td>{money(s.net)}</Td>
                <Td><Badge tone={s.status === 'paid' ? 'solid' : s.status === 'approved' ? 'green' : 'gold'}>{s.status === 'paid' ? tx('محوّلة', 'Paid') : s.status === 'approved' ? tx('معتمدة', 'Approved') : tx('مسودة', 'Draft')}</Badge>{s.reference && <div className="text-xs text-ink/45" dir="ltr">{s.reference} · {fmtDate(s.paidAt, lang)}</div>}</Td>
                <Td>{s.status === 'draft' && <Btn small disabled={busy} onClick={() => run(() => send('POST', `/admin/settlements/${s.id}/approve`), tx('تم الاعتماد', 'Approved')).then(after)}>{tx('اعتماد', 'Approve')}</Btn>}
                  {s.status === 'approved' && <Btn small disabled={busy} onClick={() => { const reference = prompt(tx('مرجع التحويل البنكي', 'Bank transfer reference')); if (reference) void run(() => send('POST', `/admin/settlements/${s.id}/pay`, { reference }), tx('سُجّل التحويل', 'Payout recorded')).then(after) }}>{tx('تسجيل التحويل', 'Mark paid')}</Btn>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  )
}

/* ---------------- coupons ---------------- */
function Promos() {
  const { tx, l, money, num } = useI18n()
  const list = useResource<{ items: any[] }>('/admin/promos')
  const { run, busy } = useAction()
  const [f, setF] = useState({ code: '', percent: '10', maxDiscount: '', minSubtotal: '0', usageLimit: '', active: true })
  const save = () => run(() => send('PUT', `/admin/promos/${encodeURIComponent(f.code.toUpperCase())}`, { percent: Number(f.percent), maxDiscount: f.maxDiscount ? Number(f.maxDiscount) : null, minSubtotal: Number(f.minSubtotal || 0), usageLimit: f.usageLimit ? Number(f.usageLimit) : null, active: f.active }), tx('تم حفظ الكوبون', 'Coupon saved')).then(list.reload)
  return (
    <>
      <Panel title={tx('كوبون منصة جديد / تعديل', 'New / edit platform coupon')}>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Field label={tx('الكود', 'Code')}><input dir="ltr" className={inputCls} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="%"><input dir="ltr" className={inputCls} value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={tx('أقصى خصم', 'Max discount')}><input dir="ltr" className={inputCls} value={f.maxDiscount} onChange={(e) => setF({ ...f, maxDiscount: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
          <Field label={tx('حد أدنى', 'Min order')}><input dir="ltr" className={inputCls} value={f.minSubtotal} onChange={(e) => setF({ ...f, minSubtotal: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
          <Field label={tx('عدد الاستخدام', 'Usage limit')}><input dir="ltr" className={inputCls} value={f.usageLimit} onChange={(e) => setF({ ...f, usageLimit: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={tx('مفعّل', 'Active')}><select className={inputCls} value={f.active ? '1' : '0'} onChange={(e) => setF({ ...f, active: e.target.value === '1' })}><option value="1">{tx('نعم', 'Yes')}</option><option value="0">{tx('لا', 'No')}</option></select></Field>
        </div>
        <div className="mt-3"><Btn disabled={busy || f.code.length < 3} onClick={save}>{tx('حفظ', 'Save')}</Btn></div>
      </Panel>
      <Panel title={tx('الكوبونات', 'Coupons')}>
        {!list.data ? <Loading error={list.error} /> : (
          <Table head={[tx('الكود', 'Code'), tx('الجهة', 'Funded by'), '%', tx('الاستخدام', 'Used'), tx('الحالة', 'Status'), '']}>
            {list.data.items.map((p) => (
              <tr key={p.code}>
                <Td><span dir="ltr" className="font-medium text-green">{p.code}</span>{p.title && <div className="text-xs text-ink/50">{p.title}</div>}</Td>
                <Td>{p.merchantId ? storeName(p.merchantId, l) : tx('المنصة', 'Platform')}</Td><Td>{p.percent}%{p.maxDiscount ? ` · ≤ ${money(p.maxDiscount)}` : ''}</Td>
                <Td>{num(p.usedCount)}{p.usageLimit ? ` / ${num(p.usageLimit)}` : ''}</Td>
                <Td>{p.active ? <Badge tone="green">{tx('مفعّل', 'Active')}</Badge> : <Badge>{tx('متوقف', 'Off')}</Badge>}</Td>
                <Td>{!p.merchantId && <Btn small variant="outline" onClick={() => setF({ code: p.code, percent: String(p.percent), maxDiscount: p.maxDiscount ? String(p.maxDiscount) : '', minSubtotal: String(p.minSubtotal), usageLimit: p.usageLimit ? String(p.usageLimit) : '', active: p.active })}>{tx('تعديل', 'Edit')}</Btn>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  )
}

/* ---------------- homepage CMS ---------------- */
function Cms() {
  const { tx, l } = useI18n()
  const list = useResource<{ items: any[] }>('/admin/cms')
  const { run, busy } = useAction()
  const blank = { id: 0, kind: 'banner', title: { ar: '', en: '' }, subtitle: { ar: '', en: '' }, link: '/shop', imageUrl: '', sort: 0, active: true }
  const [edit, setEdit] = useState<any | null>(null)
  const save = () => {
    const body = { title: edit.title, subtitle: edit.subtitle.ar || edit.subtitle.en ? edit.subtitle : null, link: edit.link || null, imageUrl: edit.imageUrl || null, sort: Number(edit.sort) || 0, active: edit.active }
    return run(() => edit.id ? send('PATCH', `/admin/cms/${edit.id}`, body) : send('POST', '/admin/cms', { ...body, kind: edit.kind }), tx('تم الحفظ — يظهر في الصفحة الرئيسية', 'Saved — live on the homepage')).then((ok) => { if (ok) { setEdit(null); void list.reload() } })
  }
  return (
    <Panel title={tx('محتوى الصفحة الرئيسية', 'Homepage content')} action={<Btn small onClick={() => setEdit(blank)}>{tx('إضافة', 'Add')}</Btn>}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('النوع', 'Type'), tx('العنوان', 'Title'), tx('الرابط', 'Link'), tx('الحالة', 'Status'), '']}>
          {list.data.items.map((b) => (
            <tr key={b.id}>
              <Td><Badge tone={b.kind === 'announcement' ? 'gold' : 'green'}>{b.kind === 'announcement' ? tx('شريط إعلان', 'Announcement') : b.kind === 'hero' ? tx('واجهة', 'Hero') : tx('بنر', 'Banner')}</Badge></Td>
              <Td><div className="font-medium text-green">{l(b.title)}</div>{b.subtitle && <div className="text-xs text-ink/50">{l(b.subtitle)}</div>}</Td>
              <Td className="text-xs" ><span dir="ltr">{b.link ?? '—'}</span></Td>
              <Td>{b.active ? <Badge tone="green">{tx('ظاهر', 'Live')}</Badge> : <Badge>{tx('مخفي', 'Hidden')}</Badge>}</Td>
              <Td><div className="flex gap-2"><Btn small variant="outline" onClick={() => setEdit({ ...b, subtitle: b.subtitle ?? { ar: '', en: '' }, imageUrl: b.imageUrl ?? '', link: b.link ?? '' })}>{tx('تعديل', 'Edit')}</Btn>
                <Btn small variant={b.active ? 'danger' : 'primary'} disabled={busy} onClick={() => run(() => send('PATCH', `/admin/cms/${b.id}`, { active: !b.active }), tx('تم التحديث', 'Updated')).then(list.reload)}>{b.active ? tx('إخفاء', 'Hide') : tx('إظهار', 'Show')}</Btn></div></Td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!edit} title={edit?.id ? tx('تعديل المحتوى', 'Edit content') : tx('محتوى جديد', 'New content')} onClose={() => setEdit(null)}>
        {edit && <div className="space-y-3">
          {!edit.id && <Field label={tx('النوع', 'Type')}><select className={inputCls} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}><option value="banner">{tx('بنر', 'Banner')}</option><option value="announcement">{tx('شريط إعلان', 'Announcement')}</option><option value="hero">{tx('نص الواجهة', 'Hero copy')}</option></select></Field>}
          <LField label={tx('العنوان', 'Title')} value={edit.title} onChange={(v) => setEdit({ ...edit, title: v })} />
          <LField label={tx('النص الفرعي', 'Subtitle')} value={edit.subtitle} onChange={(v) => setEdit({ ...edit, subtitle: v })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tx('الرابط داخل الموقع', 'Internal link')} hint="/shop?for=baby"><input dir="ltr" className={inputCls} value={edit.link} onChange={(e) => setEdit({ ...edit, link: e.target.value })} /></Field>
            <Field label={tx('الترتيب', 'Order')}><input type="number" className={inputCls} value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: e.target.value })} /></Field>
          </div>
          <Field label={tx('رابط صورة (اختياري)', 'Image URL (optional)')}><input dir="ltr" className={inputCls} value={edit.imageUrl} onChange={(e) => setEdit({ ...edit, imageUrl: e.target.value })} /></Field>
          <Btn disabled={busy || !edit.title.ar || !edit.title.en} onClick={save}>{tx('حفظ', 'Save')}</Btn>
        </div>}
      </Modal>
    </Panel>
  )
}

/* ---------------- support ---------------- */
function Support({ onChange }: { onChange: () => void }) {
  const { tx, lang } = useI18n()
  const [status, setStatus] = useState('open')
  const list = useResource<{ items: any[] }>(`/admin/tickets${status ? `?status=${status}` : ''}`, [status])
  const [openId, setOpenId] = useState<string | null>(null)
  return (
    <Panel title={tx('تذاكر الدعم', 'Support tickets')} action={<select className={`${inputCls} w-40`} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="status">
      <option value="">{tx('الكل', 'All')}</option>{['open', 'pending', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{s}</option>)}</select>}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={['#', tx('الموضوع', 'Subject'), tx('مقدّم الطلب', 'Requester'), tx('الحالة', 'Status'), tx('آخر تحديث', 'Updated'), '']} empty={tx('لا توجد تذاكر', 'No tickets')}>
          {list.data.items.map((x) => (
            <tr key={x.id}>
              <Td>{x.number}</Td><Td><div className="font-medium text-green">{x.subject}</div>{x.orderId && <div className="text-xs text-ink/50" dir="ltr">{x.orderId}</div>}{x.merchantId && <Badge tone="gold">{tx('تاجر', 'Store')}</Badge>}</Td>
              <Td className="text-xs">{x.requester.name}<br /><span dir="ltr">{x.requester.phone}</span></Td>
              <Td><Badge tone={x.status === 'open' ? 'coral' : x.status === 'pending' ? 'gold' : 'green'}>{x.status}</Badge>{x.priority === 'high' && <Badge tone="coral">!</Badge>}</Td>
              <Td className="text-xs">{fmtDate(x.updatedAt, lang)}</Td>
              <Td><Btn small variant="outline" onClick={() => setOpenId(x.id)}>{tx('فتح', 'Open')}</Btn></Td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!openId} wide title={tx('محادثة التذكرة', 'Ticket thread')} onClose={() => { setOpenId(null); void list.reload(); onChange() }}>
        {openId && <TicketThread id={openId} />}
      </Modal>
    </Panel>
  )
}
function TicketThread({ id }: { id: string }) {
  const { tx, lang } = useI18n()
  const t = useResource<{ ticket: any; messages: any[] }>(`/admin/tickets/${id}`)
  const { run, busy } = useAction()
  const [body, setBody] = useState('')
  const [internal, setInternal] = useState(false)
  if (!t.data) return <Loading error={t.error} />
  return (
    <div className="space-y-4">
      <div className="font-medium text-green">#{t.data.ticket.number} · {t.data.ticket.subject}</div>
      <ul className="space-y-2">{t.data.messages.map((m) => (
        <li key={m.id} className={`rounded-2xl p-3 text-sm ${m.internal ? 'border border-dashed border-gold bg-gold-100/50' : m.authorRole.startsWith('admin') ? 'bg-green/5' : 'bg-white'}`}>
          <div className="mb-1 text-xs text-ink/50">{m.authorRole.startsWith('admin') ? tx('الدعم', 'Support') : m.authorRole === 'merchant' ? tx('التاجر', 'Store') : tx('العميل', 'Customer')}{m.internal ? tx(' · ملاحظة داخلية', ' · internal note') : ''} · {fmtDate(m.createdAt, lang)}</div>{m.body}
        </li>))}</ul>
      <textarea className={`${inputCls} h-24 py-2`} value={body} onChange={(e) => setBody(e.target.value)} placeholder={tx('اكتب الرد…', 'Write a reply…')} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-green"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />{tx('ملاحظة داخلية (لا تظهر للعميل)', 'Internal note (hidden from customer)')}</label>
        <Btn disabled={busy || !body.trim()} onClick={() => run(() => send('POST', `/admin/tickets/${id}/messages`, { body, internal }), tx('تم الإرسال', 'Sent')).then((ok) => { if (ok) { setBody(''); void t.reload() } })}>{tx('إرسال', 'Send')}</Btn>
        <Btn variant="outline" disabled={busy} onClick={() => run(() => send('PATCH', `/admin/tickets/${id}`, { status: 'resolved' }), tx('تم الحل', 'Resolved')).then(() => t.reload())}>{tx('تم الحل', 'Mark resolved')}</Btn>
        <Btn variant="ghost" disabled={busy} onClick={() => run(() => send('PATCH', `/admin/tickets/${id}`, { status: 'closed' }), tx('أُغلقت', 'Closed')).then(() => t.reload())}>{tx('إغلاق', 'Close')}</Btn>
      </div>
    </div>
  )
}

/* ---------------- reviews & returns ---------------- */
function ReviewsReturns({ onChange }: { onChange: () => void }) {
  const { tx, l, money, lang } = useI18n()
  const rv = useResource<{ items: any[] }>('/admin/reviews')
  const rt = useResource<{ items: any[] }>('/admin/returns')
  const { run, busy } = useAction()
  return (
    <>
      <Panel title={tx('طلبات الإرجاع', 'Returns')}>
        {!rt.data ? <Loading error={rt.error} /> : (
          <Table head={[tx('الطلب', 'Order'), tx('المتجر', 'Store'), tx('السبب', 'Reason'), tx('المبلغ', 'Amount'), tx('الحالة', 'Status'), '']} empty={tx('لا توجد طلبات إرجاع', 'No returns')}>
            {rt.data.items.map((r) => (
              <tr key={r.id}>
                <Td><span dir="ltr">{r.orderId}</span><div className="text-xs text-ink/45">{fmtDate(r.createdAt, lang)}</div></Td><Td>{storeName(r.merchantId, l)}</Td>
                <Td><div>{r.reason}</div>{r.details && <div className="text-xs text-ink/50">{r.details}</div>}</Td><Td>{money(r.amount)}</Td>
                <Td><Badge tone={r.status === 'requested' ? 'coral' : r.status === 'rejected' ? 'grey' : 'green'}>{r.status}</Badge></Td>
                <Td>{r.status === 'requested' && <div className="flex gap-2">
                  <Btn small disabled={busy} onClick={() => run(() => send('POST', `/admin/returns/${r.id}/resolve`, { decision: 'approve' }), tx('تم الاسترداد', 'Refunded')).then(() => { void rt.reload(); onChange() })}>{tx('قبول واسترداد', 'Approve & refund')}</Btn>
                  <Btn small variant="danger" disabled={busy} onClick={() => { const note = prompt(tx('سبب الرفض', 'Reason')); if (note) void run(() => send('POST', `/admin/returns/${r.id}/resolve`, { decision: 'reject', note }), tx('تم الرفض', 'Rejected')).then(() => { void rt.reload(); onChange() }) }}>{tx('رفض', 'Reject')}</Btn></div>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      <Panel title={tx('التقييمات', 'Reviews')}>
        {!rv.data ? <Loading error={rv.error} /> : (
          <Table head={[tx('المنتج', 'Product'), tx('التقييم', 'Rating'), tx('التعليق', 'Comment'), tx('الحالة', 'Status'), '']} empty={tx('لا توجد تقييمات بعد', 'No reviews yet')}>
            {rv.data.items.map((r) => (
              <tr key={r.id}>
                <Td>{l(productById(r.productId)?.name ?? { ar: r.productId, en: r.productId })}</Td><Td>{'★'.repeat(r.rating)}</Td>
                <Td className="max-w-xs"><div>{r.body || '—'}</div>{r.merchantReply && <div className="mt-1 text-xs text-cocoa">↳ {r.merchantReply}</div>}</Td>
                <Td><Badge tone={r.status === 'published' ? 'green' : 'grey'}>{r.status === 'published' ? tx('منشور', 'Published') : tx('مخفي', 'Hidden')}</Badge></Td>
                <Td><Btn small variant="outline" disabled={busy} onClick={() => run(() => send('PATCH', `/admin/reviews/${r.id}`, { status: r.status === 'published' ? 'hidden' : 'published' }), tx('تم التحديث', 'Updated')).then(rv.reload)}>{r.status === 'published' ? tx('إخفاء', 'Hide') : tx('نشر', 'Publish')}</Btn></Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  )
}

/* ---------------- staff & permissions ---------------- */
const ADMIN_ROLES = ['super', 'ops', 'finance', 'catalog', 'support'] as const
function Staff() {
  const { tx } = useI18n()
  const admins = useResource<{ items: any[] }>('/admin/users?role=admin')
  const perms = useResource<{ myRole: string; admin: Record<string, string[]>; store: Record<string, string[]> }>('/admin/permissions')
  const { run, busy } = useAction()
  const [q, setQ] = useState('')
  const found = useResource<{ items: any[] }>(q.length >= 3 ? `/admin/users?q=${encodeURIComponent(q)}` : null, [q])
  const roleName = (r: string) => ({ super: tx('مالك/مدير عام', 'Super admin'), ops: tx('عمليات', 'Operations'), finance: tx('مالية', 'Finance'), catalog: tx('كتالوج', 'Catalogue'), support: tx('دعم', 'Support') } as Record<string, string>)[r] ?? r
  return (
    <>
      <Panel title={tx('فريق الإدارة', 'Admin team')}>
        {!admins.data ? <Loading error={admins.error} /> : (
          <Table head={[tx('الاسم', 'Name'), tx('الجوال', 'Mobile'), tx('الدور', 'Role'), '']}>
            {admins.data.items.map((u) => (
              <tr key={u.id}>
                <Td className="font-medium text-green">{u.name ?? '—'}</Td><Td><span dir="ltr">{u.phone}</span></Td>
                <Td><select aria-label="role" className="h-9 rounded-xl border border-green/15 px-2 text-sm" value={u.adminRole ?? ''} onChange={(e) => run(() => send('PATCH', `/admin/users/${u.id}`, { role: 'admin', adminRole: e.target.value }), tx('تم تحديث الدور', 'Role updated')).then(admins.reload)}>
                  {ADMIN_ROLES.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}</select></Td>
                <Td><Btn small variant="danger" disabled={busy} onClick={() => { if (confirm(tx('إزالة صلاحية الإدارة؟', 'Remove admin access?'))) void run(() => send('PATCH', `/admin/users/${u.id}`, { role: 'customer' }), tx('أزيلت الصلاحية', 'Access removed')).then(admins.reload) }}>{tx('إزالة', 'Remove')}</Btn></Td>
              </tr>
            ))}
          </Table>
        )}
        <div className="mt-4 rounded-2xl bg-cream p-4">
          <Field label={tx('إضافة عضو (ابحث برقم الجوال أو الاسم لحساب مسجّل)', 'Add a member (search a registered account by mobile or name)')}><input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} /></Field>
          <ul className="mt-2 space-y-2">{found.data?.items.filter((u) => u.role !== 'admin').map((u) => (
            <li key={u.id} className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm"><span>{u.name ?? '—'} · <span dir="ltr">{u.phone}</span></span>
              <Btn small disabled={busy} onClick={() => run(() => send('PATCH', `/admin/users/${u.id}`, { role: 'admin', adminRole: 'support' }), tx('أضيف كعضو دعم', 'Added as support')).then(() => { setQ(''); void admins.reload() })}>{tx('إضافة كدعم', 'Add as support')}</Btn></li>))}</ul>
        </div>
      </Panel>
      <Panel title={tx('مصفوفة الصلاحيات', 'Permission matrix')}>
        {!perms.data ? <Loading error={perms.error} /> : (
          <Table head={[tx('الصلاحية', 'Permission'), ...ADMIN_ROLES.map(roleName)]}>
            {Object.entries(perms.data.admin).map(([p, roles]) => <tr key={p}><Td className="text-xs" ><span dir="ltr">{p}</span></Td>{ADMIN_ROLES.map((r) => <Td key={r}>{roles.includes(r) ? '✓' : ''}</Td>)}</tr>)}
          </Table>
        )}
      </Panel>
    </>
  )
}

/* ---------------- settings & AI ---------------- */
function SettingsPanel() {
  const { tx } = useI18n()
  const s = useResource<any>('/admin/settings')
  const { run, busy } = useAction()
  const [g, setG] = useState<any>(null)
  const [f, setF] = useState<any>(null)
  const [a, setA] = useState<any>(null)
  if (!s.data) return <Loading error={s.error} />
  const G = g ?? s.data.general, F = f ?? s.data.features, A = a ?? s.data.ai
  const Toggle = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) => (
    <label className="flex items-center justify-between gap-3 rounded-2xl bg-cream px-4 py-3 text-sm text-green"><span>{label}</span><input type="checkbox" className="h-5 w-5 accent-[#0F5A48]" checked={on} onChange={(e) => onChange(e.target.checked)} /></label>
  )
  return (
    <>
      <Panel title={tx('عام', 'General')}>
        <div className="space-y-3">
          <LField label={tx('اسم المنصة', 'Platform name')} value={G.platformName} onChange={(v) => setG({ ...G, platformName: v })} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={tx('جوال الدعم', 'Support phone')}><input dir="ltr" className={inputCls} value={G.supportPhone} onChange={(e) => setG({ ...G, supportPhone: e.target.value })} /></Field>
            <Field label={tx('بريد الدعم', 'Support email')}><input dir="ltr" className={inputCls} value={G.supportEmail} onChange={(e) => setG({ ...G, supportEmail: e.target.value })} /></Field>
            <Field label={tx('العمولة الافتراضية للمتاجر الجديدة %', 'Default commission for new stores %')}><input dir="ltr" className={inputCls} value={Math.round(G.defaultCommission * 100)} onChange={(e) => setG({ ...G, defaultCommission: Number(e.target.value.replace(/\D/g, '') || 0) / 100 })} /></Field>
          </div>
          <Btn disabled={busy} onClick={() => run(() => send('PUT', '/admin/settings/general', { platformName: G.platformName, supportPhone: G.supportPhone, supportEmail: G.supportEmail, defaultCommission: G.defaultCommission }), tx('تم الحفظ', 'Saved')).then(s.reload)}>{tx('حفظ', 'Save')}</Btn>
        </div>
      </Panel>
      <Panel title={tx('المزايا', 'Features')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Toggle label={tx('التقييمات', 'Reviews')} on={F.reviewsEnabled} onChange={(v) => setF({ ...F, reviewsEnabled: v })} />
          <Toggle label={tx('طلبات الإرجاع', 'Returns')} on={F.returnsEnabled} onChange={(v) => setF({ ...F, returnsEnabled: v })} />
          <Field label={tx('مهلة الإرجاع (أيام بعد التوصيل)', 'Return window (days after delivery)')}><input dir="ltr" className={inputCls} value={F.returnWindowDays} onChange={(e) => setF({ ...F, returnWindowDays: Number(e.target.value.replace(/\D/g, '') || 0) })} /></Field>
        </div>
        <div className="mt-3"><Btn disabled={busy} onClick={() => run(() => send('PUT', '/admin/settings/features', { reviewsEnabled: F.reviewsEnabled, returnsEnabled: F.returnsEnabled, returnWindowDays: F.returnWindowDays }), tx('تم الحفظ', 'Saved')).then(s.reload)}>{tx('حفظ', 'Save')}</Btn></div>
      </Panel>
      <Panel title={tx('الذكاء الاصطناعي', 'AI features')}>
        <p className="mb-3 rounded-2xl bg-gold-100/60 px-4 py-3 text-sm text-cocoa">{tx('المحرك الحالي: محرك اقتراحات قائم على قواعد (rules-v1) يعمل على الكتالوج الحقيقي، ولا يستخدم أي خدمة ذكاء اصطناعي خارجية. يُعرض للعملاء كاقتراحات ذكية مع توضيح ذلك.', 'Current engine: a rule-based suggestion engine (rules-v1) over the live catalogue — no external AI service is used. Customers see it labelled accordingly.')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Toggle label={tx('دليل الهدايا', 'Gift Finder')} on={A.giftFinderEnabled} onChange={(v) => setA({ ...A, giftFinderEnabled: v })} />
          <Toggle label={tx('منسّق الاحتفال (الاستوديو)', 'Celebration Builder (Studio)')} on={A.celebrationBuilderEnabled} onChange={(v) => setA({ ...A, celebrationBuilderEnabled: v })} />
          <Field label={tx('أعلى ميزانية للاقتراحات (ر.س)', 'Maximum suggestion budget (SAR)')}><input dir="ltr" className={inputCls} value={A.maxBudget} onChange={(e) => setA({ ...A, maxBudget: Number(e.target.value.replace(/\D/g, '') || 0) })} /></Field>
        </div>
        <div className="mt-3"><Btn disabled={busy} onClick={() => run(() => send('PUT', '/admin/settings/ai', { giftFinderEnabled: A.giftFinderEnabled, celebrationBuilderEnabled: A.celebrationBuilderEnabled, maxBudget: A.maxBudget }), tx('تم الحفظ', 'Saved')).then(s.reload)}>{tx('حفظ', 'Save')}</Btn></div>
      </Panel>
      <CatalogRulesPanel rules={s.data.catalog} productAssist={s.data.ai.productAssistEnabled !== false} onSaved={() => void s.reload()} />
    </>
  )
}

/* ---------------- audit ---------------- */
function Audit() {
  const { tx, lang } = useI18n()
  const [entity, setEntity] = useState('')
  const list = useResource<{ items: any[] }>(`/admin/audit?limit=200${entity ? `&entityType=${entity}` : ''}`, [entity])
  const types = useMemo(() => ['', 'order', 'merchant', 'product', 'user', 'settlement', 'settings', 'cms_block', 'promo_code', 'delivery_zone', 'return', 'review', 'ticket', 'category'], [])
  return (
    <Panel title={tx('سجل التدقيق', 'Audit log')} action={<select className={`${inputCls} w-44`} value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="entity">{types.map((t) => <option key={t} value={t}>{t || tx('الكل', 'All')}</option>)}</select>}>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('الوقت', 'Time'), tx('الإجراء', 'Action'), tx('السجل', 'Record'), tx('بواسطة', 'By'), tx('التفاصيل', 'Details')]} empty={tx('لا توجد أحداث', 'No events')}>
          {list.data.items.map((e) => (
            <tr key={e.id}>
              <Td className="whitespace-nowrap text-xs">{fmtDate(e.createdAt, lang)}</Td><Td><span dir="ltr" className="text-xs font-medium text-green">{e.action}</span></Td>
              <Td className="text-xs"><span dir="ltr">{e.entityType}:{String(e.entityId).slice(0, 18)}</span></Td><Td className="text-xs"><span dir="ltr">{e.actorRole}</span></Td>
              <Td className="max-w-[320px] truncate text-xs" ><span dir="ltr" title={JSON.stringify({ before: e.before, after: e.after })}>{e.after ? JSON.stringify(e.after).slice(0, 90) : '—'}</span></Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  )
}

