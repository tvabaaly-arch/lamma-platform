# LAMMA brand system (2026)

Source of truth: the approved brand board, `docs/brand/lamma-brand-board-2026.webp`.

## Logo assets

| File | Use |
| --- | --- |
| `src/assets/brand/lamma-wordmark.webp` · `public/brand/lamma-wordmark.png` | **Primary lockup** (لَمّة + LAMMA): header, emails, footer |
| `src/assets/brand/lamma-mark.webp` · `public/brand/lamma-mark.png` | **Icon-only mark**: loaders, greeting cards, app icon, favicon |
| `src/assets/brand/lamma-logo-stacked.webp` · `public/brand/lamma-logo-stacked.png` | **Stacked** (mark above wordmark): splash screen, print, social |
| `public/brand/favicon-32.png`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` | Browser and home-screen icons (mark on Soft Cream) |
| `public/brand/og-image.png` | Social share image |

**How these were made:**
- The artwork was lifted **pixel-for-pixel** from the brand board: the cream background was removed by per-pixel alpha unmixing. Nothing was redrawn, traced or re-proportioned (script kept in the session notes, re-runnable).
- Because the source is a 1024 × 1536 board, the assets are limited to its resolution. The large lockup is about 450 px wide, which is sharp up to roughly 220 px wide on retina screens.
- **Action needed:** please supply the designer's original vector files (SVG/AI/PDF) or 4× PNGs. They will replace these crops one-for-one: same file names, no code change.

## Rules

- Use the logo on **Soft Cream or white**. On Deep Emerald or photography, place it on a cream badge (`<LogoMark onDark />`). Never recolour, outline, rotate, stretch or add effects.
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
