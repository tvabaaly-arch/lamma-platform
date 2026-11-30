# LAMMA — Production programme progress

Branch: **`develop`**. The live demo on GitHub Pages (`main`) is untouched until a release is authorised.
Status legend: ✅ done and tested · 🟡 in progress or partial · ⬜ not started · ⛔ blocked.

## Phase 0 — Audit & backup ✅

| Item | Status | Evidence |
| --- | --- | --- |
| Repository audit | ✅ | `docs/AUDIT.md` |
| Baseline build and tests on a fresh machine | ✅ | Web build ✓, gift-engine check ✓, 43 API tests ✓ |
| Dependency security upgrade (hono, node-server, drizzle, zod 4, react-router 7, vite patch) | ✅ | API `npm audit`: 0 vulnerabilities. 45 API tests ✓, demo smoke test ✓, API end-to-end 22/22 ✓ |
| Backup and restore scripts with checksums | ✅ | `scripts/backup.sh`, `scripts/restore-db.sh`; drill recorded in `docs/BACKUP_RESTORE.md` |
| External drive | ⛔ → workaround | No computer is connected to the cloud session, so the drive is unreachable. Delivered a portable export plus `docs/EXTERNAL_DRIVE_MACOS.md` |
| Architecture and compliance plan | ✅ | `docs/ARCHITECTURE.md`, `docs/COMPLIANCE.md` |

## Phase 1 — New identity & UX 🟡

| Item | Status | Evidence / notes |
| --- | --- | --- |
| New palette applied app-wide via shared tokens | ✅ | `design/tokens.json` feeds Tailwind; 0 old colours left; contrast checked |
| Logo, mark and stacked lockup from the approved board (not redrawn) | ✅ | `src/assets/brand/*`; screenshots desktop and mobile |
| Favicons, app icons, social image, theme colour | ✅ | `public/brand/*`, `index.html` |
| Loaders: the mark "breathes" (no spinning) | ✅ | `LogoMark spin`, `BrandLoader` |
| Logo on dark sections uses a cream badge | ✅ | Studio, greeting card, sign-in, surprise |
| Branded bilingual email templates (escaped, RTL + LTR) | ✅ | `server/src/emails/*`; 2 email tests; rendered preview checked |
| Brand guide | ✅ | `docs/brand/BRAND.md` |
| Original vector logo files | ⛔ | Waiting for the designer's SVG/AI or 4× PNG files (current assets are board crops) |
| Digital gift card designs on the new identity | 🟡 | Four existing card designs recoloured. Dedicated new designs planned with LAMMA Moment (Phase 4) |
| UX polish pass (header, checkout, dashboards) | ⬜ | Next |

## Phase 2 — Backend foundation ⬜
Granular RBAC (admin roles, merchant staff), audit log, merchant documents and verification, delivery zones (Riyadh launch), normalised variants and inventory movements, media table.

## Phase 3 — Commerce ⬜
Payment provider interface with sandbox and idempotent webhooks, refunds (full and partial), shipments and exceptions, VAT fields (after tax advice), delivery scheduling per zone.

## Phase 4 — AI ⬜
Gift Intelligence concierge, Celebration Architect, natural-language discovery, LAMMA Moment, group gifting (planning and invites), occasion calendar reminders. Every output is validated by the commerce engine.

## Phase 5 — Merchant & admin completion ⬜
Product editor UI, promotions, settlements and payouts, reviews, CMS, support tickets, disputes, Merchant Copilot, Operations Assistant.

## Phase 6 — Security, QA, performance, release ⬜
Pen test, Vite 6+ upgrade, accessibility audit, load test, observability, staging environment, launch checklist (`docs/COMPLIANCE.md` release gate).

## Test evidence log

| Date | Suite | Result |
| --- | --- | --- |
| 2026-11-30 | API (Vitest, real Postgres) | 45 / 45 ✓ |
| 2026-11-30 | Demo smoke (27 routes × desktop and mobile, 54 product photos) | ✓ 0 errors |
| 2026-11-30 | API end-to-end (`e2e/api-flow.mjs`): customer, merchant, recipient, admin | 22 / 22 ✓ |
| 2026-11-30 | Backup and restore drill | ✓ |

## Blockers / decisions needed from the owner

1. **Original logo files** (vector or high-resolution).
2. **Hosting choice and budget** for staging and production (database, API, storage). Must account for PDPL rules on data location.
3. **Payment provider** for the sandbox (for example Moyasar, HyperPay or Tap): create a merchant test account and share sandbox keys through the secure credential form.
4. **SMS provider** (for example Unifonic), and a sender ID registration.
5. **Legal and tax advisers** for `docs/COMPLIANCE.md` items 1–5.
