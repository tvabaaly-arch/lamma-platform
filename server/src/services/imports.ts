/*
 * Bulk catalogue import from Excel (.xlsx) or CSV.
 * parse → validate every row (same rules as the product form) → detect duplicates → preview
 * (stored server-side) → commit once. Imported products start as drafts; updates to existing
 * products (matched by SKU) go through the normal reapproval rules.
 */
import ExcelJS from 'exceljs'
import { CATEGORIES, OCCASIONS, RECIPIENTS } from '../../../src/data/catalog'
import { config } from '../config'
import { E } from '../lib/errors'
import { zProductInput, type ProductInput } from './listing'
import type { ImportRow } from '../db/schema'

export const MAX_IMPORT_ROWS = 500
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024

/** Template columns (machine keys) with Arabic labels and accepted header aliases. */
export const COLUMNS = [
  { key: 'sku', ar: 'رمز المنتج (SKU)', aliases: ['رمز المنتج', 'sku', 'code'], hint: 'Unique per store — used to detect duplicates and update existing products' },
  { key: 'name_ar', ar: 'الاسم بالعربي', aliases: ['الاسم', 'الاسم بالعربي', 'name (ar)', 'arabic name'], hint: 'Required' },
  { key: 'name_en', ar: 'الاسم بالإنجليزي', aliases: ['الاسم بالانجليزي', 'الاسم بالإنجليزي', 'name', 'name (en)', 'english name'], hint: 'Required' },
  { key: 'desc_ar', ar: 'الوصف بالعربي', aliases: ['الوصف', 'الوصف بالعربي', 'description (ar)'], hint: 'Required before submitting for review' },
  { key: 'desc_en', ar: 'الوصف بالإنجليزي', aliases: ['الوصف بالانجليزي', 'الوصف بالإنجليزي', 'description', 'description (en)'], hint: 'Required before submitting for review' },
  { key: 'category', ar: 'الفئة', aliases: ['الفئة', 'التصنيف', 'category'], hint: 'Category id or name (see the Values sheet)' },
  { key: 'price', ar: 'السعر (ر.س)', aliases: ['السعر', 'price', 'price (sar)'], hint: 'SAR, e.g. 180' },
  { key: 'was_price', ar: 'السعر قبل الخصم', aliases: ['السعر قبل الخصم', 'was', 'was price', 'compare at'], hint: 'Optional — higher than price' },
  { key: 'stock', ar: 'المخزون', aliases: ['المخزون', 'الكمية', 'stock', 'quantity', 'qty'], hint: 'Whole number' },
  { key: 'lead_hours', ar: 'وقت التجهيز (ساعة)', aliases: ['وقت التجهيز', 'lead hours', 'preparation hours', 'lead time'], hint: 'Hours, default 24' },
  { key: 'occasions', ar: 'المناسبات', aliases: ['المناسبات', 'المناسبة', 'occasions', 'occasion'], hint: 'Comma-separated ids or names' },
  { key: 'recipients', ar: 'لمن', aliases: ['لمن', 'المستلم', 'recipients', 'for'], hint: 'Comma-separated ids or names' },
  { key: 'image', ar: 'الصورة', aliases: ['الصورة', 'صورة', 'image', 'image url', 'photo'], hint: 'https link, or the file name of a photo uploaded with the import' },
  { key: 'gallery', ar: 'صور إضافية', aliases: ['صور إضافية', 'صور اضافية', 'gallery', 'images', 'extra images'], hint: 'Optional — several separated by ;' },
  { key: 'active', ar: 'متاح', aliases: ['متاح', 'active', 'available'], hint: 'yes / no (default yes)' },
] as const
type Key = (typeof COLUMNS)[number]['key']

const norm = (s: string) => s.toLowerCase().trim().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[_\s]+/g, ' ')
const headerIndex = new Map<string, Key>()
for (const c of COLUMNS) for (const a of [c.key, c.ar, ...c.aliases]) headerIndex.set(norm(a), c.key)

/* ------------------------------------------------------------------ parsing */

