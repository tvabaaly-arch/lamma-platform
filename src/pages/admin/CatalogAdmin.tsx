/* Owner console — catalogue governance: product review queue, store catalogues (act on behalf), categories, application verification, review rules. */
import { useEffect, useState } from 'react'
import { MERCHANTS, MERCHANT_ARCHIVE, CATEGORIES, OCCASIONS, RECIPIENTS } from '../../data/catalog'
import { useI18n } from '../../lib/i18n'
import { downloadFile } from '../../lib/api'
import { bootstrapCatalog } from '../../lib/sync'
import { ProductArt } from '../../components/ProductArt'
import { Panel, Table, Td, Badge, Btn, Field, Modal, Loading, LField, inputCls, useResource, useAction, send, fmtDate } from '../../components/console'
import { cx } from '../../components/ui'
import { Catalog, History, statusLabel, statusTone, fieldLabel, type Listing } from '../merchant/CatalogOps'

type L = { ar: string; en: string }
const QUEUE = ['queue', 'revisions', 'submitted', 'in_review', 'changes_requested', 'rejected', 'approved', 'published', 'draft'] as const

/* ---------------- review queue ---------------- */
export function ListingReview({ onChange }: { onChange?: () => void }) {
  const { tx, l, money, lang } = useI18n()
  const [status, setStatus] = useState<(typeof QUEUE)[number]>('queue')
  const [q, setQ] = useState('')
  const list = useResource<{ counts: { queue: number; revisions: number }; items: any[] }>(`/admin/listings?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ''}`, [status, q])
  const [open, setOpen] = useState<string | null>(null)
  // New submissions arrive while the queue is open: refresh every 30 s (and on demand).
  useEffect(() => { const h = setInterval(() => { if (!open) void list.reload() }, 30_000); return () => clearInterval(h) }, [open, list.reload])
  const label = (s: string) => s === 'queue' ? tx('بانتظار المراجعة', 'Awaiting review') : s === 'revisions' ? tx('تعديلات على منتجات منشورة', 'Changes to live products') : statusLabel(s, tx)
  return (
    <Panel title={tx('مراجعة المنتجات', 'Product review')} action={<div className="flex gap-2"><input className={`${inputCls} w-52`} placeholder={tx('بحث بالاسم أو SKU', 'Search name or SKU')} value={q} onChange={(e) => setQ(e.target.value)} /><Btn variant="outline" onClick={() => { void list.reload(); onChange?.() }}>{tx('تحديث', 'Refresh')}</Btn></div>}>
      <div className="mb-3 flex flex-wrap gap-1.5">{QUEUE.map((s) => (
        <button key={s} onClick={() => setStatus(s)} aria-pressed={status === s} className={cx('rounded-full px-3 py-1.5 text-xs', status === s ? 'bg-green text-cream-50' : 'bg-cream-50 text-green hover:bg-green/5')}>
          {label(s)}{s === 'queue' && list.data ? ` (${list.data.counts.queue})` : s === 'revisions' && list.data ? ` (${list.data.counts.revisions})` : ''}
        </button>))}</div>
      {!list.data ? <Loading error={list.error} /> : (
        <Table head={[tx('المنتج', 'Product'), tx('المتجر', 'Store'), tx('السعر', 'Price'), tx('النوع', 'Type'), tx('الحالة', 'Status'), tx('أُرسل', 'Submitted'), '']} empty={tx('لا توجد منتجات هنا', 'Nothing here')}>
          {list.data.items.map((p) => {
            const L: Listing = p.listing
            return (
              <tr key={p.id} data-listing={p.id}>
                <Td><div className="flex items-center gap-3"><div className="h-12 w-10 shrink-0 overflow-hidden rounded-lg"><ProductArt art={p.art} className="h-full w-full" /></div><div><div className="font-medium text-green">{l(p.name)}</div><div className="text-xs text-ink/45">{L.sku ? <span dir="ltr">{L.sku} · </span> : null}{p.id}</div></div></div></Td>
                <Td>{l(p.store)}</Td>
                <Td>{money(p.price)}</Td>
                <Td>{p.kind === 'revision' ? <Badge tone="gold">{tx('تعديل', 'Change')}: {L.revision?.fields.map((f) => fieldLabel(f, tx)).join('، ')}</Badge> : <Badge>{tx('منتج جديد', 'New listing')}</Badge>}</Td>
                <Td><Badge tone={statusTone(p.kind === 'revision' ? L.revision!.status : L.status)}>{statusLabel(p.kind === 'revision' ? L.revision!.status : L.status, tx)}</Badge></Td>
                <Td className="text-xs">{fmtDate(p.kind === 'revision' ? L.revision?.submittedAt : L.submittedAt, lang)}</Td>
                <Td><Btn small onClick={() => setOpen(p.id)}>{tx('مراجعة', 'Review')}</Btn></Td>
              </tr>
            )
          })}
        </Table>
      )}
      <Modal open={!!open} wide title={tx('مراجعة منتج', 'Review product')} onClose={() => setOpen(null)}>
        {open && <ReviewDetail id={open} onDone={async () => { await list.reload(); await bootstrapCatalog(); onChange?.() }} />}
      </Modal>
    </Panel>
  )
}

