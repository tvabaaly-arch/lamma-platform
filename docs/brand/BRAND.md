# LAMMA brand system (2026)

Source of truth: **`docs/brand/LAMMA_Logo_Guidelines.svg`**, the final approved vector logo (Adobe Illustrator export), kept byte-for-byte.

## Logo assets (all generated from the master)

Run `node scripts/brand/build-logo-assets.mjs` to regenerate every file. Each derived SVG copies the master's paths **verbatim**: only the crop (viewBox) changes. The script refuses to write anything if a path differs from the master.

| File | Use |
| --- | --- |
| `src/assets/brand/lamma-wordmark.svg` (+ `public/brand/`) | **Primary lockup** (لَمّة + LAMMA): header, footer, surprise page |
| `src/assets/brand/lamma-mark.svg` (+ `public/brand/favicon.svg`) | **Icon-only mark**: loaders, greeting cards, favicon |
| `src/assets/brand/lamma-logo-stacked.svg` | **Stacked** (mark above wordmark): splash, print, social |
| `public/brand/favicon-32.png`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` | Browser and home-screen icons (mark on Soft Cream), rendered from the vector |
| `public/brand/lamma-wordmark.png` | Email header (emails need PNG), rendered from the vector |
| `public/brand/og-image.png` | Social share image |

The wordmark lockup uses one clip rectangle (y ≥ 340) to separate «لمّة / LAMMA» from the gift box above it. Nothing inside the artwork is clipped.

Superseded raster crops from the brand board are kept for reference in `docs/brand/legacy-raster/` and are no longer used by the app.

## Rules

- Use the logo on **Soft Cream or white**. On Deep Emerald or photography, place it on a cream badge (`<LogoMark onDark />`). Never recolour, outline, rotate, stretch or add effects. Note the master uses `#045442` for the Arabic wordmark and `#0F5A48` for the mark and LAMMA: keep both as supplied.
- Keep clear space of at least the height of the gold star around the lockup.
- Minimum sizes: wordmark 28 px high, mark 20 px.
- Motion: the mark may fade in or "breathe" (loading). It is never spun.

## Colour

| Token | Hex | Role |
| --- | --- | --- |
| Deep Emerald | `#0F5A48` | Primary: headings, buttons, navigation |
| Coral Peach | `#FF8F70` | Highlight: badges, notification dots, accents (sparingly) |
| Soft Cream | `#FFF5EC` | Dominant background |
| Warm Gold | `#E1B15D` | Accent: stars, focus, premium details. Use `gold-700 #836736` for gold text |
| Cocoa Taupe | `#8E5B4E` | Secondary text, warm details |

- Shades are derived in `design/tokens.json`, which is shared by the web app (Tailwind) and the mobile app.
- The Tailwind token name `blush` is kept for compatibility and now holds Coral Peach (alias `coral`).
- Accessible pairs (WCAG ratio) are listed in the tokens file. Error text uses `blush-700 #A44F38` (5.6:1 on white).

## Typography

- **Readex Pro** for display: headings, large numbers. It renders Arabic letterforms faithfully, including dotted final ي.
- **IBM Plex Sans Arabic** for body text and UI.
- **Cormorant Garamond** for small editorial accents only.
- Arabic RTL is primary. Every string also has a polished English LTR version.

## Photography & imagery

- Real product photography first, with warm natural light and cream or neutral surfaces.
- AI or concept visuals must be labelled as concepts and never presented as the product a customer will receive.
- Minimal icons; no decorative clutter.
