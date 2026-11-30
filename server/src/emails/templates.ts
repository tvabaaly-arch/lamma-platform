import { bdi, button, esc, layout, money, muted, p, brand } from './layout'

export type Email = { subject: string; html: string; text: string }
type Line = { name: { ar: string; en: string }; qty: number; unit: number }

/** Where links in emails point (the customer web app). */
const webUrl = () => (process.env.WEB_APP_URL ?? 'https://tvabaaly-arch.github.io/lamma-platform/').replace(/\/?$/, '/')

const STATUS: Record<string, { ar: string; en: string }> = {
  placed: { ar: 'تم استلام الطلب', en: 'Order placed' }, accepted: { ar: 'قبِل المتجر الطلب', en: 'Accepted' },
  preparing: { ar: 'قيد التجهيز', en: 'Preparing' }, ready: { ar: 'جاهز للتوصيل', en: 'Ready' },
  out: { ar: 'في الطريق', en: 'Out for delivery' }, delivered: { ar: 'تم التوصيل', en: 'Delivered' },
  rejected: { ar: 'اعتذر المتجر', en: 'Declined by store' }, cancelled: { ar: 'ملغي', en: 'Cancelled' },
}

function linesTable(lines: Line[], lang: 'ar' | 'en') {
  const rows = lines.map((l) => `<tr><td style="padding:8px 0;font-size:14px">${esc(lang === 'ar' ? l.name.ar : l.name.en)} × ${l.qty}</td><td style="padding:8px 0;font-size:14px;text-align:${lang === 'ar' ? 'left' : 'right'};white-space:nowrap">${money(l.unit * l.qty, lang)}</td></tr>`).join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${brand.cream};margin:8px 0">${rows}</table>`
}

export function orderConfirmation(o: { id: string; customerName: string; recipientName: string; deliveryDate: string; deliverySlot: string; lines: Line[]; totals: { subtotal: number; delivery: number; discount: number; total: number } }): Email {
  const link = `${webUrl()}#/order/${encodeURIComponent(o.id)}`
  const totals = (lang: 'ar' | 'en') => muted(lang === 'ar'
    ? `المنتجات ${money(o.totals.subtotal)} · التوصيل ${money(o.totals.delivery)}${o.totals.discount ? ` · الخصم −${money(o.totals.discount)}` : ''}<br><strong style="color:${brand.emerald};font-size:16px">الإجمالي ${money(o.totals.total)}</strong> `
    : `Items ${money(o.totals.subtotal, 'en')} · Delivery ${money(o.totals.delivery, 'en')}${o.totals.discount ? ` · Discount −${money(o.totals.discount, 'en')}` : ''}<br><strong style="color:${brand.emerald}">Total ${money(o.totals.total, 'en')}</strong>`)
  return {
    subject: `تأكيد طلبك ${o.id} · Order confirmed`,
    html: layout({
      preheader: `طلبك ${o.id} في الطريق إلى ${o.recipientName}`,
      titleAr: `شكراً ${o.customerName}، تم تأكيد طلبك`, titleEn: `Thank you — your order is confirmed`,
      bodyAr: p(`رقم الطلب <strong dir="ltr">${esc(o.id)}</strong> · إلى ${bdi(o.recipientName)} · <span dir="ltr">${esc(o.deliveryDate)} ${esc(o.deliverySlot)}</span>`) + linesTable(o.lines, 'ar') + totals('ar') + button(link, 'تتبع الطلب'),
      bodyEn: p(`Order <strong>${esc(o.id)}</strong> to ${bdi(o.recipientName)} — <span dir="ltr">${esc(o.deliveryDate)}, ${esc(o.deliverySlot)}</span>`) + linesTable(o.lines, 'en') + totals('en'),
    }),
    text: `LAMMA — order ${o.id} confirmed. Total SAR ${o.totals.total}. Track: ${link}`,
  }
}

export function orderStatusUpdate(o: { id: string; customerName: string; status: string; merchantName: { ar: string; en: string } }): Email {
  const s = STATUS[o.status] ?? { ar: o.status, en: o.status }
  const link = `${webUrl()}#/order/${encodeURIComponent(o.id)}`
  return {
    subject: `${s.ar} · ${o.id}`,
    html: layout({
      preheader: `${s.ar} — ${o.merchantName.ar}`,
      titleAr: s.ar, titleEn: s.en,
      bodyAr: p(`مرحباً ${esc(o.customerName)}، تحديث على طلبك <strong dir="ltr">${esc(o.id)}</strong> من ${esc(o.merchantName.ar)}.`) + button(link, 'تتبع الطلب'),
      bodyEn: p(`Hi ${bdi(o.customerName)}, an update on order ${esc(o.id)} from ${bdi(o.merchantName.en)}: <strong>${esc(s.en)}</strong>.`),
    }),
    text: `LAMMA — ${o.id}: ${s.en}. ${link}`,
  }
}

export function merchantNewOrder(o: { id: string; merchantName: string; deliveryDate: string; deliverySlot: string; lines: Line[]; payout: number }): Email {
  const link = `${webUrl()}#/dashboard/merchant`
  return {
    subject: `طلب جديد ${o.id} · New order`,
    html: layout({
      preheader: `طلب جديد بانتظار قبولك — ${o.deliveryDate}`,
      titleAr: 'طلب جديد بانتظار قبولك', titleEn: 'New order awaiting acceptance',
      bodyAr: p(`${esc(o.merchantName)}، وصلك طلب <strong dir="ltr">${esc(o.id)}</strong> للتوصيل ${esc(o.deliveryDate)} <span dir="ltr">${esc(o.deliverySlot)}</span>.`) + linesTable(o.lines, 'ar') + muted(`صافي المستحق لك: <strong>${money(o.payout)}</strong>`) + button(link, 'افتح لوحة التاجر'),
      bodyEn: p(`Order ${esc(o.id)} for <span dir="ltr">${esc(o.deliveryDate)}, ${esc(o.deliverySlot)}</span>. Your payout: ${money(o.payout, 'en')}.`),
    }),
    text: `LAMMA — new order ${o.id} for ${o.deliveryDate} ${o.deliverySlot}. ${link}`,
  }
}

export function merchantApproved(o: { storeName: string; contactName: string }): Email {
  const link = `${webUrl()}#/dashboard/merchant`
  return {
    subject: 'تم اعتماد متجرك في لمّة · Your store is approved',
    html: layout({
      preheader: `أهلاً بـ${o.storeName} في لمّة`,
      titleAr: `مبروك ${o.contactName}! تم اعتماد ${o.storeName}`, titleEn: `Welcome to LAMMA, ${o.storeName}`,
      bodyAr: p('أصبح بإمكانك إضافة منتجاتك واستقبال الطلبات من لوحة التاجر. سجّل الدخول برقم الجوال المسجّل في طلبك.') + button(link, 'ابدأ من لوحة التاجر'),
      bodyEn: p('You can now add products and receive orders from the merchant hub. Sign in with the mobile number from your application.'),
    }),
    text: `LAMMA — ${o.storeName} is approved. ${link}`,
  }
}