const show = (v: unknown, l: (x: L) => string, money: (n: number) => string, field: string): string => {
  if (v == null || (Array.isArray(v) && !v.length)) return '—'
  if (field === 'price' || field === 'was') return money(Number(v))
  if (field === 'category') return l(CATEGORIES.find((c) => c.id === v)?.name ?? { ar: String(v), en: String(v) })
  if (field === 'occasions') return (v as string[]).map((id) => l(OCCASIONS.find((o) => o.id === id)?.name ?? { ar: id, en: id })).join('، ')
  if (field === 'recipients') return (v as string[]).map((id) => l(RECIPIENTS.find((o) => o.id === id)?.name ?? { ar: id, en: id })).join('، ')
  if (typeof v === 'object' && v && 'ar' in v) return `${(v as L).ar} / ${(v as L).en}`
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 240)
  return String(v)
}

function ReviewDetail({ id, onDone }: { id: string; onDone: () => Promise<void> }) {
  const { tx, l, money } = useI18n()
  const r = useResource<{ product: any; listing: Listing; history: any[]; rules: any }>(`/admin/listings/${id}`, [id])
  const { run, busy } = useAction()
  const [note, setNote] = useState('')
  if (!r.data) return <Loading error={r.error} />
  const { product: p, listing: L } = r.data
  const isRev = L.status === 'published' && !!L.revision
  const st = isRev ? L.revision!.status : L.status
  const act = (action: string, needsNote = false) => {
    if (needsNote && !note.trim()) return void alert(tx('اكتب السبب أولاً — سيظهر للتاجر', 'Write the reason first — the store will see it'))
    void run(() => send('POST', `/admin/listings/${id}/${action}`, { note: note.trim() || undefined }), tx('تم', 'Done')).then(async (ok) => { if (ok) { setNote(''); await r.reload(); await onDone() } })
  }
  const imgs = [p.imageUrl, ...(p.gallery ?? [])].filter(Boolean) as string[]
  const reviewable = ['submitted', 'in_review'].includes(st)
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={statusTone(L.status)}>{statusLabel(L.status, tx)}</Badge>
        {isRev && <Badge tone="gold">{tx('تعديل', 'Change')}: {statusLabel(L.revision!.status, tx)}</Badge>}
        <span className="text-ink/55">{p.store && l(p.store)}{p.store?.trusted ? ` · ${tx('متجر موثوق', 'trusted store')}` : ''}</span>
        {L.blocked && <Badge tone="coral">{tx('موقوف', 'Suspended')}: {L.blockReason}</Badge>}
      </div>
      <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
        <div className="space-y-2">
          <div className="aspect-[4/5] overflow-hidden rounded-2xl bg-cream"><ProductArt art={p.art} className="h-full w-full" /></div>
          {imgs.length > 1 && <div className="grid grid-cols-3 gap-1">{imgs.slice(1).map((u) => <img key={u} src={u} alt="" className="aspect-square rounded-md object-cover" />)}</div>}
        </div>
        <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
          {[['name', p.name], ['desc', p.desc], ['category', p.category], ['price', p.price], ['was', p.was], ['stock', p.stock], ['leadHours', p.leadHours], ['occasions', p.occasions], ['recipients', p.recipients], ['sku', p.sku], ['seo', p.seo ? `${p.seo.title.ar} — ${p.seo.keywords.join('، ')}` : null]].map(([k, v]) => (
            <div key={k as string} className="contents"><dt className="text-ink/50">{k === 'leadHours' ? tx('التجهيز (ساعة)', 'Prep (h)') : k === 'stock' ? tx('المخزون', 'Stock') : k === 'sku' ? 'SKU' : fieldLabel(k as string, tx)}</dt><dd className="text-green">{show(v, l, money, k as string)}</dd></div>
          ))}
        </dl>
      </div>
      {L.aiAssisted.length > 0 && <p className="text-xs text-cocoa">✦ {tx('حقول اعتمدها التاجر من المساعد (محاكاة)', 'Fields the store accepted from the (simulated) assistant')}: {L.aiAssisted.map((f) => fieldLabel(f, tx)).join('، ')}</p>}
      {isRev && (
        <div className="rounded-2xl bg-white p-4">
          <div className="mb-2 font-medium text-green">{tx('التعديل المطلوب (الإصدار الحالي ظاهر للعملاء)', 'Requested change (the current version stays live)')}</div>
          <Table head={[tx('الحقل', 'Field'), tx('الحالي', 'Current'), tx('الجديد', 'New')]}>
            {L.revision!.diff.map((d) => (
              <tr key={d.field}><Td>{fieldLabel(d.field, tx)}</Td>
                <Td className="text-ink/60">{d.field === 'imageUrl' && d.before ? <img src={String(d.before)} alt="" className="h-14 w-14 rounded-md object-cover" /> : show(d.before, l, money, d.field)}</Td>
                <Td className="font-medium text-green">{d.field === 'imageUrl' && d.after ? <img src={String(d.after)} alt="" className="h-14 w-14 rounded-md object-cover ring-2 ring-gold" /> : show(d.after, l, money, d.field)}</Td></tr>
            ))}
          </Table>
        </div>
      )}
      {(reviewable || L.status === 'approved') && (
        <div className="space-y-2 rounded-2xl bg-cream-50 p-4">
          {reviewable && <Field label={tx('ملاحظة للتاجر (إلزامية للرفض وطلب التعديل)', 'Note to the store (required to reject or request changes)')}><textarea className={`${inputCls} h-20 py-2`} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
          <div className="flex flex-wrap gap-2">
            {st === 'submitted' && <Btn variant="outline" disabled={busy} onClick={() => act('claim')}>{tx('بدء المراجعة', 'Start review')}</Btn>}
            {reviewable && <Btn disabled={busy} onClick={() => act('approve')}>{isRev ? tx('اعتماد التعديل', 'Approve change') : r.data.rules.autoPublishOnApprove ? tx('اعتماد ونشر', 'Approve & publish') : tx('اعتماد', 'Approve')}</Btn>}
            {reviewable && <Btn variant="outline" disabled={busy} onClick={() => act('request-changes', true)}>{tx('طلب تعديلات', 'Request changes')}</Btn>}
            {reviewable && <Btn variant="danger" disabled={busy} onClick={() => act('reject', true)}>{tx('رفض', 'Reject')}</Btn>}
            {L.status === 'approved' && !isRev && <Btn disabled={busy} onClick={() => act('publish')}>{tx('نشر', 'Publish')}</Btn>}
          </div>
        </div>
      )}
      <div><div className="mb-2 font-medium text-green">{tx('السجل', 'History')}</div><History items={r.data.history} /></div>
    </div>
  )
}

