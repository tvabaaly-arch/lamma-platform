/*
 * Product writing assistant — SIMULATED AI. Deterministic keyword rules and templates only:
 * no external model, no invented prices, claims or products. Everything it returns is a
 * suggestion; the merchant reviews it and chooses what to apply.
 */
import { z } from 'zod'
import { CATEGORIES, OCCASIONS, RECIPIENTS } from '../../../src/data/catalog'
import { zL } from '../lib/schemas'

export const zAssistInput = z.object({
  name: zL,
  desc: z.object({ ar: z.string().max(2000).default(''), en: z.string().max(2000).default('') }).optional(),
  category: z.string().max(32).optional(),
  occasions: z.array(z.string().max(24)).max(20).optional(),
  leadHours: z.number().int().min(1).max(24 * 14).optional(),
  hasVariants: z.boolean().optional(),
  personalizable: z.boolean().optional(),
})
type Input = z.infer<typeof zAssistInput>
type L = { ar: string; en: string }

const CAT_WORDS: Record<string, string[]> = {
  flowers: ['ورد', 'ورود', 'باقة', 'زهور', 'زهرة', 'توليب', 'جوري', 'flower', 'bouquet', 'rose', 'tulip', 'orchid', 'peony'],
  cakes: ['كيك', 'كيكة', 'تورتة', 'cake', 'torte', 'cheesecake'],
  chocolate: ['شوكولاتة', 'شوكولا', 'شوكلت', 'برالين', 'chocolate', 'praline', 'cocoa', 'truffle'],
  balloons: ['بالون', 'بالونات', 'balloon', 'balloons'],
  decoration: ['تنسيق', 'ديكور', 'زينة', 'طاولة', 'decor', 'decoration', 'setup', 'arch'],
  gifts: ['هدية', 'هدايا', 'صندوق', 'بوكس', 'gift', 'box', 'hamper', 'set'],
  desserts: ['حلا', 'حلويات', 'كنافة', 'ماكرون', 'كوكيز', 'تمر', 'معمول', 'dessert', 'kunafa', 'macaron', 'cookie', 'dates', 'maamoul'],
  custom: ['محفور', 'مخصص', 'باسم', 'طباعة', 'نقش', 'engraved', 'custom', 'personalised', 'personalized', 'printed', 'name'],
  kids: ['أطفال', 'طفل', 'ألعاب', 'لعبة', 'kids', 'toy', 'toys', 'children', 'baby'],
  beauty: ['عناية', 'بشرة', 'مكياج', 'سبا', 'beauty', 'skincare', 'spa', 'care'],
  perfume: ['عطر', 'عطور', 'بخور', 'عود', 'مسك', 'perfume', 'fragrance', 'oud', 'incense', 'musk', 'bakhoor'],
  men: ['رجالي', 'للرجال', 'محفظة', 'ساعة', 'men', 'wallet', 'watch', 'cufflinks'],
  lifestyle: ['كوب', 'شمعة', 'مج', 'إطار', 'دفتر', 'mug', 'candle', 'frame', 'notebook', 'home'],
}
const OCC_WORDS: Record<string, string[]> = {
  birthday: ['ميلاد', 'birthday', 'شمعة', 'candle'],
  wedding: ['زواج', 'زفاف', 'عرس', 'wedding', 'bride'],
  engagement: ['خطوبة', 'ملكة', 'engagement'],
  graduation: ['تخرج', 'graduation', 'graduate'],
  newborn: ['مولود', 'مواليد', 'newborn', 'baby'],
  eid: ['عيد', 'عيدية', 'eid'],
  ramadan: ['رمضان', 'فانوس', 'ramadan', 'lantern', 'iftar'],
  anniversary: ['ذكرى', 'anniversary'],
  promotion: ['ترقية', 'نجاح', 'promotion', 'success', 'congrat'],
  getwell: ['سلامتك', 'شفاء', 'get well', 'recovery'],
  newhome: ['بيت جديد', 'منزل جديد', 'new home', 'housewarming'],
  thanks: ['شكر', 'امتنان', 'thank'],
  national: ['الوطني', 'national day'],
}
const CAT_OCCASIONS: Record<string, string[]> = {
  flowers: ['birthday', 'anniversary', 'getwell', 'thanks'], cakes: ['birthday', 'graduation', 'promotion'],
  chocolate: ['thanks', 'eid', 'birthday'], balloons: ['birthday', 'newborn', 'graduation'], decoration: ['birthday', 'engagement', 'newborn'],
  gifts: ['birthday', 'thanks', 'eid'], desserts: ['eid', 'ramadan', 'thanks'], custom: ['birthday', 'anniversary', 'graduation'],
  kids: ['birthday', 'eid'], beauty: ['birthday', 'thanks'], perfume: ['eid', 'wedding', 'anniversary'], men: ['birthday', 'promotion'], lifestyle: ['newhome', 'thanks', 'birthday'],
}
const CAT_RECIPIENTS: Record<string, string[]> = {
  flowers: ['mother', 'wife', 'sister', 'friend'], cakes: ['friend', 'colleague', 'child'], chocolate: ['friend', 'colleague', 'team'],
  balloons: ['child', 'friend'], decoration: ['friend', 'wife'], gifts: ['friend', 'colleague', 'mother'], desserts: ['team', 'colleague', 'friend'],
  custom: ['wife', 'husband', 'friend'], kids: ['child', 'baby'], beauty: ['mother', 'wife', 'sister'], perfume: ['husband', 'wife', 'father', 'mother'],
  men: ['husband', 'father', 'brother'], lifestyle: ['friend', 'colleague'],
}

