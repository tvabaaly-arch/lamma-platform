# LAMMA — Repository audit (Phase 0)

Audited: `tvabaaly-arch/lamma-platform` at `798fb69` (main), on 2026-11-30, before any production work.
Method: read the code, ran every build and test, ran browser end-to-end tests, ran `npm audit`, and did a backup/restore drill.

## 1. What exists

| Area | State | Evidence |
| --- | --- | --- |
| Web app | Vite 5 + React 18 + TypeScript + Tailwind + Zustand, `HashRouter`. 17 pages, Arabic RTL first with English LTR. ~9.3k lines across web + API | `npm run build` ✓, `tsc` ✓ |
| Offline demo | Runs entirely in the browser with a static catalogue (123 products, 15 fictional stores) and a local-storage "database" | Live site; smoke test 27 routes × desktop/mobile ✓ |
| API (`server/`) | Hono + PostgreSQL 16 + Drizzle. 16 tables, phone OTP + JWT with refresh-token rotation, server-side pricing, atomic stock reservation, orders split per store, status flow, merchant and admin APIs, SSE realtime, rule-based gift engine | 43 API tests ✓ (now 45) |
| Live-API web mode | `VITE_API_URL` switches the web app to the API (catalogue, accounts, orders, dashboards) | Browser end-to-end test: 22/22 checks ✓ |
| CI/CD | GitHub Actions: Pages deploy (`main`), live smoke test, API tests with Postgres | All green on `798fb69` |
| Docs | README, `server/README.md`, `docs/API.md` | — |

## 2. What is demo-grade and must not be mistaken for production

| Item | Where | Why it is not production |
| --- | --- | --- |
| Static catalogue in the bundle | `src/data/catalog.ts` | Real products must come only from the database. The demo build ships fictional data |
| Ratings, review counts and reviews | `catalog.ts` (`rating`, `reviews`, `REVIEW_POOL`) | Fictional. They must come from verified purchases |
| Synthetic dashboard charts (demo mode) | `MerchantDash.tsx` `syntheticSeries`, `AdminDash.tsx` | Invented numbers. In API mode these are already replaced with real data |
| "AI" | `src/lib/ai.ts` | A transparent rule engine, not a language model. It is labelled `rules-v1` |
| Payments | `server/src/providers/payments.ts` | `demo` provider: marks orders paid and charges nothing. No webhooks and no idempotency keys yet |
| SMS OTP | `providers/sms.ts` | Console provider. `OTP_DEV_CODE` is forbidden in production |
| Email | `providers/email.ts` (added in Phase 1) | Console provider |
| Uploads | `providers/storage.ts` | Local disk, no image processing, no virus scanning |
| Rate limiting | `lib/rate-limit.ts` | In memory, so it only works with a single instance |
| Delivery | Flat SAR 20 per store | No zones, couriers, ETA or exception handling |
| Promo codes | — | Percentage codes only, no per-customer limits |

## 3. Gaps against the production master plan

**Data model** (missing tables or concepts):
- merchant staff and permissions
- normalised variants and per-variant inventory (variants are JSON today)
- media library
- delivery zones and schedules
- payments, payment attempts and refunds as first-class records
- commissions ledger, settlements and payouts
- reviews
- returns, disputes and support tickets
- notifications and preferences
- CMS (pages, banners, campaigns)
- AI recommendation logs
- group gifts
- wishlists (shared)
- audit log
- VAT fields and invoices

**Platform:**
- **Access control:** granular RBAC (only three coarse roles today) and an audit trail for admin actions.
- **Payments:** idempotent payment webhooks, partial refunds and a delivery-exception workflow.
- **Privacy:** consent and data-subject requests (PDPL).
- **Operations:** structured logging, metrics and error tracking.
- **Search and media:** real search (Postgres full-text search is sufficient for launch) and an image pipeline (resize to WebP).

**Customer:**
- returns and refunds UI, support, reviews, notifications centre
- group gifting, AI concierge chat, Celebration Architect
- shareable wishlists, address book in checkout
- SEO (see 5.2)

**Merchant:**
- staff, delivery zones, promotions, settlements, reviews
- AI copilot with approval before publishing
- product creation UI (the API exists, the web form does not)

**Admin:**
- CMS, disputes, refunds, settlements, support, AI configuration
- audit log viewer, operational monitoring

## 4. Security findings

| Finding | Severity | Status |
| --- | --- | --- |
| `hono`, `@hono/node-server`, `drizzle-orm` had published advisories | High | **Fixed** (hono 4.13, node-server 2.1, drizzle 0.45). Tests ✓ |
| `zod` memory exhaustion on oversized collections | High (mitigated by the 6 MB body limit) | **Fixed** (zod 4). Tests ✓ |
| `react-router` open redirect via backslash | Moderate | **Fixed** (react-router 7.18). Demo + API end-to-end tests ✓ |
| `vite`/`esbuild` dev-server issues | High/Moderate, **dev server only** (not in any build) | Accepted until the Vite 6+ upgrade (Phase 6). Never expose `npm run dev` to a network |
| No audit log for admin actions | Medium | Phase 2 |
| Admin is a single all-powerful role | Medium | Phase 2 (granular permissions) |
| `JWT_SECRET`, `OTP_DEV_CODE` guarded in production config | — | ✓ already enforced |
| Server-side pricing; per-order secret for public links; uploads checked by file content | — | ✓ already in place |

## 5. Architecture decisions

### 5.1 Keep TypeScript + PostgreSQL + Drizzle + Hono for the API

**Decision: keep and extend.** It is small, fast and tested, already uses transactions and row locks, and the schema is migration-managed. There is nothing to gain from a rewrite.

### 5.2 Frontend: keep Vite/React for now, plan SSR for public pages

**Decision: keep the Vite/React SPA for the app** (checkout, account, dashboards, builder). These are interactive, sit behind sign-in, and are already built and tested.

**Known limitation:** `HashRouter` URLs (`/#/product/…`) are not indexed well by search engines. Before a public launch, product, category, merchant and occasion pages need indexable URLs.

**Plan:**
1. Switch to `BrowserRouter`. This needs a host with rewrites (not GitHub Pages).
2. Add server-side rendering or pre-rendering for public catalogue pages. Options are Vite SSR, or moving only the public storefront to a framework such as Next.js.
3. Choose between the two by measured SEO need at launch, not now.

A full migration today would risk working features for no tested benefit.

### 5.3 Monorepo with shared domain code

**Decision: keep the shared code.** `src/lib/model.ts` (pricing), `src/data/catalog.ts` (types) and `src/lib/ai.ts` (engine) are already shared by web and API.

**Next step:** move them into `packages/shared` when the mobile app starts.

### 5.4 Providers behind interfaces

**Decision: keep.** SMS, email, payments, storage, delivery and AI each sit behind one interface with a sandbox or console implementation. Real providers are added only with sandbox credentials, and production is enabled only after the legal and operational checks in `COMPLIANCE.md`.

## 6. Backup status (Phase 0)

- Backups: `scripts/backup.sh` (database dump, git bundle of all branches, uploads, SHA-256 checksums).
- Restore: `scripts/restore-db.sh` refuses non-empty targets.
- **Restore drill passed:** the restored database matched the source on row counts (123 products, 19 orders, 24 users, 199 events) and the order sequence. The git bundle cloned successfully.
- External drive: not reachable from the cloud session. See `EXTERNAL_DRIVE_MACOS.md` and the portable export.