/* ---------------- store catalogue (act on behalf of a store) ---------------- */
export function StoreCatalogs() {
  const { tx, l } = useI18n()
  const [store, setStore] = useState('')
  const stores = [...MERCHANTS, ...MERCHANT_ARCHIVE]
  return (
    <>
      <Panel title={tx('كتالوج متجر — إنشاء وتعديل المنتجات نيابةً عن المتجر', 'Store catalogue — create and edit products on a store’s behalf')}>
        <p className="mb-3 text-xs text-ink/50">{tx('المنتجات التي ينشئها فريق لمّة تُنشر مباشرة، وتعديلاتنا لا تحتاج إعادة اعتماد. كل إجراء يُسجَّل في سجل التدقيق وسجل المنتج.', 'Products created by the LAMMA team are published directly and our edits need no reapproval. Every action is recorded in the audit log and the product history.')}</p>
        <Field label={tx('المتجر', 'Store')}><select aria-label="store" className={cx(inputCls, 'max-w-md')} value={store} onChange={(e) => setStore(e.target.value)}><option value="">{tx('اختر متجراً…', 'Choose a store…')}</option>{stores.map((m) => <option key={m.id} value={m.id}>{l(m.name)} · {m.id}</option>)}</select></Field>
      </Panel>
      {store && <Catalog key={store} as={store} />}
    </>
  )
}

