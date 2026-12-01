# LAMMA API reference (v1)

Base URL: `{PUBLIC_API_URL}/api/v1` — locally `http://localhost:8787/api/v1`.

- **Format:** JSON in and out. Money is in **SAR** (numbers, e.g. `199.5`); the database stores halalas.
- **Bilingual text:** every name or label is `{ "ar": "…", "en": "…" }`.
- **Phones:** Saudi mobiles are accepted as `05XXXXXXXX`, `5XXXXXXXX`, `+9665XXXXXXXX` or with Arabic digits, and are returned as `05XXXXXXXX`.
- **Auth:** `Authorization: Bearer <accessToken>`. Access tokens last 30 min; renew them with the refresh token.
- **Product shape:** products use the same shape as the web app's `Product` type (`src/data/catalog.ts`), plus `images: { full, sm }` (absolute URLs) and `available`.
- **Order shape:** orders use the same shape as the web app's `Order` type (`src/lib/model.ts`), plus `status`, `paymentStatus`, `publicToken` (owner only) and `cancelled`.

## Errors

```json
{ "error": { "code": "cart_invalid", "message": "The order cannot be placed — please review the cart", "messageAr": "تعذر إتمام الطلب، راجع السلة", "details": [ … ] } }
```

| Status | Typical codes |
| --- | --- |
| 400 | `validation_error` (details = `[{ path, message }]`), `cart_invalid`, `otp_invalid`, `otp_expired`, `payment_failed` |
| 401 | `unauthorized` (missing, expired or invalid token) |
| 403 | `forbidden` (wrong role) |
| 404 | `not_found` (also returned for other people's orders) |
| 409 | `insufficient_stock`, `invalid_transition`, `cannot_cancel`, `promo_used_up`, `already_reviewed` |
| 429 | `rate_limited` (see the `Retry-After` header) |

Cart and quote problems use these codes: `product_unavailable`, `invalid_variant`, `insufficient_stock`, `city_not_served`, `slot_unavailable`, `invalid_date`, `promo_invalid`, `promo_expired`, `promo_used_up`, `promo_min_subtotal` and `empty_cart`.

## Roles

| Role | Can do |
| --- | --- |
| guest | Browse the catalogue, get quotes, use the gift engine, open tracking or surprise links that carry a token |
| `customer` | Everything a guest can, plus cart, favourites, addresses, saved occasions, placing and paying for orders, cancelling an order before a store accepts it |
| `merchant` | Their own store: profile, products, stock, orders and status updates, stats |
| `admin` | Platform staff with an **admin role** (`super`, `ops`, `finance`, `catalog`, `support`). Each admin endpoint requires a permission. Admins can act inside a store on `/merchant/*` by sending `X-Merchant-Id: <storeId>` (permission-checked) |

**Store staff roles:** `owner`, `manager`, `catalog`, `fulfilment`, `finance`.

- The role is read from the database on every request, so removing someone takes effect immediately.
- The full permission matrix is in `server/src/lib/permissions.ts`.

| Store permission | Roles |
| --- | --- |
| orders.read | owner, manager, fulfilment, finance |
| orders.fulfil (status changes) | owner, manager, fulfilment |
| products.manage, uploads | owner, manager, catalog |
| stats.read | owner, manager, finance |
| profile.manage | owner, manager |
| staff.manage | owner |

---

## Catalogue (public)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` *(outside `/api/v1`)* | `{ ok, env, providers }` |
| GET | `/meta` | Categories, collections, cities, occasions, recipients, age groups, interests, relationships, delivery slots, status flow, payment methods, delivery fee |
| GET | `/catalog/bootstrap` | Everything needed to render the storefront: `meta` + `merchants` (each with `status`) + `products` (listed) + `archived` (for order history). Supports `ETag`: send it back in `If-None-Match` to get `304` |
| GET | `/categories` | With `productCount` |
| GET | `/products` | Query (all optional): `cat`, `for` (`kids`, `her`, `him`, `baby`, `personalized`), `merchant`, `city`, `occasion`, `recipient`, `age`, `q` (Arabic or English search), `min`, `max`, `sameDay=1`, `ids=a,b`, `sort` (`popular`, `new`, `price-asc`, `price-desc`, `rating`), `page`, `limit` (≤100). Returns `{ total, page, limit, items }` |
| GET | `/products/:id` | `{ product, merchant, related }` |
| GET | `/merchants` | Active stores. Query: `city`, `cat` |
| GET | `/merchants/:id` | `{ merchant, products }` |

## Gift engine (public, rule-based)

All responses include `engine: "rules-v1"`: a transparent rule-based engine, not an external AI model.

| Method | Path | Body |
| --- | --- | --- |
| POST | `/ai/parse` | `{ text }` → `{ brief }` (occasion, recipient, city, budget, age, interests… read from Arabic or English text) |
| POST | `/ai/bundles` | `{ brief }` → `{ bundles: [3], poolNotes }`. Each bundle has `items` (with `product`, `unit`, `reason`), `subtotal`, `notes` |
| POST | `/ai/alternatives` | `{ productId, brief, exclude? }` → swaps for the builder |
| POST | `/ai/suggestions` | `{ brief, exclude? }` → items to add |
| GET | `/ai/messages?occasion=` | Greeting-card suggestions |

`brief` = `{ occasion, recipient, budget (50–50000), city, date?, style? ('', luxe, simple, fun), age?, interests?, relationship?, text? }`.

## Pricing & delivery (public)

| Method | Path | Body |
| --- | --- | --- |
| POST | `/cart/quote` | `{ items: [{ productId, variant, qty, note?, bundle? }], city?, promoCode?, date?, slot? }` → `{ lines, merchants, subtotal, delivery, discount, total, maxLeadHours, promo, problems }` |
| POST | `/delivery/slots` | `{ items, days? }` → bookable slots per day, based on the cart's longest preparation time |
| POST | `/promo/validate` | `{ code, items? }` → `{ valid, promo, discount }` or `{ valid: false, problem }` |

**Delivery** is priced per store by **zone**:
- `GET /delivery/zones?city=riyadh` lists the five Riyadh launch zones (districts, fee, extra lead time).
- `POST /cart/quote` and `POST /delivery/slots` accept `district` and return `zone`, `deliveryFeePerStore` and the zone-adjusted `maxLeadHours`.
- An unknown district falls back to SAR 20 and is never blocked. The server always recomputes prices and never trusts totals sent by a client.

## Auth

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| POST | `/auth/otp/request` | `{ phone }` | `{ sent, expiresIn, devMode }`. Limited to 1 request per 30 s and 6 per hour per phone |
| POST | `/auth/otp/verify` | `{ phone, code, name? }` | `{ accessToken, refreshToken, expiresIn, user, isNew }` |
| POST | `/auth/refresh` | `{ refreshToken }` | A new token pair (rotation). Reusing an old refresh token signs out every session of that user |
| POST | `/auth/logout` | `{ refreshToken }` | `{ ok }` |

`user` = `{ id, phone, name, email, role, merchantId, lang }`. Codes expire after 5 minutes and allow 5 attempts.

## Account (customer)

| Method | Path | Notes |
| --- | --- | --- |
| GET / PATCH | `/me` | PATCH `{ name?, email?, lang? }` |
| GET / PUT / DELETE | `/me/cart` | Server cart, shared by web and mobile. PUT `{ items, city?, promoCode? }` returns the quote too |
| GET | `/me/favorites` | `{ ids, products }` |
| PUT / DELETE | `/me/favorites/:productId` | |
| GET / POST | `/me/addresses` | POST `{ label, name, phone, city, district, address? }` |
| DELETE | `/me/addresses/:id` | |
| GET / POST | `/me/occasions` | Reminders. POST `{ title, occasion, recipient?, date (YYYY-MM-DD), yearly?, remindDays?, note? }`. Items include `daysUntil` |
| DELETE | `/me/occasions/:id` | |

## Orders

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/orders` | Checkout (see below). Reserves stock and returns `{ order, payment }` |
| POST | `/orders/:id/pay` | Demo payment provider: confirms payment (nothing is charged). Merchants only see paid orders |
| GET | `/orders` | My orders (newest first) |
| GET | `/orders/:id` | One order (owner only) |
| POST | `/orders/:id/cancel` | Allowed until a store accepts. A paid order is refunded and stock is restored |
| GET | `/orders/:id/stream` | Server-Sent Events for live status (`?access_token=` works for `EventSource`) |
| GET | `/track/:id?token=` | Public tracking link. Hides phone, address and prices |
| GET | `/track/:id/stream?token=` | Live updates for the public link |
| GET | `/surprise/:id?token=` | Digital surprise for the recipient |
| POST | `/surprise/:id/reveal?token=` | Marks the surprise as opened |

Checkout body:

```json
{
  "lines": [{ "productId": "ph01", "variant": { "size": "grand" }, "qty": 1 }],
  "recipient": { "name": "هيفاء", "phone": "0551234567", "city": "riyadh", "district": "حي النرجس", "address": "" },
  "sender": { "name": "نورة" },
  "delivery": { "date": "2026-11-02", "slot": "18:00–22:00" },
  "card": { "design": 0, "message": "كل عام وأنتِ بخير", "from": "نورة", "hidePrice": true },
  "surprise": true,
  "occasion": "birthday",
  "promoCode": "LAMMA10",
  "payment": "mada"
}
```

`payment` is one of `mada`, `apple`, `stc` or `tabby`.

### Payments

| Provider | How payment completes |
| --- | --- |
| `demo` (development default) | `POST /orders/:id/pay` confirms instantly. Refused in production |
| `sandbox` | `payment.kind = "redirect"`: send the customer to `payment.url` (hosted test checkout). The gateway confirms with a **signed webhook**, then redirects to `returnUrl + orderId + ?payment=succeeded|failed|cancelled` |
| Real gateway (Moyasar, HyperPay, Tap…) | Same contract as `sandbox`, added with sandbox keys |

Rules:
- **`Idempotency-Key` header** on `POST /orders` (8–100 characters). Repeating a key returns the same order (`200`, `replayed: true`) instead of creating another, even for concurrent requests.
- **`returnUrl`** must be on an allowed web origin (`CORS_ORIGINS`). Other domains are rejected.
- **`POST /orders/:id/payments { returnUrl? }`** starts a new payment attempt for a pending order, for example after a declined card.
- **`POST /webhooks/payments/:provider`** receives provider webhooks:
  - The `lamma-signature: t=<unix>,v1=<HMAC-SHA256(t + "." + body)>` header must be valid and less than 5 minutes old.
  - Events are de-duplicated by event ID.
  - An amount mismatch never marks an order paid.
  - A payment that arrives after an order expired is refunded automatically.

### Refunds

- **Automatic:**
  - A store rejecting its part refunds exactly that part: its items plus delivery, minus its share of any order discount.
  - Cancelling a paid order refunds whatever is still unrefunded.
- **Order fields:** orders show `paymentStatus` = `paid`, `partially_refunded` or `refunded`, plus `refundedAmount` and `refunds[]` (owner and admin views). `payment` in the response is `{ provider, demo, kind: "confirm", path }` today. A real gateway will return `{ kind: "redirect", url }` instead.

Unpaid orders expire after `UNPAID_ORDER_TTL_MIN` (default 30 min), and their stock is released.

**Delivery exceptions:**
- From `out`, a store can report `exception` (a `note` is required).
- The next step from `exception` is `out` again, a redelivery attempt that is counted in `delivery.attempts`.
- Admins can cancel an unresolved exception, which refunds that store's part.
- Each `sub` entry includes `delivery { courierName, trackingUrl, attempts, zone }`. Owner, store and admin views also include `trackingRef` and `exceptionReason`; the public link does not.

**Order status:** each store moves its own part of an order through `placed → accepted → preparing → ready → out → delivered`. A store can also reject its part from `placed`. The order's overall `status` is the slowest open part. `rejected` and `cancelled` are final.

## Merchant (role `merchant`, or `admin` with `X-Merchant-Id`)

| Method | Path | Notes |
| --- | --- | --- |
| GET / PATCH | `/merchant/me` | Store profile and 30-day stats. PATCH `{ tagline?, about?, prepTime?, cities?, contactPhone?, contactEmail? }` |
| GET | `/merchant/orders?status=` | Paid orders for this store only (their lines and their part). `status` = a step, or `open` |
| GET | `/merchant/orders/:id` | |
| PATCH | `/merchant/orders/:id/delivery` | `{ courierName?, trackingRef?, trackingUrl? (https) }` |
| GET | `/merchant/products/:id/inventory` | Current stock and the movement ledger (`opening_balance`, `order_reserve`, `order_release`, `store_adjust`) |
| POST | `/merchant/orders/:id/status` | `{ to?, note? }`. If `to` is omitted, the order moves to the next step. `to: "rejected"` restores stock |
| GET | `/merchant/stream` | SSE: new paid orders and status changes |
| GET / POST | `/merchant/products` | POST `{ name, desc, category, extraCategories?, price, was?, stock, leadHours, occasions, recipients, ages?, interests?, variants?, personalize?, imageUrl?, badge?, active? }` |
| PATCH | `/merchant/products/:id` | Any subset of the fields above (e.g. `{ price, stock, active }`) |
| DELETE | `/merchant/products/:id` | Archives the product, which stays in order history |
| GET | `/merchant/staff` | Team with roles (owner, manager) |
| POST | `/merchant/staff` | `{ phone, name?, role }` (owner). Creates the account if needed. Fails if the number belongs to another store or to an admin |
| PATCH / DELETE | `/merchant/staff/:userId` | Change role or remove (owner). A store always keeps at least one owner. Removal revokes the person's sessions |
| GET | `/merchant/stats?days=30` | Gross, commission, delivery fees, payout, daily series, top products, by category |
| POST | `/uploads` | `multipart/form-data` with `file` (JPG, PNG or WebP, up to 5 MB) → `{ url }` to use as `imageUrl` |

## Merchant applications

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/merchant-applications` | Signed-in user applies: `{ storeNameAr, storeNameEn, categories, cities, contactName, phone, email?, crNumber? (10 digits), about? }` |
| GET | `/merchant-applications/mine` | |

Once an admin approves, the applicant's next token refresh carries `role: "merchant"`.

## Admin (role `admin`)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/admin/stats?days=30` | GMV, discounts, paid orders, customers, take rate, daily series, by city, by store, by category, counts |
| GET | `/admin/merchants?status=&placeholder=` | |
| PATCH | `/admin/merchants/:id` | `{ status?, commission?, isPlaceholder? }` |
| POST | `/admin/merchants/bulk-status` | `{ status, ids? , placeholdersOnly? }`. For example, hide every temporary demo store at once: `{ "status": "suspended", "placeholdersOnly": true }` |
| GET | `/admin/applications?status=` | |
| POST | `/admin/applications/:id/approve` | `{ commission?, merchantId? }`. Creates the store and gives the applicant the merchant role |
| POST | `/admin/applications/:id/reject` | `{ note }` |
| GET | `/admin/orders?payment=&merchant=&q=&limit=` | |
| POST | `/admin/orders/:id/status` | `{ merchantId, to, note? }` (override) |
| POST | `/admin/orders/:id/cancel` | |
| POST | `/admin/orders/:id/refunds` | `{ amount?, subOrderId?, reason }` (`refunds.manage`). With no amount: the remainder, or that store's part. Never more than what is left |
| GET | `/admin/orders/:id/payments` | Payment attempts (status, provider ref, failure reason) |
| GET / PUT | `/admin/zones` · `/admin/zones/:code` | Delivery zones: districts, fee, extra lead time, active (`zones.manage`) |
| GET | `/admin/users?role=&q=` | |
| PATCH | `/admin/users/:id` | `{ role, merchantId?, adminRole? }` (`users.manage`, super admin) |
| GET | `/admin/audit?entityType=&entityId=&actor=&action=&limit=` | Audit log of privileged actions: actor, role, before/after, IP (`audit.read`) |
| GET | `/admin/promos` | |
| PUT | `/admin/promos/:code` | `{ percent, maxDiscount?, minSubtotal?, usageLimit?, active?, expiresAt? }` |

## Files

- `GET /static/products/<name>.webp` serves the product photography bundled with the web app.
- `GET /uploads/...` serves merchant uploads.

## Marketplace operations (owner console, store operations, customer features)

All endpoints are permission-checked (see `server/src/lib/permissions.ts`), and every privileged change is written to the audit log.

| Area | Endpoints |
| --- | --- |
| Public | `GET /settings/public` (features and AI flags; `ai.simulated: true`) · `GET /cms` (live homepage blocks) · `GET /products/:id/reviews` · `GET /wishlists/shared/:token` |
| Notifications | `GET /me/notifications` (`unread`, items) · `POST /me/notifications/read { ids? }` |
| Reviews | `POST /orders/:id/reviews { productId, rating, body }` (buyer, after delivery, once per product) · `GET /me/reviews` · store: `GET /merchant/reviews`, `POST /merchant/reviews/:id/reply` · owner: `GET/PATCH /admin/reviews` |
| Returns | `POST /orders/:id/returns { merchantId, reason, details? }` (delivered, within `features.returnWindowDays`) · `GET /me/returns` · store: `GET /merchant/returns`, `POST /merchant/returns/:id/resolve { decision, note?, amount? }` (approve → automatic refund) · owner: `GET /admin/returns`, `POST /admin/returns/:id/resolve` |
| Wishlists | `GET/POST /me/wishlists` · `PATCH /me/wishlists/:id { name?, isPublic? }` · `PUT/DELETE /me/wishlists/:id/items/:productId` |
| Support | `POST/GET /support/tickets` · `GET /support/tickets/:id` · `POST /support/tickets/:id/messages` · owner: `GET /admin/tickets`, `GET /admin/tickets/:id` (internal notes included), `POST /admin/tickets/:id/messages { body, internal }`, `PATCH /admin/tickets/:id { status?, priority? }` |
| Store coupons | `GET /merchant/promos` · `PUT /merchant/promos/:code` (applies only to that store's items, funded by the store and deducted at settlement) |
| Store finance | `GET /merchant/finance` (unsettled balance and statements) |
| Customers | `GET /admin/customers?q=` (orders, spend) · `POST /admin/users/:id/block { reason }` (no sign-in or ordering; sessions revoked) · `POST /admin/users/:id/unblock` |
| Moderation | `GET /admin/products?state=live\|inactive\|blocked&q=` · `POST /admin/products/:id/block { reason }` · `POST /admin/products/:id/unblock` · `GET /admin/categories` · `PATCH /admin/categories/:id { name?, blurb?, sort?, active? }` |
| Finance | `GET /admin/finance/summary` · `GET /admin/settlements` · `GET /admin/settlements/preview?merchant=&until=` · `POST /admin/settlements { merchantId, until }` · `POST /admin/settlements/:id/approve` · `POST /admin/settlements/:id/pay { reference }`. Net payout = items + delivery − commission − refunds − store-funded discounts. Each order part is settled at most once |
| CMS | `GET/POST /admin/cms` · `PATCH /admin/cms/:id` (announcement, banner or hero; internal links only; optional schedule) |
| Settings | `GET /admin/settings` · `PUT /admin/settings/general` · `PUT /admin/settings/features` · `PUT /admin/settings/ai` (switch the Gift Finder / Celebration Builder off, cap the budget) |
| Staff | `GET /admin/permissions` (matrix) · `GET /admin/users?role=admin` · `PATCH /admin/users/:id { role, adminRole }` |

## Merchant catalogue & onboarding

| Area | Endpoints |
| --- | --- |
| Application | `POST /merchant-applications` (adds `iban?`, `documents?: [{ kind: cr\|id\|iban\|license\|other, url: <key>, name }]`) · `PATCH /merchant-applications/:id` (while pending / needs_info → back to pending) · `POST /merchant-applications/documents` (multipart `file`: PDF/JPG/PNG/WebP ≤ 5 MB, stored privately → `{ key }`) · `GET /merchant-applications/documents/:key` (applicant or reviewers only) |
| Verification (owner) | `PATCH /admin/applications/:id/verification { cr, iban, contact, documents }` · `POST /admin/applications/:id/request-info { note }` · `POST /admin/applications/:id/approve { commission, verification? }` → `400 verification_incomplete` until all four checks are true |
| Store setup | `GET /merchant/onboarding` (checklist) · `PATCH /merchant/me` adds `logoUrl`, `iban` (owner only; resets verification) |
| Products | `POST/PATCH /merchant/products` add `sku`, `gallery[]`, `seo { title, description, keywords }`, `aiAccepted[]`, `submit`. New store products start as **draft**; created by an admin (`X-Merchant-Id`) → published. PATCH returns `heldForReview: [fields]` when edits to a live product wait for review. Every product carries `listing { status, note, revision { status, fields, diff[] } … }` |
| Workflow (store) | `POST /merchant/products/:id/submit` · `/withdraw` · `/publish` (when approved and auto-publish is off) · `DELETE /merchant/products/:id/revision` · `GET /merchant/products/:id/history` |
| Assistant | `POST /merchant/ai/product-assist { name, desc?, category?, leadHours?, hasVariants? }` → `{ simulated: true, desc, categories[], occasions[], recipients[], seo }` (no prices) |
| Import | `GET /merchant/imports/template?format=xlsx\|csv` · `POST /merchant/imports/preview` (multipart `file`, `mode: skip\|update`, `images: {"file.jpg": url}`) → rows `new\|update\|duplicate\|error` with errors/warnings · `POST /merchant/imports/:id/commit { submit }` (once, within 24 h) · `GET /merchant/imports` |
| Review (owner) | `GET /admin/listings?status=queue\|revisions\|draft\|submitted\|in_review\|changes_requested\|approved\|rejected\|published` · `GET /admin/listings/:id` (product, diff, history) · `POST /admin/listings/:id/claim\|approve\|reject\|request-changes\|publish { note }` (note required to reject / request changes) |
| Rules (owner) | `PUT /admin/settings/catalog { requireReview, autoPublishOnApprove, requireImage, reapprove { price, priceThresholdPct, images, name, description, category, variants, occasions } }` · `PUT /admin/settings/ai { productAssistEnabled }` · `PATCH /admin/merchants/:id { catalogTrusted, verified }` · `POST /admin/categories { id, name, blurb, sort, icon, imageUrl? }` |

Only **published** products appear in the public catalogue; drafts and products under review return 404 from `GET /products/:id`.
