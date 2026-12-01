/* Support tickets for customers and store staff: open a ticket, follow the thread, reply. */
import { useState } from 'react'
import { useI18n } from '../lib/i18n'
import { Panel, Table, Td, Badge, Btn, Field, Modal, Loading, inputCls, useResource, useAction, send, fmtDate } from './console'

export function SupportTickets({ orderIds = [] }: { orderIds?: string[] }) {
  const { tx, lang } = useI18n()
  const list = useResource<{ items: any[] }>('/support/tickets')
  const { run, busy } = useAction()
  const [form, setForm] = useState({ subject: '', body: '', orderId: '' })
  const [openId, setOpenId] = useState<string | null>(null)
  const statusText = (s: string) => ({ open: tx('مفتوحة', 'Open'), pending: tx('بانتظار ردك', 'Awaiting you'), resolved: tx('تم الحل', 'Resolved'), closed: tx('مغلقة', 'Closed') } as Record<string, string>)[s] ?? s
  return (
    <div className="space-y-6">
      <Panel title={tx('تذكرة دعم جديدة', 'New support ticket')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx('الموضوع', 'Subject')}><input className={inputCls} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
          {orderIds.length > 0 && <Field label={tx('الطلب (اختياري)', 'Order (optional)')}><select className={inputCls} value={form.orderId} onChange={(e) => setForm({ ...form, orderId: e.target.value })}><option value="">—</option>{orderIds.map((o) => <option key={o} value={o}>{o}</option>)}</select></Field>}
        </div>
        <div className="mt-3"><Field label={tx('التفاصيل', 'Details')}><textarea className={`${inputCls} h-24 py-2`} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field></div>
        <div className="mt-3"><Btn disabled={busy || form.subject.trim().length < 3 || form.body.trim().length < 3} onClick={() => run(() => send('POST', '/support/tickets', { subject: form.subject, body: form.body, ...(form.orderId ? { orderId: form.orderId } : {}) }), tx('وصلت تذكرتك لفريق الدعم', 'Your ticket reached our support team')).then((ok) => { if (ok) { setForm({ subject: '', body: '', orderId: '' }); void list.reload() } })}>{tx('إرسال', 'Send')}</Btn></div>
      </Panel>
      <Panel title={tx('تذاكري', 'My tickets')}>
        {!list.data ? <Loading error={list.error} /> : (
          <Table head={['#', tx('الموضوع', 'Subject'), tx('الحالة', 'Status'), tx('آخر تحديث', 'Updated'), '']} empty={tx('لا توجد تذاكر', 'No tickets yet')}>
            {list.data.items.map((t) => (
              <tr key={t.id}><Td>{t.number}</Td><Td className="font-medium text-green">{t.subject}</Td>
                <Td><Badge tone={t.status === 'pending' ? 'coral' : t.status === 'open' ? 'gold' : 'green'}>{statusText(t.status)}</Badge></Td>
                <Td className="text-xs">{fmtDate(t.updatedAt, lang)}</Td><Td><Btn small variant="outline" onClick={() => setOpenId(t.id)}>{tx('فتح', 'Open')}</Btn></Td></tr>
            ))}
          </Table>
        )}
      </Panel>
      <Modal open={!!openId} wide title={tx('المحادثة', 'Conversation')} onClose={() => { setOpenId(null); void list.reload() }}>{openId && <Thread id={openId} />}</Modal>
    </div>
  )
}

function Thread({ id }: { id: string }) {
  const { tx, lang } = useI18n()
  const t = useResource<{ ticket: any; messages: any[] }>(`/support/tickets/${id}`)
  const { run, busy } = useAction()
  const [body, setBody] = useState('')
  if (!t.data) return <Loading error={t.error} />
  return (
    <div className="space-y-3">
      <div className="font-medium text-green">#{t.data.ticket.number} · {t.data.ticket.subject}</div>
      <ul className="space-y-2">{t.data.messages.map((m) => (
        <li key={m.id} className={`rounded-2xl p-3 text-sm ${m.authorRole.startsWith('admin') ? 'bg-green/5' : 'bg-white'}`}>
          <div className="mb-1 text-xs text-ink/50">{m.authorRole.startsWith('admin') ? tx('فريق لمّة', 'LAMMA team') : tx('أنت', 'You')} · {fmtDate(m.createdAt, lang)}</div>{m.body}
        </li>))}</ul>
      {t.data.ticket.status !== 'closed' && <>
        <textarea className={`${inputCls} h-20 py-2`} value={body} onChange={(e) => setBody(e.target.value)} placeholder={tx('اكتب ردك…', 'Write your reply…')} />
        <Btn disabled={busy || !body.trim()} onClick={() => run(() => send('POST', `/support/tickets/${id}/messages`, { body }), tx('تم الإرسال', 'Sent')).then((ok) => { if (ok) { setBody(''); void t.reload() } })}>{tx('إرسال', 'Send')}</Btn>
      </>}
    </div>
  )
}