/* ---------------- new category ---------------- */
export function NewCategory({ onSaved }: { onSaved: () => void }) {
  const { tx } = useI18n()
  const { run, busy } = useAction()
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ id: '', name: { ar: '', en: '' }, blurb: { ar: '', en: '' }, sort: '100', icon: 'giftbox' })
  const valid = /^[a-z][a-z0-9-]{1,31}$/.test(f.id) && f.name.ar && f.name.en && f.blurb.ar && f.blurb.en
  return (
    <>
      <Btn small onClick={() => setOpen(true)}>{tx('قسم جديد', 'New category')}</Btn>
      <Modal open={open} title={tx('قسم جديد', 'New category')} onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <Field label={tx('المعرّف (إنجليزي، حروف صغيرة)', 'Id (lowercase English)')} hint="e.g. stationery"><input dir="ltr" className={inputCls} value={f.id} onChange={(e) => setF({ ...f, id: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32) })} /></Field>
          <LField label={tx('الاسم', 'Name')} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
          <LField label={tx('الوصف المختصر', 'Blurb')} value={f.blurb} onChange={(v) => setF({ ...f, blurb: v })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tx('الترتيب', 'Order')}><input dir="ltr" className={inputCls} value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value.replace(/\D/g, '') })} /></Field>
            <Field label={tx('الرسم', 'Illustration')}><select className={inputCls} value={f.icon} onChange={(e) => setF({ ...f, icon: e.target.value })}>{['giftbox', 'bouquet', 'cake', 'pralines', 'heart', 'candle', 'perfume', 'frame', 'mug', 'lantern'].map((k) => <option key={k} value={k}>{k}</option>)}</select></Field>
          </div>
          <Btn disabled={busy || !valid} onClick={() => run(() => send('POST', '/admin/categories', { ...f, sort: Number(f.sort || 100) }), tx('أُضيف القسم', 'Category added')).then((ok) => { if (ok) { setOpen(false); onSaved() } })}>{tx('إضافة', 'Add')}</Btn>
        </div>
      </Modal>
    </>
  )
}

