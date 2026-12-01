/* Merchant onboarding: apply to sell on LAMMA, follow the application, open the hub once approved. */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CATEGORIES, CITIES } from '../data/catalog'
import { useI18n } from '../lib/i18n'
import { useStore } from '../lib/store'
import { api, apiMode, postForm, downloadFile, ApiError } from '../lib/api'
import { Login } from './Account'
import { Panel, Table, Td, Badge, Btn, Field, Loading, inputCls, useResource, useAction, send, fmtDate } from '../components/console'
import { cx, Empty, Button } from '../components/ui'

export default function Sell() {
  const { tx, l, lang } = useI18n()
  const user = useStore((s) => s.user)
  const nav = useNavigate()
  const mine = useResource<{ items: any[] }>(apiMode && user ? '/merchant-applications/mine' : null, [user?.phone])
  const { run, busy } = useAction()
  const toast = useStore((s) => s.showToast)
  const [f, setF] = useState({ storeNameAr: '', storeNameEn: '', contactName: user?.name ?? '', phone: user?.phone ?? '', email: '', crNumber: '', about: '', iban: '', categories: [] as string[], cities: ['riyadh'] as string[] })
  const [docs, setDocs] = useState<{ kind: string; url: string; name: string }[]>([])
  const [docKind, setDocKind] = useState('cr')
  const [uploading, setUploading] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  // Signing in on this page: fill the contact details from the account once it is known.
  useEffect(() => { if (user) setF((x) => ({ ...x, contactName: x.contactName || user.name || '', phone: x.phone || user.phone || '' })) }, [user?.phone])
  if (!apiMode) return <div className="py-16"><Empty title={tx('التسجيل كتاجر متاح في النسخة المتصلة بالخادم', 'Merchant sign-up is available in the live version')} action={<Button to="/">{tx('الرئيسية', 'Home')}</Button>} /></div>
  if (!user) return <Login title={tx('سجّل دخولك لتقديم طلب متجر', 'Sign in to apply as a store')} />
  if (user.role === 'merchant') return <div className="py-16"><Empty title={tx('حسابك مرتبط بمتجر', 'Your account already runs a store')} action={<Button to="/dashboard/merchant">{tx('لوحة التاجر', 'Merchant hub')}</Button>} /></div>
  const toggle = (k: 'categories' | 'cities', id: string) => setF({ ...f, [k]: f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id] })
  const pending = mine.data?.items.find((a) => a.status === 'pending')
  const needsInfo = mine.data?.items.find((a) => a.status === 'needs_info')
  const ibanOk = !f.iban || /^SA\d{22}$/.test(f.iban.replace(/\s+/g, ''))
  const docLabel = (k: string) => ({ cr: tx('السجل التجاري', 'Commercial registration'), id: tx('هوية المالك', 'Owner ID'), iban: tx('خطاب الآيبان', 'IBAN letter'), license: tx('رخصة / تصريح', 'Licence / permit'), other: tx('مستند آخر', 'Other') } as Record<string, string>)[k] ?? k
  const onDoc = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    try { const r = await postForm<{ key: string; name: string }>('/merchant-applications/documents', { file }); setDocs((d) => [...d, { kind: docKind, url: r.key, name: r.name }].slice(0, 8)) }
    catch (e) { toast(e instanceof ApiError ? e.text(lang) : 'Upload failed') } finally { setUploading(false) }
  }
  const startEdit = (a: any) => { setEditing(a.id); setF({ ...f, storeNameAr: a.storeNameAr, storeNameEn: a.storeNameEn, email: a.email ?? '', crNumber: a.crNumber ?? '', about: a.about ?? '', iban: '', categories: a.categories, cities: a.cities }); setDocs(a.documents ?? []) }
  const payload = () => ({ storeNameAr: f.storeNameAr, storeNameEn: f.storeNameEn, categories: f.categories, cities: f.cities, about: f.about, email: f.email || undefined, crNumber: f.crNumber || undefined, iban: f.iban.trim() ? f.iban : undefined, documents: docs })
  const approved = mine.data?.items.find((a) => a.status === 'approved')
  const valid = f.storeNameAr.trim().length >= 2 && f.storeNameEn.trim().length >= 2 && f.contactName.trim().length >= 2 && /^05\d{8}$/.test(f.phone) && f.categories.length && f.cities.length && (!f.crNumber || /^\d{10}$/.test(f.crNumber)) && ibanOk
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 pt-8 md:px-8">
      <div><h1 className="font-display text-3xl font-semibold text-green md:text-4xl">{tx('بِع على لمّة', 'Sell on LAMMA')}</h1>
        <p className="mt-2 text-ink/60">{tx('قدّم طلبك، يراجعه فريقنا، وعند الاعتماد تبدأ بإضافة منتجاتك واستقبال الطلبات.', 'Apply, our team reviews it, and once approved you add products and receive orders.')}</p></div>
      {approved && <Panel><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-green">{tx(`تم اعتماد متجرك «${approved.storeNameAr}» 🎉`, `Your store “${approved.storeNameEn}” is approved 🎉`)}</p>
        <Btn onClick={async () => { await api.auth.reload(); nav('/dashboard/merchant') }}>{tx('افتح لوحة التاجر', 'Open the merchant hub')}</Btn></div></Panel>}
      {needsInfo && editing !== needsInfo.id && (
        <Panel className="border border-gold/50"><p className="font-medium text-green">{tx('فريق لمّة يحتاج معلومات إضافية لإكمال مراجعة طلبك', 'LAMMA needs more information to finish reviewing your application')}</p>
          <p className="mt-1 text-sm text-blush-700">“{needsInfo.reviewNote}”</p>
          <div className="mt-3"><Btn onClick={() => startEdit(needsInfo)}>{tx('تحديث الطلب', 'Update the application')}</Btn></div></Panel>
      )}
      {!approved && ((!pending && !needsInfo) || editing) && (
        <Panel title={editing ? tx('تحديث الطلب', 'Update application') : tx('طلب الانضمام', 'Application')}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tx('اسم المتجر (عربي)', 'Store name (Arabic)')}><input className={inputCls} value={f.storeNameAr} onChange={(e) => setF({ ...f, storeNameAr: e.target.value })} /></Field>
            <Field label={tx('اسم المتجر (English)', 'Store name (English)')}><input dir="ltr" className={inputCls} value={f.storeNameEn} onChange={(e) => setF({ ...f, storeNameEn: e.target.value })} /></Field>
            <Field label={tx('اسم المسؤول', 'Contact name')}><input className={inputCls} value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
            <Field label={tx('جوال المسؤول', 'Contact mobile')}><input dir="ltr" className={inputCls} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></Field>
            <Field label={tx('البريد (اختياري)', 'Email (optional)')}><input dir="ltr" className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label={tx('السجل التجاري (١٠ أرقام، اختياري الآن)', 'Commercial registration (10 digits, optional for now)')}><input dir="ltr" className={inputCls} value={f.crNumber} onChange={(e) => setF({ ...f, crNumber: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></Field>
          </div>
          <div className="mt-4"><Field label={tx('ماذا تبيع؟', 'What do you sell?')}><div className="flex flex-wrap gap-1.5">{CATEGORIES.map((c) => <button key={c.id} type="button" onClick={() => toggle('categories', c.id)} className={cx('rounded-full border px-3 py-1 text-xs', f.categories.includes(c.id) ? 'border-green bg-green text-cream-50' : 'border-green/15 text-green')}>{l(c.name)}</button>)}</div></Field></div>
          <div className="mt-4"><Field label={tx('مدن التوصيل', 'Delivery cities')}><div className="flex flex-wrap gap-1.5">{CITIES.map((c) => <button key={c.id} type="button" onClick={() => toggle('cities', c.id)} className={cx('rounded-full border px-3 py-1 text-xs', f.cities.includes(c.id) ? 'border-green bg-green text-cream-50' : 'border-green/15 text-green')}>{l(c.name)}</button>)}</div></Field></div>
          <div className="mt-4"><Field label={tx('نبذة عن متجرك', 'About your store')}><textarea className={`${inputCls} h-24 py-2`} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></Field></div>
          <div className="mt-4"><Field label={tx('حساب الإيداع IBAN (لتحويل المستحقات)', 'Payout IBAN')} hint={ibanOk ? tx('يبدأ بـ SA ويتكون من ٢٤ خانة — يُعرض مخفياً بعد الحفظ', 'Starts with SA, 24 characters — shown masked after saving') : tx('صيغة الآيبان غير صحيحة', 'IBAN format is not valid')}><input dir="ltr" className={inputCls} placeholder="SA00 0000 0000 0000 0000 0000" value={f.iban} onChange={(e) => setF({ ...f, iban: e.target.value.toUpperCase() })} /></Field></div>
          <div className="mt-4 rounded-2xl bg-cream-50 p-4">
            <div className="text-sm font-medium text-green">{tx('مستندات التحقق', 'Verification documents')}</div>
            <p className="text-xs text-ink/50">{tx('السجل التجاري، هوية المالك، خطاب الآيبان — PDF أو صورة حتى ٥ ميجابايت. تُحفظ بشكل خاص ولا يطّلع عليها إلا فريق المراجعة.', 'CR certificate, owner ID, IBAN letter — PDF or image up to 5 MB. Stored privately; only the review team can open them.')}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select aria-label={tx('نوع المستند', 'Document type')} className={`${inputCls} h-9 w-auto text-sm`} value={docKind} onChange={(e) => setDocKind(e.target.value)}>{['cr', 'id', 'iban', 'license', 'other'].map((k) => <option key={k} value={k}>{docLabel(k)}</option>)}</select>
              <label className="cursor-pointer rounded-full border border-green/20 px-4 py-1.5 text-xs text-green hover:border-green/50">{uploading ? tx('جارٍ الرفع…', 'Uploading…') : tx('إرفاق ملف', 'Attach file')}<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void onDoc(e.target.files?.[0])} /></label>
            </div>
            {docs.length > 0 && <ul className="mt-2 space-y-1 text-xs">{docs.map((d, i) => <li key={d.url} className="flex items-center gap-2"><Badge tone="green">{docLabel(d.kind)}</Badge><button className="text-green underline" onClick={() => void downloadFile(`/merchant-applications/documents/${d.url}`, d.name, undefined, true)}>{d.name}</button><button aria-label="remove" className="text-blush-700" onClick={() => setDocs(docs.filter((_, j) => j !== i))}>✕</button></li>)}</ul>}
          </div>
          <div className="mt-4 flex gap-2">
            {editing
              ? <><Btn disabled={busy || !valid} onClick={() => run(() => send('PATCH', `/merchant-applications/${editing}`, payload()), tx('أُرسل التحديث — عاد طلبك للمراجعة', 'Update sent — your application is back in review')).then((ok) => { if (ok) setEditing(null); return mine.reload() })}>{tx('حفظ وإعادة الإرسال', 'Save & resubmit')}</Btn><Btn variant="ghost" onClick={() => setEditing(null)}>{tx('إلغاء', 'Cancel')}</Btn></>
              : <Btn disabled={busy || !valid} onClick={() => run(() => send('POST', '/merchant-applications', { ...payload(), contactName: f.contactName, phone: f.phone }), tx('وصل طلبك — سنراجعه قريباً', 'Application received — we’ll review it soon')).then(() => mine.reload())}>{tx('إرسال الطلب', 'Submit application')}</Btn>}
          </div>
        </Panel>
      )}
      <Panel title={tx('طلباتي', 'My applications')}>
        {!mine.data ? <Loading error={mine.error} /> : (
          <Table head={[tx('المتجر', 'Store'), tx('التاريخ', 'Date'), tx('الحالة', 'Status'), tx('ملاحظة', 'Note')]} empty={tx('لم تقدّم طلباً بعد', 'No applications yet')}>
            {mine.data.items.map((a) => <tr key={a.id}><Td className="font-medium text-green">{a.storeNameAr}</Td><Td className="text-xs">{fmtDate(new Date(a.createdAt).getTime(), lang)}</Td>
              <Td><Badge tone={a.status === 'approved' ? 'green' : a.status === 'rejected' || a.status === 'needs_info' ? 'coral' : 'gold'}>{a.status === 'approved' ? tx('معتمد', 'Approved') : a.status === 'rejected' ? tx('مرفوض', 'Rejected') : a.status === 'needs_info' ? tx('مطلوب معلومات', 'Info needed') : tx('قيد المراجعة', 'Under review')}</Badge></Td><Td className="text-xs">{a.reviewNote ?? '—'}</Td></tr>)}
          </Table>
        )}
      </Panel>
    </div>
  )
}
