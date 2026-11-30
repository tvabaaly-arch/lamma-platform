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

## Blockers / decisions needed from the owner

2. **Hosting choice and budget** for staging and production (database, API, storage). Must account for PDPL rules on data location.
3. **Payment provider** for the sandbox (for example Moyasar, HyperPay or Tap): create a merchant test account and share sandbox keys through the secure credential form.
4. **SMS provider** (for example Unifonic), and a sender ID registration.
5. **Legal and tax advisers** for `docs/COMPLIANCE.md` items 1–5.
