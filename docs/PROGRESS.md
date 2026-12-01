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
| Original vector logo files | ✅ | Final approved SVG integrated (Phase 2 table) |
| Digital gift card designs on the new identity | 🟡 | Four existing card designs recoloured. Dedicated new designs planned with LAMMA Moment (Phase 4) |
| UX polish pass (header, checkout, dashboards) | ⬜ | Next |

## Phase 2 — Backend foundation ✅ (first slice)

| Item | Status | Evidence |
| --- | --- | --- |
| Final vector logo integrated everywhere (site, dashboards, favicons, app icons, emails, social) | ✅ | `docs/brand/LAMMA_Logo_Guidelines.svg` master; `scripts/brand/build-logo-assets.mjs` (verbatim paths, integrity check); screenshots on desktop and mobile |
| `server/.env` loading | ✅ | Verified: file values apply and real environment variables win |
| Admin roles (super, ops, finance, catalog, support) and store staff roles with one permission matrix | ✅ | `server/src/lib/permissions.ts`; `test/rbac.test.ts` |
| Store staff management (invite, change role, remove; last owner protected; access revoked immediately) | ✅ | `test/rbac.test.ts` |
| Audit log of privileged actions (actor, role, before/after, IP) | ✅ | `GET /admin/audit`; tests |
| Inventory ledger with opening balances; ledger = stock for every product | ✅ | `test/delivery.test.ts` (reconciliation query) |
| Riyadh delivery zones (fee, lead time, admin-editable) | ✅ | `test/delivery.test.ts` |
| Migrations additive only, applied in place to the existing dev database (backup taken each time) | ✅ | 0001–0003; orders, users and products preserved |
| Merchant documents and verification, normalised variants, media library | ⬜ | Next |

## Phase 3 — Commerce 🟡

| Item | Status | Evidence |
| --- | --- | --- |
| Payment sandbox gateway: hosted checkout and HMAC-signed webhooks (verified, time-boxed, de-duplicated, amount-checked) | ✅ | `test/payments.test.ts`; browser journey `e2e/sandbox-flow.mjs` (also in CI) |
| Idempotent checkout (Idempotency-Key, safe under concurrency); payment retry after a decline | ✅ | Tests plus a browser double-click check |
| Refunds: automatic on store rejection (with discount share) and on cancellation; admin partial and full; late payments refunded | ✅ | `test/payments.test.ts` |
| Courier details, delivery exceptions, redelivery attempts | ✅ | `test/delivery.test.ts` |
| Checkout shows the server quote (zone fee, validated promo) in API mode | ✅ | `e2e/api-flow.mjs` |
| Real Saudi gateway (Moyasar, HyperPay or Tap) | ⛔ | Needs a sandbox merchant account and keys from the owner |
| VAT and e-invoicing | ⛔ | Needs tax advice (see `COMPLIANCE.md`) |
| Settlements and payouts ledger | ⬜ | Phase 5 |

## Core marketplace (owner, merchant, customer) ✅

| Area | Status | Evidence |
| --- | --- | --- |
| Owner console: stores and applications, customers (suspend), product moderation, categories, orders (override, refund, cancel), commissions and settlements, coupons, homepage CMS, support tickets, reviews and returns, admin staff and permissions, settings and AI switches, audit log | ✅ | `src/pages/admin/AdminConsole.tsx`; `test/marketplace.test.ts`; browser tour (14 sections, 0 errors, desktop and mobile) |
| Merchant hub: catalogue editor (photo upload, options, discount, stock, stock history), orders, returns, reviews and replies, store coupons, team, payouts and settlements, store settings, support | ✅ | `src/pages/merchant/StoreOps.tsx`; browser tour (12 tabs) |
| Customer: profile, addresses, wishlists (shareable), returns, reviews, notifications, support; occasions, favourites, cart, checkout and tracking | ✅ | `src/pages/account/AccountPanels.tsx`; browser tour (9 tabs) |
| Onboarding: apply → owner approves → merchant hub | ✅ | `e2e/marketplace-flow.mjs` |
| Required journey: approval → publish → purchase → fulfilment → tracking → commission → **API restart** → data intact → cross-store access refused | ✅ | `e2e/marketplace-flow.mjs`: 23/23 (also in CI) |
| Fixes found by tests: checkout delivery slots now use Saudi time on any device; a cross-store order lookup returned 500 instead of 404; the Sell form lost contact details when signing in on the page | ✅ | Regression tests added |

