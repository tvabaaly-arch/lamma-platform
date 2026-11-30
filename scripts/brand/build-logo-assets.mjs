// Builds every LAMMA logo asset from the approved master vector:
//   docs/brand/LAMMA_Logo_Guidelines.svg  (final approved logo, kept byte-for-byte)
// Derived SVGs copy each <path> verbatim — only the viewBox (crop) changes, plus one clip rectangle
// that separates the wordmark from the gift box. The script fails if any path differs from the master.
// Usage: node scripts/brand/build-logo-assets.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const MASTER = 'docs/brand/LAMMA_Logo_Guidelines.svg'
const src = readFileSync(MASTER, 'utf8')
const defs = src.slice(src.indexOf('<defs>'), src.indexOf('</defs>') + 7)
const paths = [...src.matchAll(/<path class="(st\d)" d="([^"]+)"\/>/g)].map((m) => ({ cls: m[1], d: m[2], raw: m[0] }))
const group = src.slice(src.indexOf('<g class="st6">'), src.lastIndexOf('</g>') + 4) // Arabic wordmark (clipped in master)
const [green, coral, gold] = ['st1', 'st2', 'st5'].map((c) => paths.find((p) => p.cls === c).raw)
if (!green || !coral || !gold || !group.includes('st4')) throw new Error('Unexpected master structure')

// Artwork bounds measured from the master (SVG user units)
const VIEW = {
  stacked: '204 79 325 441', // full lockup: stars → LAMMA
  mark: '247 79 240 269', //   gift mark with stars (box bottom = y 338)
  wordmark: '204 302 325 218', // لَمّة + LAMMA (primary lockup)
}
const svg = (viewBox, body, title) => `<?xml version="1.0" encoding="UTF-8"?>
<!-- Derived from ${MASTER} by scripts/brand/build-logo-assets.mjs — paths are verbatim, do not edit by hand. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${title}">
  <title>${title}</title>
  ${defs}
  ${body}
</svg>
`
const out = {
  stacked: svg(VIEW.stacked, `${green}\n  ${coral}\n  ${gold}\n  ${group}`, 'لَمّة LAMMA'),
  mark: svg(VIEW.mark, `${green}\n  ${coral}\n  ${gold}`, 'LAMMA'),
  wordmark: svg(VIEW.wordmark,
    `<clipPath id="lamma-below-mark"><rect x="200" y="340" width="330" height="190"/></clipPath>\n  <g clip-path="url(#lamma-below-mark)">${green}${gold}</g>\n  ${group}`, 'لَمّة LAMMA'),
}

// Integrity: every path in every derived file exists verbatim in the master.
for (const [k, s] of Object.entries(out)) {
  for (const m of s.matchAll(/ d="([^"]+)"/g)) if (!src.includes(` d="${m[1]}"`)) throw new Error(`${k}: path differs from master`)
}

mkdirSync('src/assets/brand', { recursive: true }); mkdirSync('public/brand', { recursive: true })
const files = { stacked: 'lamma-logo-stacked', mark: 'lamma-mark', wordmark: 'lamma-wordmark' }
for (const [k, name] of Object.entries(files)) {
  writeFileSync(`src/assets/brand/${name}.svg`, out[k])
  writeFileSync(`public/brand/${name}.svg`, out[k])
}
writeFileSync('public/brand/favicon.svg', out.mark)

// Raster renders (for favicons, app icons, emails and social previews) — rendered from the vectors.
const CREAM = '#FFF5EC'
const b = await chromium.launch()
const page = await b.newPage()
async function render(file, svgText, w, h, { bg = 'transparent', pad = 0 } = {}) {
  await page.setViewportSize({ width: w, height: h })
  const uri = 'data:image/svg+xml;base64,' + Buffer.from(svgText).toString('base64')
  await page.setContent(`<html><body style="margin:0;background:${bg}"><div style="width:${w}px;height:${h}px;display:grid;place-items:center;box-sizing:border-box;padding:${pad}px"><img src="${uri}" style="max-width:100%;max-height:100%"></div></body></html>`)
  await page.waitForFunction(() => document.images[0]?.complete)
  await page.screenshot({ path: `public/brand/${file}`, omitBackground: bg === 'transparent' })
}
await render('favicon-32.png', out.mark, 32, 32, { pad: 1 })
await render('icon-192.png', out.mark, 192, 192, { bg: CREAM, pad: 24 })
await render('icon-512.png', out.mark, 512, 512, { bg: CREAM, pad: 64 })
await render('apple-touch-icon.png', out.mark, 180, 180, { bg: CREAM, pad: 22 })
await render('lamma-wordmark.png', out.wordmark, 480, 322) // email header (displayed at 120–160 px)
await render('lamma-mark.png', out.mark, 512, 574)
await render('lamma-logo-stacked.png', out.stacked, 650, 882)
await render('og-image.png', out.stacked, 1200, 630, { bg: CREAM, pad: 90 })
await b.close()
console.log('✓ logo assets built from', MASTER)
