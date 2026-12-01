/*
 * Merchant catalogue (live API): publishing workflow, product editor (photos, gallery, options,
 * pricing, stock, preparation time, SEO), rule-based writing assistant, Excel/CSV import,
 * product history and the storefront onboarding checklist.
 */
import { useMemo, useState } from 'react'
import { CATEGORIES, OCCASIONS, RECIPIENTS, type L } from '../../data/catalog'
import { AGE_GROUPS } from '../../lib/ai'
import { useI18n } from '../../lib/i18n'
import { useStore } from '../../lib/store'
import { uploadImage, postForm, downloadFile, ApiError } from '../../lib/api'
import { bootstrapCatalog } from '../../lib/sync'
import { ProductArt } from '../../components/ProductArt'
import { Panel, Table, Td, Badge, Btn, Field, Modal, Loading, LField, inputCls, useResource, useAction, send, fmtDate } from '../../components/console'
import { cx } from '../../components/ui'

type Tx = (ar: string, en: string) => string
export type Listing = {
  status: 'draft' | 'submitted' | 'in_review' | 'changes_requested' | 'approved' | 'rejected' | 'published'
  note: string | null; sku: string | null; gallery: string[]; seo: Seo | null; aiAssisted: string[]
  submittedAt: number | null; reviewedAt: number | null; publishedAt: number | null; blocked: boolean; blockReason: string | null
  revision: null | { status: 'submitted' | 'in_review' | 'changes_requested' | 'rejected'; note: string | null; submittedAt: number; fields: string[]; diff: { field: string; before: unknown; after: unknown }[] }
}
type Seo = { title: L; description: L; keywords: string[] }
type Rules = { requireReview: boolean; autoPublishOnApprove: boolean; requireImage: boolean; reapprove: Record<string, number | boolean> }

export const statusLabel = (s: string, tx: Tx) => ({
  draft: tx('مسودة', 'Draft'), submitted: tx('مُرسل للمراجعة', 'Submitted'), in_review: tx('قيد المراجعة', 'Under review'),
  changes_requested: tx('مطلوب تعديلات', 'Changes requested'), approved: tx('معتمد — جاهز للنشر', 'Approved'), rejected: tx('مرفوض', 'Rejected'), published: tx('منشور', 'Published'),
} as Record<string, string>)[s] ?? s
export const statusTone = (s: string) => ({ draft: 'grey', submitted: 'gold', in_review: 'gold', changes_requested: 'coral', approved: 'green', rejected: 'coral', published: 'solid' } as const)[s as 'draft'] ?? 'grey'
export const fieldLabel = (f: string, tx: Tx) => ({
  price: tx('السعر', 'Price'), was: tx('السعر قبل الخصم', 'Was price'), imageUrl: tx('الصورة', 'Photo'), gallery: tx('صور إضافية', 'Gallery'), name: tx('الاسم', 'Name'),
  desc: tx('الوصف', 'Description'), seo: tx('بيانات SEO', 'SEO'), personalize: tx('التخصيص', 'Personalisation'), badge: tx('الشارة', 'Badge'), category: tx('القسم', 'Category'),
  extraCategories: tx('أقسام إضافية', 'Extra categories'), variants: tx('الخيارات', 'Options'), occasions: tx('المناسبات', 'Occasions'), recipients: tx('لمن', 'Recipients'), ages: tx('الأعمار', 'Ages'), interests: tx('الاهتمامات', 'Interests'),
} as Record<string, string>)[f] ?? f

export function Chips({ options, value, onChange }: { options: { id: string; name: L }[]; value: string[]; onChange: (v: string[]) => void }) {
  const { l } = useI18n()
  return <div className="flex flex-wrap gap-1.5">{options.map((o) => {
    const on = value.includes(o.id)
    return <button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])} className={cx('rounded-full border px-3 py-1 text-xs transition', on ? 'border-green bg-green text-cream-50' : 'border-green/15 text-green hover:border-green/40')}>{l(o.name)}</button>
  })}</div>
}

/* ---------------- onboarding checklist ---------------- */
export function OnboardingChecklist({ as, onGo }: { as?: string; onGo?: (tab: string) => void }) {
  const { tx } = useI18n()
  const r = useResource<{ steps: { id: string; done: boolean }[]; done: boolean }>('/merchant/onboarding', [], as)
  if (!r.data || r.data.done) return null
  const labels: Record<string, [string, string, string]> = {
    profile: [tx('أكمل صفحة المتجر (الشعار النصي، النبذة، المدن)', 'Complete your storefront (tagline, about, cities)'), 'settings', ''],
    logo: [tx('ارفع شعار المتجر', 'Upload your store logo'), 'settings', ''],
    iban: [tx('أضف حساب الإيداع (IBAN)', 'Add your payout IBAN'), 'settings', ''],
    verified: [tx('توثيق المتجر من فريق لمّة', 'Store verified by LAMMA'), '', tx('يتم بعد مراجعة المستندات', 'Done by LAMMA after document review')],
    product: [tx('أضف أول منتج (أو استورد ملف Excel)', 'Add your first product (or import Excel)'), 'catalog', ''],
    submitted: [tx('أرسل منتجاً للمراجعة', 'Submit a product for review'), 'catalog', ''],
    published: [tx('أول منتج منشور في المتجر', 'First product published'), '', tx('بعد اعتماد المراجعة', 'After review approval')],
  }
  const done = r.data.steps.filter((s) => s.done).length
  return (
    <Panel title={tx(`تجهيز متجرك (${done}/${r.data.steps.length})`, `Set up your store (${done}/${r.data.steps.length})`)} className="border border-gold/40">
      <div className="mb-3 h-2 overflow-hidden rounded-full bg-cream"><div className="h-full rounded-full bg-gold" style={{ width: `${(done / r.data.steps.length) * 100}%` }} /></div>
      <ol className="grid gap-2 sm:grid-cols-2">{r.data.steps.map((s) => {
        const [label, tab, hint] = labels[s.id] ?? [s.id, '', '']
        return (
          <li key={s.id} className="flex items-center gap-2 text-sm">
            <span aria-hidden className={cx('grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px]', s.done ? 'bg-green text-cream-50' : 'border border-green/25 text-transparent')}>✓</span>
            <span className={cx(s.done ? 'text-ink/45 line-through' : 'text-green')}>{label}</span>
            {!s.done && tab && onGo && <button className="text-xs text-gold-700 underline" onClick={() => onGo(tab)}>{tx('ابدأ', 'Go')}</button>}
            {!s.done && hint && <span className="text-xs text-ink/40">({hint})</span>}
          </li>
        )
      })}</ol>
    </Panel>
  )
}

