/*
 * Branded transactional email layout (2026 identity). Table-based with inline styles so it renders
 * in Gmail, Outlook and Apple Mail. Arabic (RTL) is primary; every email also carries an English section.
 * All dynamic values MUST pass through esc().
 */
import { assetBase } from '../config'
import tokens from '../../../design/tokens.json'

const C = tokens.color
export const brand = {
  emerald: C.green.DEFAULT, emeraldDark: C.green['950'], coral: C.blush.DEFAULT, cream: C.cream.DEFAULT, creamLight: C.cream['50'],
  gold: C.gold.DEFAULT, goldText: C.gold['700'], cocoa: C.cocoa.DEFAULT, ink: C.ink,
}

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export const money = (sar: number, lang: 'ar' | 'en' = 'ar') => {
  const v = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(sar)
  return lang === 'ar' ? `${v} ر.س` : `SAR ${v}`
}
/** Isolate a user value so Arabic and Latin text don't reorder each other. */
export const bdi = (v: unknown) => `<bdi>${esc(v)}</bdi>`

export function button(href: string, label: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td style="background:${brand.emerald};border-radius:999px">
<a href="${esc(href)}" style="display:inline-block;padding:14px 28px;color:${brand.cream};font-weight:600;text-decoration:none;font-size:15px">${esc(label)}</a></td></tr></table>`
}

/** `bodyAr` / `bodyEn` are trusted HTML built by the templates (with escaped values inside). */
export function layout(o: { preheader: string; titleAr: string; titleEn: string; bodyAr: string; bodyEn: string }) {
  const logo = `${assetBase()}brand/lamma-wordmark.png`
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">
<title>${esc(o.titleAr)}</title></head>
<body style="margin:0;padding:0;background:${brand.cream};font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif;color:${brand.ink}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${brand.cream}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:8px 0 24px"><img src="${esc(logo)}" width="120" alt="لَمّة LAMMA" style="display:block;border:0;width:120px;height:auto"></td></tr>
<tr><td style="background:#ffffff;border-radius:24px;padding:32px 28px;box-shadow:0 8px 24px -8px rgba(15,90,72,.12)">
<div dir="rtl" style="text-align:right">
<h1 style="margin:0 0 12px;font-size:24px;line-height:1.4;color:${brand.emerald}">${esc(o.titleAr)}</h1>
${o.bodyAr}
</div>
<hr style="border:0;border-top:1px solid ${brand.cream};margin:28px 0">
<div dir="ltr" style="text-align:left;font-family:Arial,sans-serif">
<h2 style="margin:0 0 8px;font-size:17px;color:${brand.emerald}">${esc(o.titleEn)}</h2>
${o.bodyEn}
</div>
</td></tr>
<tr><td align="center" style="padding:24px 8px;font-size:12px;line-height:1.6;color:${brand.cocoa}">
لَمّة — سوق الهدايا والاحتفالات · LAMMA — Gifting &amp; celebration platform · Saudi Arabia
</td></tr></table></td></tr></table></body></html>`
}

export const p = (html: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.8">${html}</p>`
export const muted = (html: string) => `<p style="margin:0 0 8px;font-size:13px;line-height:1.7;color:${brand.cocoa}">${html}</p>`