## Merchant catalogue & onboarding ✅

| Area | Status | Evidence |
| --- | --- | --- |
| Onboarding: application with IBAN and verification documents (stored privately, served only to the applicant and reviewers); owner checklist (CR, IBAN, contact, documents) required before approval; "needs more info" → applicant updates → resubmits; storefront setup checklist in the merchant hub (profile, logo, IBAN, verified, first product, submitted, published) | ✅ | `routes/applications.ts`, `admin.ts`; `src/pages/Sell.tsx`, `admin/CatalogAdmin.tsx` |
| Bulk import (Excel .xlsx or CSV): Excel/CSV templates (with Values and Help sheets), Arabic or English headers, photo mapping by file name, row validation with the product-form rules, duplicate SKU detection (in file and in store), possible-duplicate name warnings, preview stored server-side, single commit, skip or update mode, optional submit-for-review | ✅ | `services/imports.ts`, `routes/imports.ts`; import wizard in `merchant/CatalogOps.tsx` |
| Product management: main photo and up to 8 gallery photos, price and was-price, options with price deltas, stock with ledger, preparation time, availability, SKU, SEO title/description/keywords | ✅ | `merchant/CatalogOps.tsx`; product page shows the gallery and SEO title/description |
| Writing assistant (rule-based, labelled simulated; no prices): Arabic/English description, category, occasions, recipients and SEO suggestions; nothing is saved until the merchant applies it; accepted fields recorded | ✅ | `services/product-assist.ts`; owner switch in Settings |
| Publishing workflow: Draft → Submitted → Under review → Approved / Changes requested / Rejected → Published, with reasons, notifications and a full history per product | ✅ | `services/listing.ts`; `listing_events` table |
| Reapproval rules (owner-configurable): price (with % threshold), photos, name, description/SEO, category, options, occasions. Critical edits to a live product are held as a pending change while the approved version stays live; stock, preparation time and availability apply at once; trusted stores skip review | ✅ | Settings → review rules; `test/catalog.test.ts` |
| Owner tools: review queue (new listings and changes, with before/after), store catalogues (create/edit/import on a store's behalf: published directly, audited), add categories, trusted stores, listing suspension, commissions | ✅ | `admin/CatalogAdmin.tsx` |
| Required journey: onboarding → approval → Excel import → review → publication → customer visibility → product update → reapproval (+ API restart, isolation) | ✅ | `e2e/catalog-flow.mjs`: 31/31 (also in CI) |

Existing products were migrated as **published** (migration `0006`, additive); the dev database was backed up first.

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
| 2026-11-30 | API after Phase 2–3 slice | 69 / 69 ✓ |
| 2026-11-30 | Browser: API journey (23 checks) and sandbox payment journey (7 checks) | ✓ |
| 2026-11-30 | Offline demo smoke (27 routes × 2 viewports) | ✓ 0 errors |
| 2026-12-01 | API (Vitest, real Postgres) | 81 / 81 ✓ (3 consecutive runs) |
| 2026-12-01 | Browser: marketplace journey with API restart (23), customer/merchant/admin journey desktop and mobile (23 each), sandbox payments (7) | ✓ |
| 2026-12-01 | Offline demo smoke | ✓ 0 errors |
| 2026-12-01 | API after catalogue & onboarding | 96 / 96 ✓ |
| 2026-12-01 | Browser: catalogue journey (31), marketplace (23), customer/merchant/admin desktop and mobile (23 each), sandbox (7); UI tour of 16 owner sections, 12 merchant tabs, 9 account tabs on desktop and mobile: 0 errors, no overflow | ✓ |
| 2026-12-01 | Offline demo smoke (27 routes × 2 viewports) | ✓ 0 errors |

## Blockers / decisions needed from the owner

1. **Hosting choice and budget** for staging and production (database, API, storage). Must account for PDPL rules on data location.
2. **Payment provider** for the sandbox (for example Moyasar, HyperPay or Tap): create a merchant test account and share sandbox keys through the secure credential form.
3. **SMS provider** (for example Unifonic), and a sender ID registration.
4. **Legal and tax advisers** for `docs/COMPLIANCE.md` items 1–5.