/** RFC 4180 CSV (quoted fields, escaped quotes, newlines in quotes); delimiter auto-detected. */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, '')
  const first = text.split(/\r?\n/, 1)[0] ?? ''
  const delim = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = [], field = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else q = false } else field += ch
    } else if (ch === '"' && field === '') q = true
    else if (ch === delim) { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return ''
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString()
    if ('richText' in v) return v.richText.map((t) => t.text).join('')
    if ('text' in v && typeof v.text === 'string') return v.text
    if ('hyperlink' in v) return String(v.hyperlink)
    if ('result' in v) return v.result == null ? '' : String(v.result)
    if ('error' in v) return ''
    return ''
  }
  return String(v)
}

export async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(buf) } catch { throw E.badRequest('bad_file', 'تعذّرت قراءة ملف Excel', 'Could not read the Excel file') }
  const ws = wb.worksheets.find((w) => /products|المنتجات/i.test(w.name)) ?? wb.worksheets[0]
  if (!ws) return []
  if (ws.rowCount > MAX_IMPORT_ROWS + 1) throw E.badRequest('too_many_rows', `الحد الأقصى ${MAX_IMPORT_ROWS} منتج في الملف`, `Up to ${MAX_IMPORT_ROWS} products per file`)
  const rows: string[][] = []
  ws.eachRow({ includeEmpty: false }, (r) => {
    const out: string[] = []
    for (let i = 1; i <= Math.min(ws.columnCount, 40); i++) out.push(cellText(r.getCell(i).value))
    rows.push(out)
  })
  return rows
}

export async function readSheet(file: File): Promise<string[][]> {
  if (file.size > MAX_IMPORT_BYTES) throw E.badRequest('file_too_large', 'الحد الأقصى للملف ٢ ميجابايت', 'Maximum file size is 2 MB')
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf.slice(0, 4))
  const isZip = head[0] === 0x50 && head[1] === 0x4b
  if (isZip) return parseXlsx(buf)
  if (/\.xlsx?$/i.test(file.name)) throw E.badRequest('bad_file', 'تعذّرت قراءة ملف Excel (احفظه بصيغة xlsx)', 'Could not read the Excel file (save it as .xlsx)')
  return parseCsv(new TextDecoder('utf-8').decode(buf))
}

/* ------------------------------------------------------------------ validation */

const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫,](?=\d{1,2}$)/, '.').replace(/[^\d.-]/g, '')
const num = (s: string) => (s.trim() === '' ? undefined : Number(digits(s)))
const list = (s: string) => s.split(/[,،;|\n]/).map((x) => x.trim()).filter(Boolean)
function lookup<T extends { id: string; name: { ar: string; en: string } }>(xs: readonly T[], v: string) {
  const n = norm(v)
  return xs.find((x) => x.id === v.trim().toLowerCase() || norm(x.name.ar) === n || norm(x.name.en) === n)?.id
}

export type Existing = { id: string; sku: string | null; nameAr: string }