const norm = (s: string) => s.toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
const hits = (hay: string, words: string[]) => words.filter((w) => hay.includes(norm(w)))
const STOP = new Set(['for', 'the', 'and', 'with', 'from', 'your', 'من', 'في', 'على', 'مع', 'إلى', 'الى', 'لعيد'])
const hoursAr = (n: number) => (n === 1 ? 'ساعة' : n === 2 ? 'ساعتين' : n <= 10 ? `${n} ساعات` : `${n} ساعة`)
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`)
const name = <T extends { id: string; name: L }>(xs: readonly T[], id: string) => xs.find((x) => x.id === id)?.name

export function productAssist(input: Input, store: L | null) {
  const text = norm([input.name.ar, input.name.en, input.desc?.ar ?? '', input.desc?.en ?? ''].join(' '))

  // Categories: keyword matches (built-in) and name matches (any category, including admin-added ones).
  const scored = CATEGORIES.map((c) => {
    const matched = [...hits(text, CAT_WORDS[c.id] ?? []), ...hits(text, [c.name.ar, c.name.en])]
    return { id: c.id, name: c.name, score: new Set(matched).size, matched: [...new Set(matched)] }
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score).slice(0, 3)
  const category = input.category ?? scored[0]?.id ?? null

  // Occasions: keyword matches first, then the category's usual occasions.
  const occ = new Map<string, string>()
  // "عيد ميلاد" is a birthday, not Eid.
  const occText = text.replace(/عيد (ال)?ميلاد/g, 'ميلاد')
  for (const [id, words] of Object.entries(OCC_WORDS)) { const m = hits(occText, words); if (m.length) occ.set(id, `keyword: ${m[0]}`) }
  for (const id of category ? CAT_OCCASIONS[category] ?? [] : []) if (!occ.has(id)) occ.set(id, `category: ${category}`)
  const occasions = [...occ].filter(([id]) => OCCASIONS.some((o) => o.id === id)).slice(0, 5).map(([id, reason]) => ({ id, name: name(OCCASIONS, id)!, reason }))
  const recipients = (category ? CAT_RECIPIENTS[category] ?? [] : []).filter((id) => RECIPIENTS.some((r) => r.id === id)).map((id) => ({ id, name: name(RECIPIENTS, id)! }))

  // Descriptions: built only from what the merchant entered (name, store, category, occasions, preparation time).
  const catName = category ? name(CATEGORIES, category) : null
  const occAr = occasions.slice(0, 3).map((o) => o.name.ar).join(' و')
  const occEn = occasions.slice(0, 3).map((o) => o.name.en.toLowerCase()).join(', ')
  const lead = input.leadHours
  const ar = [
    `${input.name.ar}${store ? ` من ${store.ar}` : ''}${catName ? ` — من تشكيلة ${catName.ar}` : ''}.`,
    occAr ? `خيار مناسب لمناسبات ${occAr}.` : '',
    input.hasVariants ? 'متوفر بخيارات متعددة لتختار ما يناسبك.' : '',
    input.personalizable ? 'يمكن إضافة لمسة شخصية عند الطلب.' : '',
    lead ? `يُجهَّز خلال ${hoursAr(lead)} ويوصل في الموعد الذي تختاره.` : '',
  ].filter(Boolean).join(' ')
  const en = [
    `${input.name.en}${store ? ` by ${store.en}` : ''}${catName ? ` — from our ${catName.en.toLowerCase()} collection` : ''}.`,
    occEn ? `A thoughtful choice for ${occEn}.` : '',
    input.hasVariants ? 'Available in several options.' : '',
    input.personalizable ? 'Can be personalised when you order.' : '',
    lead ? `Prepared within ${lead} hours and delivered on the date you choose.` : '',
  ].filter(Boolean).join(' ')

  const descForSeo = { ar: input.desc?.ar?.trim() || ar, en: input.desc?.en?.trim() || en }
  const words = [...new Set([
    ...input.name.ar.split(/\s+/), ...input.name.en.toLowerCase().split(/\s+/),
    ...(catName ? [catName.ar, catName.en.toLowerCase()] : []), ...occasions.slice(0, 3).flatMap((o) => [o.name.ar, o.name.en.toLowerCase()]),
  ].map((w) => w.replace(/[^\p{L}\p{N}\s-]/gu, '').trim()).filter((w) => w.length > 2 && !STOP.has(w)))].slice(0, 12)

  return {
    simulated: true,
    engine: 'rules-v1',
    notice: { ar: 'اقتراحات آلية قائمة على قواعد (محاكاة للذكاء الاصطناعي) — راجعها قبل الاعتماد. لا تُقترح أسعار.', en: 'Rule-based suggestions (simulated AI) — review before applying. Prices are never suggested.' },
    desc: { ar, en },
    categories: scored.map(({ id, name, matched }) => ({ id, name, reason: matched.slice(0, 3).join('، ') })),
    occasions,
    recipients,
    seo: {
      title: { ar: clip(`${input.name.ar}${store ? ` | ${store.ar}` : ''} | لمّة`, 60), en: clip(`${input.name.en}${store ? ` | ${store.en}` : ''} | LAMMA`, 60) },
      description: { ar: clip(descForSeo.ar, 155), en: clip(descForSeo.en, 155) },
      keywords: words,
    },
  }
}