/* ---------------- application verification ---------------- */
const CHECKS = ['cr', 'iban', 'contact', 'documents'] as const
export function ApplicationReview({ app, onDone }: { app: any; onDone: () => void }) {
  const { tx, l } = useI18n()
  const { run, busy } = useAction()
  const [v, setV] = useState<Record<string, boolean>>(app.verification ?? { cr: false, iban: false, contact: false, documents: false })
  const [commission, setCommission] = useState('15')
  const [note, setNote] = useState('')
  const all = CHECKS.every((k) => v[k])
  const checkLabel = { cr: tx('السجل التجاري صحيح ومطابق', 'Commercial registration verified'), iban: tx('الآيبان باسم المنشأة', 'IBAN belongs to the business'), contact: tx('تم التواصل مع المسؤول', 'Contact person confirmed'), documents: tx('المستندات مكتملة وواضحة', 'Documents complete and legible') }
  const docLabel = (k: string) => ({ cr: tx('السجل التجاري', 'CR'), id: tx('الهوية', 'ID'), iban: tx('خطاب الآيبان', 'IBAN letter'), license: tx('رخصة', 'Licence'), other: tx('أخرى', 'Other') } as Record<string, string>)[k] ?? k
  const saveChecks = (next: Record<string, boolean>) => { setV(next); void send('PATCH', `/admin/applications/${app.id}/verification`, next).catch(() => {}) }
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-ink/50">{tx('المتجر', 'Store')}</dt><dd className="text-green">{app.storeNameAr} · {app.storeNameEn}</dd>
        <dt className="text-ink/50">{tx('المسؤول', 'Contact')}</dt><dd>{app.contactName} · <span dir="ltr">{app.phone}</span>{app.email ? ` · ${app.email}` : ''}</dd>
        <dt className="text-ink/50">{tx('السجل التجاري', 'CR')}</dt><dd dir="ltr" className="text-start">{app.crNumber ?? '—'}</dd>
        <dt className="text-ink/50">IBAN</dt><dd dir="ltr" className="text-start">{app.iban ?? '—'}</dd>
        <dt className="text-ink/50">{tx('الأقسام', 'Categories')}</dt><dd>{app.categories.map((c: string) => l(CATEGORIES.find((x) => x.id === c)?.name ?? { ar: c, en: c })).join('، ')}</dd>
        <dt className="text-ink/50">{tx('نبذة', 'About')}</dt><dd>{app.about || '—'}</dd>
      </dl>
      <div><div className="mb-1 font-medium text-green">{tx('المستندات', 'Documents')}</div>
        {app.documents?.length ? <ul className="flex flex-wrap gap-2">{app.documents.map((d: any) => <li key={d.url}><Btn small variant="outline" onClick={() => void downloadFile(`/merchant-applications/documents/${d.url}`, d.name, undefined, true)}>{docLabel(d.kind)}: {d.name}</Btn></li>)}</ul> : <p className="text-xs text-ink/45">{tx('لم تُرفق مستندات', 'No documents attached')}</p>}</div>
      <div className="rounded-2xl bg-cream-50 p-4"><div className="mb-2 font-medium text-green">{tx('قائمة التحقق (إلزامية قبل الاعتماد)', 'Verification checklist (required before approval)')}</div>
        <div className="grid gap-2 sm:grid-cols-2">{CHECKS.map((k) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={!!v[k]} onChange={(e) => saveChecks({ ...v, [k]: e.target.checked })} /> {checkLabel[k]}</label>)}</div></div>
      <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
        <Field label={tx('العمولة %', 'Commission %')}><input dir="ltr" className={inputCls} value={commission} onChange={(e) => setCommission(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
        <Field label={tx('ملاحظة (لطلب معلومات أو الرفض)', 'Note (to request info or reject)')}><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Btn disabled={busy || !all} onClick={() => run(() => send('POST', `/admin/applications/${app.id}/approve`, { commission: Number(commission) / 100, verification: v }), tx('تم اعتماد المتجر', 'Store approved')).then((ok) => ok && onDone())}>{tx('اعتماد المتجر', 'Approve store')}</Btn>
        <Btn variant="outline" disabled={busy || note.trim().length < 3 || app.status !== 'pending'} onClick={() => run(() => send('POST', `/admin/applications/${app.id}/request-info`, { note }), tx('أُرسل الطلب للمتقدم', 'Request sent to the applicant')).then((ok) => ok && onDone())}>{tx('طلب معلومات إضافية', 'Request more info')}</Btn>
        <Btn variant="danger" disabled={busy || note.trim().length < 2} onClick={() => run(() => send('POST', `/admin/applications/${app.id}/reject`, { note }), tx('تم الرفض', 'Rejected')).then((ok) => ok && onDone())}>{tx('رفض', 'Reject')}</Btn>
        {!all && <span className="self-center text-xs text-ink/45">{tx('أكمل قائمة التحقق لتفعيل الاعتماد', 'Complete the checklist to enable approval')}</span>}
      </div>
    </div>
  )
}

/* ---------------- review rules ---------------- */
export function CatalogRulesPanel({ rules, productAssist, onSaved }: { rules: any; productAssist: boolean; onSaved: () => void }) {
  const { tx } = useI18n()
  const { run, busy } = useAction()
  const [r, setR] = useState<any>(null)
  const [pa, setPa] = useState<boolean | null>(null)
  const R = r ?? rules
  const Toggle = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) => (
    <label className="flex items-center justify-between gap-3 rounded-2xl bg-cream px-4 py-3 text-sm text-green"><span>{label}</span><input type="checkbox" className="h-5 w-5 accent-[#0F5A48]" checked={on} onChange={(e) => onChange(e.target.checked)} /></label>
  )
  const re = (k: string, v: boolean | number) => setR({ ...R, reapprove: { ...R.reapprove, [k]: v } })
  return (
    <Panel title={tx('قواعد مراجعة المنتجات وإعادة الاعتماد', 'Product review & reapproval rules')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle label={tx('مراجعة المنتجات الجديدة قبل النشر', 'Review new products before publishing')} on={R.requireReview} onChange={(v) => setR({ ...R, requireReview: v })} />
        <Toggle label={tx('النشر تلقائياً عند الاعتماد', 'Publish automatically on approval')} on={R.autoPublishOnApprove} onChange={(v) => setR({ ...R, autoPublishOnApprove: v })} />
        <Toggle label={tx('اشتراط صورة قبل الإرسال', 'Require a photo before submitting')} on={R.requireImage} onChange={(v) => setR({ ...R, requireImage: v })} />
        <Toggle label={tx('مساعد كتابة المنتجات للتجار (محاكاة)', 'Product writing assistant for stores (simulated)')} on={pa ?? productAssist} onChange={setPa} />
      </div>
      <div className="mt-4 text-sm font-medium text-green">{tx('تعديلات على منتج منشور تتطلب إعادة اعتماد:', 'Edits to a live product that need reapproval:')}</div>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <Toggle label={tx('السعر', 'Price')} on={R.reapprove.price} onChange={(v) => re('price', v)} />
        <Toggle label={tx('الصور', 'Photos')} on={R.reapprove.images} onChange={(v) => re('images', v)} />
        <Toggle label={tx('الاسم', 'Name')} on={R.reapprove.name} onChange={(v) => re('name', v)} />
        <Toggle label={tx('الوصف وSEO والشارة', 'Description, SEO & badge')} on={R.reapprove.description} onChange={(v) => re('description', v)} />
        <Toggle label={tx('القسم', 'Category')} on={R.reapprove.category} onChange={(v) => re('category', v)} />
        <Toggle label={tx('الخيارات وأسعارها', 'Options & their prices')} on={R.reapprove.variants} onChange={(v) => re('variants', v)} />
        <Toggle label={tx('المناسبات والفئات', 'Occasions & audiences')} on={R.reapprove.occasions} onChange={(v) => re('occasions', v)} />
        <Field label={tx('تغيير السعر المسموح دون مراجعة (%)', 'Price change allowed without review (%)')}><input dir="ltr" className={inputCls} value={R.reapprove.priceThresholdPct} onChange={(e) => re('priceThresholdPct', Number(e.target.value.replace(/[^\d.]/g, '') || 0))} /></Field>
      </div>
      <p className="mt-2 text-xs text-ink/50">{tx('المخزون ووقت التجهيز والإتاحة تُطبَّق فوراً دائماً. المتاجر الموثوقة (من قائمة المتاجر) تنشر دون مراجعة.', 'Stock, preparation time and availability always apply at once. Trusted stores (set in Stores) publish without review.')}</p>
      <div className="mt-3"><Btn disabled={busy} onClick={() => run(async () => {
        await send('PUT', '/admin/settings/catalog', { requireReview: R.requireReview, autoPublishOnApprove: R.autoPublishOnApprove, requireImage: R.requireImage, reapprove: R.reapprove })
        if (pa !== null && pa !== productAssist) await send('PUT', '/admin/settings/ai', { productAssistEnabled: pa })
      }, tx('تم حفظ القواعد', 'Rules saved')).then((ok) => { if (ok) { setR(null); setPa(null); onSaved() } })}>{tx('حفظ', 'Save')}</Btn></div>
    </Panel>
  )
}