export function validateRows(table: string[][], ctx: { existing: Existing[]; images: Record<string, string>; mode: 'skip' | 'update' }): ImportRow[] {
  const [header, ...body] = table
  if (!header) throw E.badRequest('empty_file', 'الملف فارغ', 'The file is empty')
  const cols = header.map((h) => headerIndex.get(norm(h)) ?? null)
  const missing = (['name_ar', 'name_en', 'price', 'category'] as Key[]).filter((k) => !cols.includes(k))
  if (missing.length) throw E.badRequest('missing_columns', `أعمدة ناقصة: ${missing.join('، ')} — استخدم القالب`, `Missing columns: ${missing.join(', ')} — use the template`, { missing })
  const dataRows = body.map((cells, i) => ({ cells, row: i + 2 })).filter((r) => r.cells.some((c) => c.trim() !== ''))
  if (!dataRows.length) throw E.badRequest('empty_file', 'لا توجد منتجات في الملف', 'No products found in the file')
  if (dataRows.length > MAX_IMPORT_ROWS) throw E.badRequest('too_many_rows', `الحد الأقصى ${MAX_IMPORT_ROWS} منتج في الملف`, `Up to ${MAX_IMPORT_ROWS} products per file`)

  const imageMap = new Map(Object.entries(ctx.images).map(([k, v]) => [k.trim().toLowerCase(), v]))
  const bySku = new Map(ctx.existing.filter((e) => e.sku).map((e) => [e.sku!.toLowerCase(), e]))
  const byName = new Map(ctx.existing.map((e) => [norm(e.nameAr), e]))
  const seenSku = new Map<string, number>(), seenName = new Map<string, number>()

  return dataRows.map(({ cells, row }) => {
    const get = (k: Key) => { const i = cols.indexOf(k); return i < 0 ? '' : (cells[i] ?? '').toString().trim() }
    const errors: string[] = [], warnings: string[] = []
    const image = (v: string) => {
      if (!v) return undefined
      if (/^https?:\/\//i.test(v)) return v
      const url = imageMap.get(v.toLowerCase()) ?? imageMap.get(v.split(/[\\/]/).pop()!.toLowerCase())
      if (!url) errors.push(`image: "${v}" was not uploaded with the import`)
      return url
    }
    const catRaw = get('category')
    const category = catRaw ? lookup(CATEGORIES, catRaw) : undefined
    if (catRaw && !category) errors.push(`category: unknown "${catRaw}"`)
    const occRaw = list(get('occasions')), recRaw = list(get('recipients'))
    const occasions = occRaw.map((o) => lookup(OCCASIONS, o) ?? (errors.push(`occasions: unknown "${o}"`), null)).filter(Boolean) as string[]
    const recipients = recRaw.map((o) => lookup(RECIPIENTS, o) ?? (errors.push(`recipients: unknown "${o}"`), null)).filter(Boolean) as string[]
    const activeRaw = norm(get('active'))
    const imageUrl = image(get('image'))
    const gallery = list(get('gallery').replace(/,/g, ';')).map(image).filter(Boolean) as string[]
    const input: Record<string, unknown> = {
      sku: get('sku') || null,
      name: { ar: get('name_ar'), en: get('name_en') },
      desc: { ar: get('desc_ar') || '', en: get('desc_en') || '' },
      category,
      price: num(get('price')),
      was: num(get('was_price')) ?? null,
      stock: num(get('stock')) ?? 0,
      leadHours: num(get('lead_hours')) ?? 24,
      occasions: occasions.length ? occasions : ['birthday'],
      recipients: recipients.length ? recipients : ['friend'],
      imageUrl: imageUrl ?? null,
      gallery,
      active: !['no', 'false', '0', 'لا', 'غير متاح'].includes(activeRaw),
    }
    if (!occRaw.length) warnings.push('occasions: none given — "birthday" used, edit before submitting')
    if (!recRaw.length) warnings.push('recipients: none given — "friend" used')
    if (!imageUrl) warnings.push('image: no photo — add one before submitting for review')
    if (!get('desc_ar') || !get('desc_en')) warnings.push('description: missing — use the assistant or add it before submitting')
    if (typeof input.was === 'number' && typeof input.price === 'number' && input.was <= input.price) errors.push('was_price: must be higher than price')

    // The same rules as the product form (descriptions may be empty in a draft).
    const parsed = zProductInput.safeParse(input)
    if (!parsed.success) for (const iss of parsed.error.issues) errors.push(`${iss.path.join('.') || 'row'}: ${iss.message}`)

    const sku = (input.sku as string | null)?.toLowerCase() ?? null
    let status: ImportRow['status'] = errors.length ? 'error' : 'new'
    let existingId: string | null = null
    if (sku) {
      if (seenSku.has(sku)) { errors.push(`sku: duplicate of row ${seenSku.get(sku)} in this file`); status = 'error' }
      else seenSku.set(sku, row)
      const ex = bySku.get(sku)
      if (ex && status !== 'error') { existingId = ex.id; status = ctx.mode === 'update' ? 'update' : 'duplicate' }
    }
    const nm = norm(get('name_ar'))
    if (nm) {
      if (seenName.has(nm)) warnings.push(`name: same Arabic name as row ${seenName.get(nm)}`)
      else seenName.set(nm, row)
      const ex = byName.get(nm)
      if (ex && !existingId) warnings.push(`name: possible duplicate of existing product ${ex.id}${ex.sku ? ` (SKU ${ex.sku})` : ''}`)
    }
    const clean = parsed.success ? (parsed.data as Partial<ProductInput>) : null
    return { row, status, sku: (input.sku as string | null) ?? null, name: get('name_ar') || get('name_en') || `#${row}`, errors, warnings, input: status === 'error' ? null : (clean as Record<string, unknown>), existingId }
  })
}

/* ------------------------------------------------------------------ templates */

const EXAMPLES = [
  { sku: 'RB-001', name_ar: 'صندوق ورد جوري أحمر', name_en: 'Red rose box', desc_ar: 'صندوق أنيق من الورد الجوري الأحمر الطبيعي', desc_en: 'An elegant box of natural red roses', category: 'flowers', price: '260', was_price: '', stock: '12', lead_hours: '4', occasions: 'birthday, anniversary', recipients: 'wife, mother', image: 'rose-box.jpg', gallery: '', active: 'yes' },
  { sku: 'CK-014', name_ar: 'كيكة الفانيلا بالتوت', name_en: 'Vanilla berry cake', desc_ar: '', desc_en: '', category: 'كيك', price: '185', was_price: '210', stock: '6', lead_hours: '24', occasions: 'عيد ميلاد', recipients: 'friend', image: '', gallery: '', active: 'yes' },
]

export function templateCsv() {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const lines = [COLUMNS.map((c) => c.key).join(','), ...EXAMPLES.map((e) => COLUMNS.map((c) => esc(e[c.key])).join(','))]
  return `﻿${lines.join('\r\n')}\r\n`
}

export async function templateXlsx() {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'LAMMA'
  const ws = wb.addWorksheet('Products', { views: [{ state: 'frozen', ySplit: 2, rightToLeft: true }] })
  ws.addRow(COLUMNS.map((c) => c.key))
  ws.addRow(COLUMNS.map((c) => c.ar))
  EXAMPLES.forEach((e) => ws.addRow(COLUMNS.map((c) => e[c.key])))
  ws.getRow(1).font = { bold: true, color: { argb: 'FF0F3B2E' } }
  ws.getRow(2).font = { italic: true, color: { argb: 'FF8A7B6A' } }
  ws.columns.forEach((col) => { col.width = 22 })
  const vals = wb.addWorksheet('Values', { views: [{ rightToLeft: true }] })
  vals.addRow(['النوع / Type', 'المعرّف / id', 'عربي', 'English'])
  vals.getRow(1).font = { bold: true }
  for (const c of CATEGORIES) vals.addRow(['category', c.id, c.name.ar, c.name.en])
  for (const o of OCCASIONS) vals.addRow(['occasion', o.id, o.name.ar, o.name.en])
  for (const r of RECIPIENTS) vals.addRow(['recipient', r.id, r.name.ar, r.name.en])
  vals.columns.forEach((col) => { col.width = 24 })
  const help = wb.addWorksheet('Help', { views: [{ rightToLeft: true }] })
  help.addRow(['العمود', 'Column', 'ملاحظات / Notes'])
  help.getRow(1).font = { bold: true }
  for (const c of COLUMNS) help.addRow([c.ar, c.key, c.hint])
  help.addRow([])
  help.addRow(['• الصف الثاني في ورقة Products للتوضيح ويُتجاهل تلقائياً إن لم يحتوِ بيانات صحيحة. احذف أمثلة الصفوف قبل الرفع.'])
  help.addRow([`• الصور: رابط https أو اسم ملف صورة ترفعها مع الملف. الحد الأقصى ${MAX_IMPORT_ROWS} منتج.`])
  help.columns.forEach((col) => { col.width = 40 })
  return Buffer.from(await wb.xlsx.writeBuffer())
}

/** The second template row holds Arabic column labels — drop it if present. */
export function dropLabelRow(table: string[][]) {
  if (table.length > 1 && table[1].some((c) => COLUMNS.some((col) => col.ar === c.trim()))) return [table[0], ...table.slice(2)]
  return table
}
export const allowedImageHost = config.PUBLIC_API_URL