/* ---------------- catalogue ---------------- */
type Draft = {
  id?: string; name: L; desc: L; category: string; price: string; was: string; stock: string; leadHours: string
  occasions: string[]; recipients: string[]; ages: string[]; sizes: { ar: string; en: string; delta: string }[]; sizesTouched: boolean
  imageUrl: string | null; gallery: string[]; active: boolean; sku: string; seo: Seo | null; aiAccepted: string[]; listing?: Listing
}
const blank = (): Draft => ({ name: { ar: '', en: '' }, desc: { ar: '', en: '' }, category: 'gifts', price: '', was: '', stock: '10', leadHours: '24', occasions: ['birthday'], recipients: ['friend'], ages: [], sizes: [], sizesTouched: false, imageUrl: null, gallery: [], active: true, sku: '', seo: null, aiAccepted: [] })
const seoFilled = (s: Seo | null) => !!s && !!(s.title.ar || s.title.en || s.description.ar || s.description.en || s.keywords.length)
const FILTERS = ['all', 'draft', 'review', 'action', 'published'] as const

export function Catalog({ as, onGo }: { as?: string; onGo?: (tab: string) => void }) {
  const { tx, l, money, num } = useI18n()
  const list = useResource<{ items: any[]; rules: Rules }>('/merchant/products', [], as)
  const { run, busy } = useAction()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [ledgerFor, setLedgerFor] = useState<string | null>(null)
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all')
  const [q, setQ] = useState('')
  const edit = (p: any) => setDraft({
    id: p.id, name: p.name, desc: p.desc, category: p.cat, price: String(p.price), was: p.was ? String(p.was) : '', stock: String(p.stock), leadHours: String(p.leadHours),
    occasions: p.occasions, recipients: p.recipients, ages: p.ages ?? [], imageUrl: p.art?.url ?? null, gallery: p.listing?.gallery ?? [], active: p.active !== false,
    sizes: (p.variants?.[0]?.options ?? []).map((o: any) => ({ ar: o.label.ar, en: o.label.en, delta: String(o.delta) })), sizesTouched: false,
    sku: p.listing?.sku ?? '', seo: p.listing?.seo ?? null, aiAccepted: [], listing: p.listing,
  })
  const after = async () => { await list.reload(); await bootstrapCatalog() }
  const act = (p: any, path: string, ok: string, method = 'POST') => run(() => send(method, `/merchant/products/${p.id}${path}`, undefined, as), ok).then(after)
  const items = useMemo(() => (list.data?.items ?? []).filter((p) => {
    const s: string = p.listing?.status ?? 'published'
    const inFilter = filter === 'all' || (filter === 'draft' && s === 'draft') || (filter === 'review' && (s === 'submitted' || s === 'in_review' || p.listing?.revision)) ||
      (filter === 'action' && (s === 'changes_requested' || s === 'rejected' || s === 'approved' || ['changes_requested', 'rejected'].includes(p.listing?.revision?.status))) || (filter === 'published' && s === 'published')
    const text = `${p.name.ar} ${p.name.en} ${p.listing?.sku ?? ''}`.toLowerCase()
    return inFilter && (!q || text.includes(q.toLowerCase()))
  }), [list.data, filter, q])
  const count = (f: (typeof FILTERS)[number]) => (list.data?.items ?? []).filter((p) => {
    const s = p.listing?.status
    return f === 'draft' ? s === 'draft' : f === 'review' ? s === 'submitted' || s === 'in_review' || !!p.listing?.revision : f === 'action' ? ['changes_requested', 'rejected', 'approved'].includes(s) || ['changes_requested', 'rejected'].includes(p.listing?.revision?.status) : f === 'published' ? s === 'published' : true
  }).length
  const fLabel = { all: tx('الكل', 'All'), draft: tx('مسودات', 'Drafts'), review: tx('قيد المراجعة', 'In review'), action: tx('بحاجة لإجراء', 'Needs action'), published: tx('منشورة', 'Published') }
  return (
    <>
      <OnboardingChecklist as={as} onGo={onGo} />
      <Panel title={tx(`كتالوج المتجر (${list.data?.items.length ?? 0})`, `Store catalogue (${list.data?.items.length ?? 0})`)}
        action={<div className="flex flex-wrap gap-2"><Btn variant="outline" onClick={() => setImporting(true)}>{tx('استيراد Excel / CSV', 'Import Excel / CSV')}</Btn><Btn onClick={() => setDraft(blank())}>{tx('منتج جديد', 'New product')}</Btn></div>}>
        {list.data?.rules?.requireReview && <p className="mb-3 rounded-2xl bg-cream-50 px-4 py-2.5 text-xs text-cocoa">{tx('المنتجات الجديدة تُراجع من فريق لمّة قبل النشر. تعديل السعر أو الصور أو الاسم أو الوصف لمنتج منشور يُراجع قبل ظهوره، ويبقى الإصدار المعتمد ظاهراً للعملاء حتى الاعتماد. المخزون ووقت التجهيز والإتاحة تُطبَّق فوراً.', 'New products are reviewed by LAMMA before publishing. Changes to the price, photos, name or description of a live product are reviewed first — customers keep seeing the approved version meanwhile. Stock, preparation time and availability apply at once.')}</p>}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {FILTERS.map((f) => <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={cx('rounded-full px-3 py-1.5 text-xs', filter === f ? 'bg-green text-cream-50' : 'bg-cream-50 text-green hover:bg-green/5')}>{fLabel[f]} ({count(f)})</button>)}
          <input aria-label={tx('بحث', 'Search')} placeholder={tx('بحث بالاسم أو SKU', 'Search name or SKU')} className={cx(inputCls, 'h-9 max-w-[220px] text-sm')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {!list.data ? <Loading error={list.error} /> : (
          <Table head={[tx('المنتج', 'Product'), tx('السعر', 'Price'), tx('المخزون', 'Stock'), tx('حالة النشر', 'Publishing'), '']} empty={tx('لا توجد منتجات هنا — أضف منتجاً أو استورد ملفاً', 'No products here — add one or import a file')}>
            {items.map((p) => {
              const L: Listing | undefined = p.listing
              const s = L?.status ?? 'published'
              return (
                <tr key={p.id} data-product={p.id}>
                  <Td><div className="flex items-center gap-3"><div className="h-12 w-10 shrink-0 overflow-hidden rounded-lg"><ProductArt art={p.art} className="h-full w-full" /></div><div><div className="font-medium text-green">{l(p.name)}</div><div className="text-xs text-ink/45">{l(CATEGORIES.find((c) => c.id === p.cat)?.name ?? { ar: p.cat, en: p.cat })}{L?.sku && <span dir="ltr"> · {L.sku}</span>}</div></div></div></Td>
                  <Td>{money(p.price)}{p.was && <div className="text-xs text-ink/40 line-through">{money(p.was)}</div>}</Td>
                  <Td><span className={cx(p.stock <= 5 && 'font-semibold text-blush-700')}>{num(p.stock)}</span>{!p.active && <div className="text-[11px] text-ink/45">{tx('غير متاح', 'Unavailable')}</div>}</Td>
                  <Td>
                    <div className="flex flex-col items-start gap-1">
                      <Badge tone={statusTone(s)}>{statusLabel(s, tx)}</Badge>
                      {L?.blocked && <Badge tone="coral">{tx('موقوف من المنصة', 'Suspended by LAMMA')}</Badge>}
                      {L?.revision && <Badge tone={['changes_requested', 'rejected'].includes(L.revision.status) ? 'coral' : 'gold'}>{tx('تعديل', 'Change')}: {statusLabel(L.revision.status, tx)}</Badge>}
                      {(L?.note || L?.revision?.note || L?.blockReason) && <span className="max-w-[260px] text-[11px] text-blush-700">“{L?.revision?.note ?? L?.blockReason ?? L?.note}”</span>}
                    </div>
                  </Td>
                  <Td><div className="flex flex-wrap gap-1.5">
                    <Btn small variant="outline" onClick={() => edit(p)}>{tx('تعديل', 'Edit')}</Btn>
                    {['draft', 'changes_requested', 'rejected'].includes(s) && <Btn small disabled={busy} onClick={() => void act(p, '/submit', tx('أُرسل للمراجعة', 'Submitted for review'))}>{tx('إرسال للمراجعة', 'Submit for review')}</Btn>}
                    {s === 'submitted' && <Btn small variant="ghost" disabled={busy} onClick={() => void act(p, '/withdraw', tx('سُحب إلى المسودات', 'Moved back to drafts'))}>{tx('سحب', 'Withdraw')}</Btn>}
                    {s === 'approved' && <Btn small disabled={busy} onClick={() => void act(p, '/publish', tx('نُشر المنتج', 'Published'))}>{tx('نشر الآن', 'Publish now')}</Btn>}
                    {L?.revision && <Btn small variant="ghost" disabled={busy} onClick={() => { if (confirm(tx('تجاهل التعديل المعلّق؟', 'Discard the pending change?'))) void act(p, '/revision', tx('تم تجاهل التعديل', 'Change discarded'), 'DELETE') }}>{tx('تجاهل التعديل', 'Discard change')}</Btn>}
                    <Btn small variant="ghost" onClick={() => setHistoryFor(p.id)}>{tx('السجل', 'History')}</Btn>
                    <Btn small variant="ghost" onClick={() => setLedgerFor(p.id)}>{tx('المخزون', 'Stock')}</Btn>
                    {p.active && <Btn small variant="danger" disabled={busy} onClick={() => { if (confirm(tx('أرشفة المنتج؟ يبقى في الطلبات السابقة.', 'Archive this product? It stays in past orders.'))) void run(() => send('DELETE', `/merchant/products/${p.id}`, undefined, as), tx('أُرشف المنتج', 'Archived')).then(after) }}>{tx('أرشفة', 'Archive')}</Btn>}
                  </div></Td>
                </tr>
              )
            })}
          </Table>
        )}
      </Panel>
      <Modal open={!!draft} wide title={draft?.id ? tx('تعديل منتج', 'Edit product') : tx('منتج جديد', 'New product')} onClose={() => setDraft(null)}>
        {draft && <ProductEditor draft={draft} setDraft={setDraft} as={as} rules={list.data?.rules} onSaved={async () => { setDraft(null); await after() }} />}
      </Modal>
      <Modal open={!!ledgerFor} title={tx('حركة المخزون', 'Stock history')} onClose={() => setLedgerFor(null)}>{ledgerFor && <Ledger id={ledgerFor} as={as} />}</Modal>
      <Modal open={!!historyFor} title={tx('سجل النشر والمراجعة', 'Publishing history')} onClose={() => setHistoryFor(null)}>{historyFor && <History path={`/merchant/products/${historyFor}/history`} as={as} />}</Modal>
      <Modal open={importing} wide title={tx('استيراد المنتجات من Excel أو CSV', 'Import products from Excel or CSV')} onClose={() => setImporting(false)}>
        {importing && <ImportWizard as={as} onDone={async () => { await after() }} onClose={() => setImporting(false)} />}
      </Modal>
    </>
  )
}

export function History({ path, as, items: given }: { path?: string; as?: string; items?: any[] }) {
  const { tx, lang } = useI18n()
  const r = useResource<{ items: any[] }>(given ? null : path ?? null, [], as)
  const items = given ?? r.data?.items
  if (!items) return <Loading error={r.error} />
  const action = (a: string) => ({
    create: tx('إنشاء مسودة', 'Draft created'), admin_create: tx('أنشأه فريق لمّة', 'Created by LAMMA'), import: tx('استيراد من ملف', 'Imported from file'), submit: tx('إرسال للمراجعة', 'Submitted'),
    auto_approve: tx('اعتماد تلقائي', 'Auto-approved'), withdraw: tx('سحب', 'Withdrawn'), claim: tx('بدء المراجعة', 'Review started'), approve: tx('اعتماد', 'Approved'), reject: tx('رفض', 'Rejected'),
    request_changes: tx('طلب تعديلات', 'Changes requested'), publish: tx('نشر', 'Published'), revision_submit: tx('تعديل بانتظار المراجعة', 'Change submitted'), revision_claim: tx('بدء مراجعة التعديل', 'Change review started'),
    revision_approve: tx('اعتماد التعديل', 'Change approved'), revision_reject: tx('رفض التعديل', 'Change rejected'), revision_request_changes: tx('طلب تعديل على التغيير', 'Change sent back'),
    revision_discard: tx('تجاهل التعديل', 'Change discarded'), admin_edit: tx('تعديل من فريق لمّة', 'Edited by LAMMA'), resubmit_after_edit: tx('أعيد للمراجعة بعد تعديل', 'Back to review after edit'),
  } as Record<string, string>)[a] ?? a
  return (
    <ol className="space-y-2">{items.map((e) => (
      <li key={e.id} className="rounded-2xl bg-white px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-green">{action(e.action)}</span><span className="text-xs text-ink/45">{fmtDate(e.createdAt, lang)}</span></div>
        <div className="text-xs text-ink/55">{e.actorKind === 'admin' ? tx('فريق لمّة', 'LAMMA team') : e.actorKind === 'system' ? tx('النظام', 'System') : tx('المتجر', 'Store')}{e.actorName ? ` · ${e.actorName}` : ''}{e.to ? ` → ${statusLabel(e.to, tx)}` : ''}</div>
        {e.note && <p className="mt-1 text-xs text-blush-700">“{e.note}”</p>}
        {e.changes && !e.changes.fields && <p className="mt-1 text-[11px] text-ink/50">{Object.keys(e.changes).map((f) => fieldLabel(f, tx)).join('، ')}</p>}
      </li>
    ))}{!items.length && <li className="text-sm text-ink/45">—</li>}</ol>
  )
}

/* ---------------- product editor ---------------- */
function ProductEditor({ draft, setDraft, as, rules, onSaved }: { draft: Draft; setDraft: (d: Draft) => void; as?: string; rules?: Rules; onSaved: () => void }) {
  const { tx, lang, l } = useI18n()
  const { run, busy } = useAction()
  const toast = useStore((s) => s.showToast)
  const isAdmin = useStore((s) => s.user?.role === 'admin')
  const [uploading, setUploading] = useState(false)
  const [assist, setAssist] = useState<any>(null)
  const [showSeo, setShowSeo] = useState(!!draft.seo)
  const [catTouched, setCatTouched] = useState(!!draft.id)
  const d = draft
  const set = (p: Partial<Draft>) => setDraft({ ...d, ...p })
  const num = (s: string) => s.replace(/[^\d.]/g, '')
  const status = d.listing?.status
  const valid = d.name.ar && d.name.en && Number(d.price) > 0 && d.occasions.length && d.recipients.length && (!d.was || Number(d.was) > Number(d.price))
  const complete = valid && d.desc.ar && d.desc.en && (!rules?.requireImage || d.imageUrl || d.listing)
  const body = () => ({
    name: d.name, desc: d.desc, category: d.category, price: Number(d.price), was: d.was ? Number(d.was) : null, stock: Number(d.stock || 0), leadHours: Number(d.leadHours || 24),
    occasions: d.occasions, recipients: d.recipients, ages: d.ages.length ? d.ages : null, imageUrl: d.imageUrl, gallery: d.gallery, active: d.active, sku: d.sku.trim() || null, seo: seoFilled(d.seo) ? d.seo : null,
    ...(d.sizesTouched || !d.id ? { variants: d.sizes.length ? [{ key: 'size', label: { ar: 'الحجم', en: 'Size' }, options: d.sizes.map((s, i) => ({ id: `o${i + 1}`, label: { ar: s.ar || s.en, en: s.en || s.ar }, delta: Number(s.delta || 0) })) }] : [] } : {}),
    ...(d.aiAccepted.length ? { aiAccepted: d.aiAccepted } : {}),
  })
  const save = (submit: boolean) => run(async () => {
    const r: any = d.id ? await send('PATCH', `/merchant/products/${d.id}`, { ...body(), ...(submit ? { submit: true } : {}) }, as) : await send('POST', '/merchant/products', { ...body(), ...(submit ? { submit: true } : {}) }, as)
    const st = r.product.listing.status
    toast(r.heldForReview?.length ? tx(`حُفظ. تعديل (${r.heldForReview.map((f: string) => fieldLabel(f, tx)).join('، ')}) بانتظار المراجعة — الإصدار الحالي يبقى ظاهراً`, `Saved. Change to ${r.heldForReview.map((f: string) => fieldLabel(f, tx)).join(', ')} awaits review — the current version stays live`)
      : st === 'published' ? tx('حُفظ — ظاهر في المتجر', 'Saved — live on the storefront') : st === 'submitted' ? tx('حُفظ وأُرسل للمراجعة', 'Saved and submitted for review') : tx('حُفظ كمسودة', 'Saved as draft'))
  }).then((ok) => ok && onSaved())
  const onFile = async (f: File | undefined, gallery = false) => {
    if (!f) return
    setUploading(true)
    try { const url = await uploadImage(f, as); set(gallery ? { gallery: [...d.gallery, url].slice(0, 8) } : { imageUrl: url }) } catch (e) { toast(e instanceof ApiError ? e.text(lang) : 'Upload failed') } finally { setUploading(false) }
  }
  const askAssist = () => run(async () => {
    setAssist(await send('POST', '/merchant/ai/product-assist', { name: { ar: d.name.ar || d.name.en, en: d.name.en || d.name.ar }, desc: d.desc, ...(catTouched ? { category: d.category } : {}), leadHours: Number(d.leadHours || 24), hasVariants: d.sizes.length > 0 }, as))
  })
  const accept = (field: string, patch: Partial<Draft>) => set({ ...patch, aiAccepted: [...new Set([...d.aiAccepted, field])] })
  const live = status === 'published'
  const reviewFields = rules && !isAdmin && rules.requireReview ? Object.entries(rules.reapprove).filter(([k, v]) => v === true && k !== 'priceThresholdPct').map(([k]) => k) : []
  return (
    <div className="space-y-4">
      {d.listing && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm">
          <Badge tone={statusTone(d.listing.status)}>{statusLabel(d.listing.status, tx)}</Badge>
          {d.listing.note && <span className="text-blush-700">“{d.listing.note}”</span>}
          {d.listing.revision && <span className="text-cocoa">{tx('تعديل معلّق', 'Pending change')}: {d.listing.revision.fields.map((f) => fieldLabel(f, tx)).join('، ')} ({statusLabel(d.listing.revision.status, tx)}){d.listing.revision.note && <> — “{d.listing.revision.note}”</>}</span>}
        </div>
      )}
      {live && reviewFields.length > 0 && <p className="rounded-2xl bg-gold-100/60 px-4 py-2 text-xs text-cocoa">{tx(`تغييرات ${reviewFields.map((k) => ({ price: `السعر (أكثر من ${rules!.reapprove.priceThresholdPct}٪)`, images: 'الصور', name: 'الاسم', description: 'الوصف وSEO', category: 'القسم', variants: 'الخيارات', occasions: 'المناسبات' } as Record<string, string>)[k]).join('، ')} تُراجع قبل ظهورها للعملاء.`, `Changes to ${reviewFields.map((k) => (k === 'price' ? `price (more than ${rules!.reapprove.priceThresholdPct}%)` : k)).join(', ')} are reviewed before customers see them.`)}</p>}
      <div className="grid gap-4 sm:grid-cols-[150px_1fr]">
        <div>
          <div className="aspect-[4/5] overflow-hidden rounded-2xl bg-cream">{d.imageUrl ? <img src={d.imageUrl} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center p-2 text-center text-xs text-ink/40">{d.id ? tx('الصورة الحالية', 'Current photo') : tx('بدون صورة', 'No photo')}</div>}</div>
          <label className="mt-2 block cursor-pointer rounded-full border border-green/20 py-1.5 text-center text-xs text-green hover:border-green/50">{uploading ? tx('جارٍ الرفع…', 'Uploading…') : tx('رفع الصورة الرئيسية', 'Upload main photo')}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} /></label>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {d.gallery.map((g, i) => <div key={g} className="relative aspect-square overflow-hidden rounded-lg bg-cream"><img src={g} alt="" className="h-full w-full object-cover" /><button aria-label="remove" onClick={() => set({ gallery: d.gallery.filter((_, j) => j !== i) })} className="absolute end-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white/90 text-[10px] text-blush-700">✕</button></div>)}
            {d.gallery.length < 8 && <label className="grid aspect-square cursor-pointer place-items-center rounded-lg border border-dashed border-green/25 text-lg text-green/60 hover:border-green/50" title={tx('صور إضافية', 'Extra photos')}>+<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0], true)} /></label>}
          </div>
          <p className="mt-1 text-[11px] text-ink/40">{tx('صور إضافية (حتى ٨)', 'Extra photos (up to 8)')}</p>
        </div>
        <div className="space-y-3">
          <LField label={tx('الاسم', 'Name')} value={d.name} onChange={(v) => set({ name: v })} />
          <LField label={tx('الوصف', 'Description')} value={d.desc} onChange={(v) => set({ desc: v })} textarea />
          <div className="flex flex-wrap items-center gap-2">
            <Btn small variant="outline" disabled={busy || !(d.name.ar || d.name.en)} onClick={() => void askAssist()}>✦ {tx('اقترح بالمساعد', 'Ask the assistant')}</Btn>
            <span className="text-[11px] text-ink/45">{tx('مساعد قائم على قواعد (محاكاة للذكاء الاصطناعي) — لا يقترح أسعاراً ولا يحفظ شيئاً دون موافقتك', 'Rule-based assistant (simulated AI) — never suggests prices and saves nothing without your approval')}</span>
          </div>
        </div>
      </div>
      {assist && (
        <div className="space-y-3 rounded-2xl border border-gold/40 bg-white p-4 text-sm" aria-label="assistant suggestions">
          <div className="flex items-center justify-between"><span className="font-medium text-green">✦ {tx('اقتراحات المساعد', 'Assistant suggestions')} <Badge tone="gold">{tx('محاكاة', 'Simulated')}</Badge></span><button className="text-xs text-ink/50" onClick={() => setAssist(null)}>{tx('إغلاق', 'Close')}</button></div>
          <p className="text-[11px] text-ink/50">{l(assist.notice)}</p>
          <div className="rounded-xl bg-cream-50 p-3"><p dir="rtl">{assist.desc.ar}</p><p dir="ltr" className="mt-1 text-ink/70">{assist.desc.en}</p><Btn small variant="outline" onClick={() => accept('desc', { desc: assist.desc })}>{tx('اعتماد الوصف', 'Use description')}</Btn></div>
          {assist.categories.length > 0 && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-ink/55">{tx('القسم المقترح', 'Suggested category')}:</span>{assist.categories.map((c: any) => <Btn key={c.id} small variant={d.category === c.id ? 'primary' : 'outline'} onClick={() => { setCatTouched(true); accept('category', { category: c.id }) }}>{l(c.name)}</Btn>)}</div>}
          {assist.occasions.length > 0 && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-ink/55">{tx('المناسبات', 'Occasions')}:</span>{assist.occasions.map((o: any) => <span key={o.id} className="rounded-full bg-cream-50 px-2 py-0.5 text-xs">{l(o.name)}</span>)}<Btn small variant="outline" onClick={() => accept('occasions', { occasions: assist.occasions.map((o: any) => o.id) })}>{tx('اعتماد', 'Use')}</Btn></div>}
          {assist.recipients.length > 0 && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-ink/55">{tx('لمن', 'For')}:</span>{assist.recipients.map((o: any) => <span key={o.id} className="rounded-full bg-cream-50 px-2 py-0.5 text-xs">{l(o.name)}</span>)}<Btn small variant="outline" onClick={() => accept('recipients', { recipients: assist.recipients.map((o: any) => o.id) })}>{tx('اعتماد', 'Use')}</Btn></div>}
          <div className="rounded-xl bg-cream-50 p-3 text-xs"><div className="font-medium text-green">SEO</div><div>{assist.seo.title.ar} · <span dir="ltr">{assist.seo.title.en}</span></div><div className="text-ink/60">{assist.seo.keywords.join('، ')}</div><Btn small variant="outline" onClick={() => { accept('seo', { seo: assist.seo }); setShowSeo(true) }}>{tx('اعتماد بيانات SEO', 'Use SEO data')}</Btn></div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Field label={tx('القسم', 'Category')}><select className={inputCls} value={d.category} onChange={(e) => { setCatTouched(true); set({ category: e.target.value }) }}>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{lang === 'ar' ? c.name.ar : c.name.en}</option>)}</select></Field>
        <Field label={tx('السعر (ر.س)', 'Price (SAR)')}><input dir="ltr" className={inputCls} value={d.price} onChange={(e) => set({ price: num(e.target.value) })} /></Field>
        <Field label={tx('السعر قبل الخصم', 'Was (before discount)')} hint={tx('اتركه فارغاً بدون خصم', 'Empty = no discount')}><input dir="ltr" className={inputCls} value={d.was} onChange={(e) => set({ was: num(e.target.value) })} /></Field>
        <Field label={tx('المخزون', 'Stock')}><input dir="ltr" className={inputCls} value={d.stock} onChange={(e) => set({ stock: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label={tx('وقت التجهيز (ساعة)', 'Prep time (h)')}><input dir="ltr" className={inputCls} value={d.leadHours} onChange={(e) => set({ leadHours: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label={tx('الإتاحة', 'Availability')}><select className={inputCls} value={d.active ? '1' : '0'} onChange={(e) => set({ active: e.target.value === '1' })}><option value="1">{tx('متاح للطلب', 'Available')}</option><option value="0">{tx('غير متاح مؤقتاً', 'Paused')}</option></select></Field>
      </div>
      <Field label={tx('رمز المنتج (SKU)', 'SKU')} hint={tx('فريد داخل متجرك — يُستخدم لكشف التكرار وتحديث المنتجات عبر الاستيراد', 'Unique in your store — used to detect duplicates and update via import')}><input dir="ltr" className={cx(inputCls, 'max-w-xs')} value={d.sku} onChange={(e) => set({ sku: e.target.value.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) })} /></Field>
      <Field label={tx('المناسبات', 'Occasions')}><Chips options={OCCASIONS} value={d.occasions} onChange={(v) => set({ occasions: v })} /></Field>
      <Field label={tx('لمن تناسب', 'Suitable for')}><Chips options={RECIPIENTS} value={d.recipients} onChange={(v) => set({ recipients: v })} /></Field>
      <Field label={tx('الفئة العمرية (للألعاب والأطفال)', 'Age groups (toys & kids)')}><Chips options={AGE_GROUPS} value={d.ages} onChange={(v) => set({ ages: v })} /></Field>
      <div className="rounded-2xl bg-white p-4">
        <div className="mb-2 flex items-center justify-between"><span className="text-sm font-medium text-green">{tx('الأحجام / الخيارات (اختياري)', 'Sizes / options (optional)')}</span><Btn small variant="outline" onClick={() => set({ sizes: [...d.sizes, { ar: '', en: '', delta: '0' }], sizesTouched: true })}>{tx('إضافة خيار', 'Add option')}</Btn></div>
        {d.sizes.map((s, i) => (
          <div key={i} className="mb-2 grid grid-cols-[1fr_1fr_100px_auto] gap-2">
            <input aria-label="option ar" className={inputCls} placeholder="عربي" value={s.ar} onChange={(e) => set({ sizes: d.sizes.map((x, j) => (j === i ? { ...x, ar: e.target.value } : x)), sizesTouched: true })} />
            <input aria-label="option en" dir="ltr" className={inputCls} placeholder="English" value={s.en} onChange={(e) => set({ sizes: d.sizes.map((x, j) => (j === i ? { ...x, en: e.target.value } : x)), sizesTouched: true })} />
            <input aria-label="price add" dir="ltr" className={inputCls} placeholder="+SAR" value={s.delta} onChange={(e) => set({ sizes: d.sizes.map((x, j) => (j === i ? { ...x, delta: num(e.target.value) } : x)), sizesTouched: true })} />
            <Btn small variant="ghost" onClick={() => set({ sizes: d.sizes.filter((_, j) => j !== i), sizesTouched: true })}>✕</Btn>
          </div>
        ))}
        {d.sizes.length > 0 && <p className="text-xs text-ink/45">{tx('الخيار الأول هو الافتراضي؛ الرقم = الزيادة على السعر.', 'The first option is the default; the number is added to the price.')}</p>}
      </div>
      <div className="rounded-2xl bg-white p-4">
        <button className="text-sm font-medium text-green" onClick={() => { setShowSeo(!showSeo); if (!d.seo) set({ seo: { title: { ar: '', en: '' }, description: { ar: '', en: '' }, keywords: [] } }) }}>{showSeo ? '▾' : '▸'} {tx('محركات البحث (SEO)', 'Search engines (SEO)')}</button>
        {showSeo && d.seo && <div className="mt-3 space-y-3">
          <LField label={tx('عنوان الصفحة', 'Page title')} value={d.seo.title} onChange={(v) => set({ seo: { ...d.seo!, title: v } })} />
          <LField label={tx('وصف الصفحة', 'Meta description')} value={d.seo.description} onChange={(v) => set({ seo: { ...d.seo!, description: v } })} textarea />
          <Field label={tx('كلمات مفتاحية (مفصولة بفاصلة)', 'Keywords (comma-separated)')}><input className={inputCls} value={d.seo.keywords.join(', ')} onChange={(e) => set({ seo: { ...d.seo!, keywords: e.target.value.split(/[,،]/).map((x) => x.trim()).filter(Boolean).slice(0, 15) } })} /></Field>
        </div>}
      </div>
      <div className="flex flex-wrap gap-2">
        {(isAdmin || live || status === 'submitted' || status === 'in_review' || status === 'approved') ? (
          <Btn disabled={busy || uploading || !valid} onClick={() => void save(false)}>{isAdmin && !d.id ? tx('حفظ ونشر (باسم المتجر)', 'Save & publish (for the store)') : tx('حفظ التعديلات', 'Save changes')}</Btn>
        ) : (<>
          <Btn variant="outline" disabled={busy || uploading || !valid} onClick={() => void save(false)}>{tx('حفظ كمسودة', 'Save draft')}</Btn>
          <Btn disabled={busy || uploading || !complete} onClick={() => void save(true)}>{tx('حفظ وإرسال للمراجعة', 'Save & submit for review')}</Btn>
        </>)}
        {!complete && !isAdmin && !live && <span className="self-center text-xs text-ink/45">{tx('للإرسال: الوصف بالعربي والإنجليزي وصورة رئيسية', 'To submit: Arabic & English description and a main photo')}</span>}
      </div>
    </div>
  )
}

function Ledger({ id, as }: { id: string; as?: string }) {
  const { tx, lang } = useI18n()
  const r = useResource<{ stock: number; items: any[] }>(`/merchant/products/${id}/inventory`, [], as)
  const reason = (x: string) => ({ opening_balance: tx('رصيد افتتاحي', 'Opening balance'), order_reserve: tx('طلب', 'Order'), order_release: tx('إرجاع للمخزون', 'Released'), store_adjust: tx('تعديل يدوي', 'Manual adjust'), import: tx('استيراد ملف', 'File import') } as Record<string, string>)[x] ?? x
  if (!r.data) return <Loading error={r.error} />
  return (
    <div><p className="mb-3 text-sm text-green">{tx('المخزون الحالي', 'Current stock')}: <strong>{r.data.stock}</strong></p>
      <Table head={[tx('الوقت', 'Time'), tx('السبب', 'Reason'), tx('التغيير', 'Change'), tx('بعده', 'After')]}>
        {r.data.items.map((m) => <tr key={m.id}><Td className="text-xs">{fmtDate(m.createdAt, lang)}</Td><Td>{reason(m.reason)} {m.orderId && <span dir="ltr" className="text-xs text-ink/45">{m.orderId}</span>}</Td><Td><span dir="ltr" className={m.delta < 0 ? 'text-blush-700' : 'text-green'}>{m.delta > 0 ? '+' : ''}{m.delta}</span></Td><Td>{m.stockAfter ?? '—'}</Td></tr>)}
      </Table></div>
  )
}

/* ---------------- Excel / CSV import ---------------- */
type ImportRow = { row: number; status: 'new' | 'update' | 'duplicate' | 'error'; sku: string | null; name: string; errors: string[]; warnings: string[]; input: any }
function ImportWizard({ as, onDone, onClose }: { as?: string; onDone: () => Promise<void>; onClose: () => void }) {
  const { tx, money } = useI18n()
  const toast = useStore((s) => s.showToast)
  const { run, busy } = useAction()
  const [file, setFile] = useState<File | null>(null)
  const [photos, setPhotos] = useState<Record<string, string>>({})
  const [uploading, setUploading] = useState(0)
  const [mode, setMode] = useState<'skip' | 'update'>('skip')
  const [preview, setPreview] = useState<{ import: { id: string; summary: Record<string, number> }; rows: ImportRow[] } | null>(null)
  const [submit, setSubmit] = useState(true)
  const [result, setResult] = useState<any>(null)
  const [show, setShow] = useState<'all' | 'error' | 'ok'>('all')
  const onPhotos = async (files: FileList | null) => {
    if (!files) return
    const list = [...files].slice(0, 100)
    setUploading(list.length)
    const out = { ...photos }
    for (const f of list) {
      try { out[f.name] = await uploadImage(f, as) } catch (e) { toast(`${f.name}: ${e instanceof ApiError ? e.text('ar') : 'upload failed'}`) }
      setUploading((n) => n - 1)
    }
    setPhotos(out)
  }
  const doPreview = () => run(async () => {
    setPreview(await postForm('/merchant/imports/preview', { file: file!, mode, images: JSON.stringify(photos) }, as))
  })
  const commit = () => run(async () => {
    const r = await send('POST', `/merchant/imports/${preview!.import.id}/commit`, { submit }, as)
    setResult(r); await onDone()
  }, tx('اكتمل الاستيراد', 'Import complete'))
  const tone = (s: string) => ({ new: 'green', update: 'gold', duplicate: 'grey', error: 'coral' } as const)[s as 'new']
  const sLabel = (s: string) => ({ new: tx('جديد', 'New'), update: tx('تحديث', 'Update'), duplicate: tx('مكرر — سيُتجاهل', 'Duplicate — skipped'), error: tx('خطأ', 'Error') } as Record<string, string>)[s]

  if (result) return (
    <div className="space-y-3 text-sm" role="status">
      <p className="text-green">{tx(`أُنشئ ${result.created} منتج، وحُدّث ${result.updated}، وتُجوهل ${result.skipped}.`, `Created ${result.created}, updated ${result.updated}, skipped ${result.skipped}.`)}</p>
      {result.submitted > 0 && <p>{tx(`أُرسل ${result.submitted} منتج للمراجعة.`, `${result.submitted} sent for review.`)}</p>}
      {result.notSubmitted?.length > 0 && <p className="text-cocoa">{tx(`${result.notSubmitted.length} منتج بقي كمسودة لنقص الصورة أو الوصف — أكملها ثم أرسلها.`, `${result.notSubmitted.length} stayed as drafts (missing photo or description) — complete and submit them.`)}</p>}
      {result.heldForReview > 0 && <p className="text-cocoa">{tx(`${result.heldForReview} تحديث لمنتجات منشورة بانتظار المراجعة.`, `${result.heldForReview} updates to live products await review.`)}</p>}
      <Btn onClick={onClose}>{tx('تم', 'Done')}</Btn>
    </div>
  )
  if (preview) {
    const rows = preview.rows.filter((r) => show === 'all' || (show === 'error' ? r.status === 'error' : r.status !== 'error'))
    const S = preview.import.summary
    const actionable = S.new + S.update
    return (
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-2" aria-label="import summary">
          <Badge tone="green">{tx('جديد', 'New')}: {S.new}</Badge><Badge tone="gold">{tx('تحديث', 'Update')}: {S.update}</Badge><Badge>{tx('مكرر', 'Duplicate')}: {S.duplicate}</Badge><Badge tone="coral">{tx('أخطاء', 'Errors')}: {S.error}</Badge><Badge>{tx('تنبيهات', 'Warnings')}: {S.warnings}</Badge>
        </div>
        <div className="flex gap-2">{(['all', 'ok', 'error'] as const).map((f) => <button key={f} onClick={() => setShow(f)} className={cx('rounded-full px-3 py-1 text-xs', show === f ? 'bg-green text-cream-50' : 'bg-white text-green')}>{{ all: tx('الكل', 'All'), ok: tx('صالحة', 'Valid'), error: tx('بها أخطاء', 'With errors') }[f]}</button>)}</div>
        <div className="max-h-[45vh] overflow-y-auto rounded-2xl bg-white">
          <Table head={['#', tx('المنتج', 'Product'), tx('السعر', 'Price'), tx('الحالة', 'Status'), tx('ملاحظات', 'Notes')]}>
            {rows.map((r) => (
              <tr key={r.row}>
                <Td className="text-xs text-ink/45">{r.row}</Td>
                <Td><div className="flex items-center gap-2">{r.input?.imageUrl ? <img src={r.input.imageUrl} alt="" className="h-9 w-9 rounded-md object-cover" /> : <span className="grid h-9 w-9 place-items-center rounded-md bg-cream text-[10px] text-ink/35">—</span>}<div><div className="text-green">{r.name}</div>{r.sku && <div dir="ltr" className="text-[11px] text-ink/45">{r.sku}</div>}</div></div></Td>
                <Td>{r.input ? money(r.input.price) : '—'}</Td>
                <Td><Badge tone={tone(r.status)}>{sLabel(r.status)}</Badge></Td>
                <Td><ul className="space-y-0.5 text-[11px]">{r.errors.map((e, i) => <li key={`e${i}`} className="text-blush-700">✕ {e}</li>)}{r.warnings.map((w, i) => <li key={`w${i}`} className="text-cocoa">! {w}</li>)}</ul></Td>
              </tr>
            ))}
          </Table>
        </div>
        <label className="flex items-center gap-2 text-sm text-green"><input type="checkbox" checked={submit} onChange={(e) => setSubmit(e.target.checked)} /> {tx('أرسل المنتجات المكتملة للمراجعة مباشرة (الناقصة تبقى مسودات)', 'Submit complete products for review right away (incomplete ones stay as drafts)')}</label>
        <div className="flex flex-wrap gap-2">
          <Btn disabled={busy || !actionable} onClick={() => void commit()}>{tx(`استيراد ${actionable} منتج`, `Import ${actionable} products`)}</Btn>
          <Btn variant="ghost" onClick={() => setPreview(null)}>{tx('رجوع', 'Back')}</Btn>
          {S.error > 0 && <span className="self-center text-xs text-ink/50">{tx('الصفوف التي بها أخطاء لن تُستورد — صحّحها في الملف وأعد الرفع.', 'Rows with errors will not be imported — fix them in the file and upload again.')}</span>}
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-4 text-sm">
      <ol className="space-y-4">
        <li><div className="font-medium text-green">١. {tx('نزّل القالب واملأه', 'Download the template and fill it in')}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Btn small variant="outline" onClick={() => void downloadFile('/merchant/imports/template?format=xlsx', 'lamma-products-template.xlsx', as).catch(() => toast(tx('تعذّر التنزيل', 'Download failed')))}>{tx('قالب Excel', 'Excel template')}</Btn>
            <Btn small variant="outline" onClick={() => void downloadFile('/merchant/imports/template?format=csv', 'lamma-products-template.csv', as).catch(() => toast(tx('تعذّر التنزيل', 'Download failed')))}>{tx('قالب CSV', 'CSV template')}</Btn>
          </div>
          <p className="mt-1 text-xs text-ink/50">{tx('ورقة Values تحتوي الأقسام والمناسبات المسموحة. الحد الأقصى ٥٠٠ منتج في الملف.', 'The Values sheet lists allowed categories and occasions. Up to 500 products per file.')}</p></li>
        <li><div className="font-medium text-green">٢. {tx('ارفع صور المنتجات (اختياري)', 'Upload product photos (optional)')}</div>
          <p className="text-xs text-ink/50">{tx('اكتب اسم ملف الصورة في عمود image (مثل rose-box.jpg) وسنربطه تلقائياً، أو ضع رابط https.', 'Put the photo file name in the image column (e.g. rose-box.jpg) and it is matched automatically — or use an https link.')}</p>
          <label className="mt-2 inline-block cursor-pointer rounded-full border border-green/20 px-4 py-1.5 text-xs text-green hover:border-green/50">{uploading ? tx(`جارٍ رفع ${uploading}…`, `Uploading ${uploading}…`) : tx('اختر الصور', 'Choose photos')}<input type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void onPhotos(e.target.files)} /></label>
          {Object.keys(photos).length > 0 && <p className="mt-1 text-xs text-green">{tx(`${Object.keys(photos).length} صورة جاهزة للربط`, `${Object.keys(photos).length} photos ready to match`)}: <span dir="ltr">{Object.keys(photos).slice(0, 6).join(', ')}{Object.keys(photos).length > 6 ? '…' : ''}</span></p>}</li>
        <li><div className="font-medium text-green">٣. {tx('اختر الملف', 'Choose the file')}</div>
          <input aria-label="import file" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="mt-2 block text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <fieldset className="mt-2 flex flex-wrap gap-4 text-xs text-green">
            <label className="flex items-center gap-1.5"><input type="radio" name="mode" checked={mode === 'skip'} onChange={() => setMode('skip')} /> {tx('تجاهل المنتجات الموجودة (نفس SKU)', 'Skip existing products (same SKU)')}</label>
            <label className="flex items-center gap-1.5"><input type="radio" name="mode" checked={mode === 'update'} onChange={() => setMode('update')} /> {tx('حدّث المنتجات الموجودة (نفس SKU)', 'Update existing products (same SKU)')}</label>
          </fieldset></li>
      </ol>
      <Btn disabled={!file || busy || uploading > 0} onClick={() => void doPreview()}>{tx('معاينة قبل الاستيراد', 'Preview before importing')}</Btn>
    </div>
  )
}
