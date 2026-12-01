import { sql } from 'drizzle-orm'
import {
  pgTable, pgEnum, pgSequence, text, integer, real, boolean, jsonb, timestamp, uuid, serial, primaryKey, index, uniqueIndex,
} from 'drizzle-orm/pg-core'
import type { Art, L, VariantGroup } from '../../../src/data/catalog'

export const userRole = pgEnum('user_role', ['customer', 'merchant', 'admin'])
export const merchantStatus = pgEnum('merchant_status', ['active', 'pending', 'suspended'])
export const subOrderStatus = pgEnum('sub_order_status', ['placed', 'accepted', 'preparing', 'ready', 'out', 'delivered', 'rejected', 'cancelled', 'exception'])
export const paymentStatus = pgEnum('payment_status', ['pending', 'paid', 'failed', 'refunded', 'expired', 'partially_refunded'])
export const paymentAttemptStatus = pgEnum('payment_attempt_status', ['requires_action', 'paid', 'failed', 'cancelled'])
export const refundStatus = pgEnum('refund_status', ['pending', 'succeeded', 'failed'])
export const applicationStatus = pgEnum('application_status', ['pending', 'approved', 'rejected', 'needs_info'])
/** Product publishing workflow. Only `published` products are listed in the storefront. */
export const listingStatus = pgEnum('listing_status', ['draft', 'submitted', 'in_review', 'changes_requested', 'approved', 'rejected', 'published'])
/** Platform admin roles (granular permissions live in src/lib/permissions.ts). */
export const adminRole = pgEnum('admin_role', ['super', 'ops', 'finance', 'catalog', 'support'])
export const staffRole = pgEnum('merchant_staff_role', ['owner', 'manager', 'catalog', 'fulfilment', 'finance'])

/** Human-friendly order numbers: LM-248001, LM-248002 … */
export const orderNumberSeq = pgSequence('order_number_seq', { startWith: 248001 })

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const created = () => ts('created_at').notNull().defaultNow()

export const merchants = pgTable('merchants', {
  id: text('id').primaryKey(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  taglineAr: text('tagline_ar').notNull().default(''),
  taglineEn: text('tagline_en').notNull().default(''),
  aboutAr: text('about_ar').notNull().default(''),
  aboutEn: text('about_en').notNull().default(''),
  categories: text('categories').array().notNull().default(sql`'{}'`),
  cities: text('cities').array().notNull().default(sql`'{}'`),
  rating: real('rating').notNull().default(0),
  reviews: integer('reviews').notNull().default(0),
  since: integer('since').notNull(),
  hue: integer('hue').notNull().default(0),
  initials: text('initials').notNull(),
  prepTimeAr: text('prep_time_ar').notNull().default(''),
  prepTimeEn: text('prep_time_en').notNull().default(''),
  commission: real('commission').notNull().default(0.15),
  status: merchantStatus('status').notNull().default('pending'),
  /** Temporary demo merchant — replace once real merchants are approved. */
  isPlaceholder: boolean('is_placeholder').notNull().default(false),
  contactPhone: text('contact_phone'),
  contactEmail: text('contact_email'),
  crNumber: text('cr_number'),
  /** Payout account (IBAN), verified during onboarding. */
  iban: text('iban'),
  logoUrl: text('logo_url'),
  /** Set when the platform verified the store's documents (CR, IBAN, contact). */
  verifiedAt: ts('verified_at'),
  /** Trusted stores publish without product review (reapproval rules still apply unless trusted). */
  catalogTrusted: boolean('catalog_trusted').notNull().default(false),
  createdAt: created(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
})

export type ApplicationDoc = { kind: 'cr' | 'id' | 'iban' | 'license' | 'other'; url: string; name: string }
export type Verification = { cr: boolean; iban: boolean; contact: boolean; documents: boolean }
export type ProductSeo = { title: L; description: L; keywords: string[] }
/** Changes to a published product waiting for platform review (API input shape, prices in SAR). */
export type PendingRevision = { changes: Record<string, unknown>; fields: string[]; status: 'submitted' | 'in_review' | 'changes_requested' | 'rejected'; note: string | null; submittedAt: string; byUserId: string }

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: text('phone').notNull().unique(),
  name: text('name'),
  email: text('email'),
  role: userRole('role').notNull().default('customer'),
  /** Only for role = admin. */
  adminRole: adminRole('admin_role'),
  merchantId: text('merchant_id').references(() => merchants.id, { onDelete: 'set null' }),
  lang: text('lang').notNull().default('ar'),
  isDemo: boolean('is_demo').notNull().default(false),
  /** Suspended accounts cannot sign in or place orders. */
  blockedAt: ts('blocked_at'),
  blockReason: text('block_reason'),
  createdAt: created(),
  lastLoginAt: ts('last_login_at'),
})

export const otpCodes = pgTable('otp_codes', {
  id: serial('id').primaryKey(),
  phone: text('phone').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: ts('expires_at').notNull(),
  consumedAt: ts('consumed_at'),
  createdAt: created(),
}, (t) => [index('otp_phone_idx').on(t.phone, t.createdAt)])

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  userAgent: text('user_agent'),
  createdAt: created(),
})

export const categories = pgTable('categories', {
  id: text('id').primaryKey(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  blurbAr: text('blurb_ar').notNull().default(''),
  blurbEn: text('blurb_en').notNull().default(''),
  art: jsonb('art').$type<Art>().notNull(),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
})

export const products = pgTable('products', {
  id: text('id').primaryKey(),
  merchantId: text('merchant_id').notNull().references(() => merchants.id, { onDelete: 'cascade' }),
  category: text('category').notNull().references(() => categories.id),
  extraCategories: text('extra_categories').array().notNull().default(sql`'{}'`),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  descAr: text('desc_ar').notNull().default(''),
  descEn: text('desc_en').notNull().default(''),
  /** Prices are stored in halalas (1 SAR = 100 halalas) to avoid floating-point money. */
  priceHalalas: integer('price_halalas').notNull(),
  wasHalalas: integer('was_halalas'),
  rating: real('rating').notNull().default(0),
  reviews: integer('reviews').notNull().default(0),
  stock: integer('stock').notNull().default(0),
  leadHours: integer('lead_hours').notNull().default(24),
  occasions: text('occasions').array().notNull().default(sql`'{}'`),
  recipients: text('recipients').array().notNull().default(sql`'{}'`),
  ages: text('ages').array(),
  interests: text('interests').array(),
  variants: jsonb('variants').$type<VariantGroup[]>().notNull().default([]),
  personalize: jsonb('personalize').$type<L>(),
  art: jsonb('art').$type<Art>().notNull(),
  badge: text('badge'),
  active: boolean('active').notNull().default(true),
  /** Legacy illustrated item kept for old orders but not shown in the storefront. */
  hidden: boolean('hidden').notNull().default(false),
  /** Platform moderation: a blocked product is never listed, whatever the store sets. */
  blockedAt: ts('blocked_at'),
  blockReason: text('block_reason'),
  /** Publishing workflow (draft → submitted → in_review → approved/rejected/changes_requested → published). */
  listingStatus: listingStatus('listing_status').notNull().default('draft'),
  reviewNote: text('review_note'),
  sku: text('sku'),
  /** Extra photos (absolute URLs) shown after the main image. */
  gallery: text('gallery').array().notNull().default(sql`'{}'`),
  seo: jsonb('seo').$type<ProductSeo>(),
  pendingRevision: jsonb('pending_revision').$type<PendingRevision>(),
  /** Fields whose content the merchant accepted from the (rule-based) assistant. */
  aiAssisted: text('ai_assisted').array().notNull().default(sql`'{}'`),
  submittedAt: ts('submitted_at'),
  reviewedAt: ts('reviewed_at'),
  publishedAt: ts('published_at'),
  createdAt: created(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('products_merchant_idx').on(t.merchantId), index('products_category_idx').on(t.category), index('products_listing_idx').on(t.listingStatus),
  uniqueIndex('products_merchant_sku_uq').on(t.merchantId, t.sku).where(sql`sku is not null`)])

/** Every publishing-workflow step for a product (who, what, why). */
export const listingEvents = pgTable('listing_events', {
  id: serial('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  merchantId: text('merchant_id').notNull(),
  action: text('action').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status'),
  note: text('note'),
  changes: jsonb('changes'),
  actorUserId: uuid('actor_user_id'),
  actorKind: text('actor_kind').notNull(),
  createdAt: created(),
}, (t) => [index('listing_events_product_idx').on(t.productId, t.createdAt)])

export type ImportRow = { row: number; status: 'new' | 'update' | 'duplicate' | 'error'; sku: string | null; name: string; errors: string[]; warnings: string[]; input: Record<string, unknown> | null; existingId: string | null }
/** Bulk catalogue imports (Excel/CSV): preview stored server-side, committed once. */
export const productImports = pgTable('product_imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantId: text('merchant_id').notNull().references(() => merchants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  fileName: text('file_name').notNull(),
  mode: text('mode').notNull().default('skip'),
  status: text('status').notNull().default('previewed'),
  rows: jsonb('rows').$type<ImportRow[]>().notNull(),
  createdCount: integer('created_count').notNull().default(0),
  updatedCount: integer('updated_count').notNull().default(0),
  skippedCount: integer('skipped_count').notNull().default(0),
  createdAt: created(),
  committedAt: ts('committed_at'),
}, (t) => [index('product_imports_merchant_idx').on(t.merchantId, t.createdAt)])

export type Party = { name: string; phone: string; city: string; district: string; address: string }
export type CardData = { design: number; message: string; from: string; hidePrice: boolean }

export const orders = pgTable('orders', {
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  /** Secret used in shareable tracking / surprise links. */
  publicToken: text('public_token').notNull().unique(),
  recipient: jsonb('recipient').$type<Party>().notNull(),
  senderName: text('sender_name').notNull(),
  city: text('city').notNull(),
  deliveryDate: text('delivery_date').notNull(),
  deliverySlot: text('delivery_slot').notNull(),
  card: jsonb('card').$type<CardData>().notNull(),
  surprise: boolean('surprise').notNull().default(true),
  revealedAt: ts('revealed_at'),
  occasion: text('occasion'),
  promoCode: text('promo_code'),
  paymentMethod: text('payment_method').notNull(),
  paymentProvider: text('payment_provider').notNull(),
  paymentStatus: paymentStatus('payment_status').notNull().default('pending'),
  paymentRef: text('payment_ref'),
  subtotal: integer('subtotal').notNull(),
  deliveryFee: integer('delivery_fee').notNull(),
  discount: integer('discount').notNull().default(0),
  total: integer('total').notNull(),
  /** Sum of succeeded refunds (halalas). */
  refundedAmount: integer('refunded_amount').notNull().default(0),
  /** Client-supplied Idempotency-Key: retrying a checkout never creates a second order. */
  idempotencyKey: text('idempotency_key'),
  createdAt: created(),
  paidAt: ts('paid_at'),
  cancelledAt: ts('cancelled_at'),
}, (t) => [index('orders_user_idx').on(t.userId, t.createdAt), index('orders_created_idx').on(t.createdAt), uniqueIndex('orders_user_idem_uq').on(t.userId, t.idempotencyKey)])

export const orderItems = pgTable('order_items', {
  id: serial('id').primaryKey(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  merchantId: text('merchant_id').notNull().references(() => merchants.id),
  productId: text('product_id').notNull().references(() => products.id),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  category: text('category').notNull(),
  variant: jsonb('variant').$type<Record<string, string>>().notNull().default({}),
  qty: integer('qty').notNull(),
  unitPrice: integer('unit_price').notNull(),
  note: text('note'),
  bundle: text('bundle'),
}, (t) => [index('order_items_order_idx').on(t.orderId)])

export const subOrders = pgTable('sub_orders', {
  id: serial('id').primaryKey(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  merchantId: text('merchant_id').notNull().references(() => merchants.id),
  status: subOrderStatus('status').notNull().default('placed'),
  subtotal: integer('subtotal').notNull(),
  deliveryFee: integer('delivery_fee').notNull(),
  commissionRate: real('commission_rate').notNull(),
  commission: integer('commission').notNull(),
  /** Delivery details (filled by the store when handing over to a courier). */
  courierName: text('courier_name'),
  trackingRef: text('tracking_ref'),
  trackingUrl: text('tracking_url'),
  deliveryAttempts: integer('delivery_attempts').notNull().default(0),
  exceptionReason: text('exception_reason'),
  zoneCode: text('zone_code'),
  /** This part's share of the order discount (halalas) and who funds it (store coupon vs platform coupon). */
  discount: integer('discount').notNull().default(0),
  discountFundedBy: text('discount_funded_by'),
  /** Set once the part is included in a merchant settlement (prevents double payout). */
  settlementId: uuid('settlement_id'),
  deliveredAt: ts('delivered_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('sub_orders_order_merchant_uq').on(t.orderId, t.merchantId), index('sub_orders_merchant_idx').on(t.merchantId, t.status)])

export const orderEvents = pgTable('order_events', {
  id: serial('id').primaryKey(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  merchantId: text('merchant_id'),
  status: text('status').notNull(),
  note: text('note'),
  actorUserId: uuid('actor_user_id'),
  at: ts('at').notNull().defaultNow(),
}, (t) => [index('order_events_order_idx').on(t.orderId, t.at)])

export const favorites = pgTable('favorites', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.userId, t.productId] })])

export type CartItem = { productId: string; variant: Record<string, string>; qty: number; note?: string; bundle?: string }

export const carts = pgTable('carts', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  items: jsonb('items').$type<CartItem[]>().notNull().default([]),
  updatedAt: ts('updated_at').notNull().defaultNow(),
})

export const addresses = pgTable('addresses', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  city: text('city').notNull(),
  district: text('district').notNull(),
  address: text('address').notNull().default(''),
  createdAt: created(),
})

export const savedOccasions = pgTable('saved_occasions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  occasion: text('occasion').notNull(),
  recipient: text('recipient'),
  /** YYYY-MM-DD; for yearly occasions the year is ignored when computing reminders. */
  date: text('date').notNull(),
  yearly: boolean('yearly').notNull().default(true),
  remindDays: integer('remind_days').notNull().default(3),
  note: text('note'),
  createdAt: created(),
})

export const promoCodes = pgTable('promo_codes', {
  code: text('code').primaryKey(),
  /** Store-funded coupon: applies only to that store's items. Null = platform coupon. */
  merchantId: text('merchant_id').references(() => merchants.id, { onDelete: 'cascade' }),
  title: text('title'),
  percent: integer('percent').notNull(),
  maxDiscount: integer('max_discount'),
  minSubtotal: integer('min_subtotal').notNull().default(0),
  usageLimit: integer('usage_limit'),
  usedCount: integer('used_count').notNull().default(0),
  active: boolean('active').notNull().default(true),
  expiresAt: ts('expires_at'),
  createdAt: created(),
})

export const merchantApplications = pgTable('merchant_applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  storeNameAr: text('store_name_ar').notNull(),
  storeNameEn: text('store_name_en').notNull(),
  categories: text('categories').array().notNull(),
  cities: text('cities').array().notNull(),
  contactName: text('contact_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  crNumber: text('cr_number'),
  about: text('about').notNull().default(''),
  iban: text('iban'),
  documents: jsonb('documents').$type<ApplicationDoc[]>().notNull().default([]),
  verification: jsonb('verification').$type<Verification>().notNull().default({ cr: false, iban: false, contact: false, documents: false }),
  status: applicationStatus('status').notNull().default('pending'),
  reviewNote: text('review_note'),
  merchantId: text('merchant_id').references(() => merchants.id),
  createdAt: created(),
  reviewedAt: ts('reviewed_at'),
})

/** People who work for a store, with their role. A user belongs to at most one store. */
export const merchantStaff = pgTable('merchant_staff', {
  id: serial('id').primaryKey(),
  merchantId: text('merchant_id').notNull().references(() => merchants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: staffRole('role').notNull(),
  invitedBy: uuid('invited_by'),
  createdAt: created(),
}, (t) => [uniqueIndex('merchant_staff_user_uq').on(t.userId), index('merchant_staff_merchant_idx').on(t.merchantId)])

/** Append-only record of privileged actions (who did what to which record, before/after). */
export const auditEvents = pgTable('audit_events', {
  id: serial('id').primaryKey(),
  actorUserId: uuid('actor_user_id'),
  actorRole: text('actor_role'),
  merchantId: text('merchant_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: created(),
}, (t) => [index('audit_entity_idx').on(t.entityType, t.entityId), index('audit_actor_idx').on(t.actorUserId), index('audit_created_idx').on(t.createdAt)])

/** One row per payment attempt (a customer may retry after a failure). */
export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  method: text('method').notNull(),
  status: paymentAttemptStatus('status').notNull().default('requires_action'),
  amount: integer('amount').notNull(),
  currency: text('currency').notNull().default('SAR'),
  providerRef: text('provider_ref'),
  /** Secret for the hosted (sandbox) checkout page. */
  checkoutToken: text('checkout_token').notNull(),
  returnUrl: text('return_url'),
  failureReason: text('failure_reason'),
  createdAt: created(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  paidAt: ts('paid_at'),
}, (t) => [index('payments_order_idx').on(t.orderId)])

/** Raw provider webhooks, de-duplicated by (provider, event id) so replays are harmless. */
export const paymentEvents = pgTable('payment_events', {
  id: serial('id').primaryKey(),
  provider: text('provider').notNull(),
  eventId: text('event_id').notNull(),
  type: text('type').notNull(),
  paymentId: uuid('payment_id'),
  payload: jsonb('payload').notNull(),
  result: text('result'),
  receivedAt: ts('received_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('payment_events_provider_event_uq').on(t.provider, t.eventId)])

export const refunds = pgTable('refunds', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  paymentId: uuid('payment_id').references(() => payments.id),
  subOrderId: integer('sub_order_id'),
  amount: integer('amount').notNull(),
  reason: text('reason').notNull(),
  status: refundStatus('status').notNull().default('pending'),
  providerRef: text('provider_ref'),
  requestedBy: uuid('requested_by'),
  createdAt: created(),
  processedAt: ts('processed_at'),
}, (t) => [index('refunds_order_idx').on(t.orderId)])

/** Every stock change, with the reason — so stock can always be reconciled. */
export const inventoryMovements = pgTable('inventory_movements', {
  id: serial('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  delta: integer('delta').notNull(),
  reason: text('reason').notNull(), // opening_balance | order_reserve | order_release | store_adjust
  orderId: text('order_id'),
  actorUserId: uuid('actor_user_id'),
  stockAfter: integer('stock_after'),
  createdAt: created(),
}, (t) => [index('inventory_product_idx').on(t.productId, t.createdAt)])

/** Delivery zones per city: districts, fee and minimum lead time (Riyadh at launch). */
export const deliveryZones = pgTable('delivery_zones', {
  code: text('code').primaryKey(),
  city: text('city').notNull(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  districts: text('districts').array().notNull().default(sql`'{}'`),
  fee: integer('fee').notNull(),
  minLeadHours: integer('min_lead_hours').notNull().default(0),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
}, (t) => [index('delivery_zones_city_idx').on(t.city)])

export const reviewStatus = pgEnum('review_status', ['published', 'hidden'])
export const returnStatus = pgEnum('return_status', ['requested', 'approved', 'rejected', 'refunded'])
export const ticketStatus = pgEnum('ticket_status', ['open', 'pending', 'resolved', 'closed'])
export const settlementStatus = pgEnum('settlement_status', ['draft', 'approved', 'paid'])

/** Verified-purchase reviews (one per product per order). */
export const reviews = pgTable('reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  merchantId: text('merchant_id').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  rating: integer('rating').notNull(),
  body: text('body').notNull().default(''),
  status: reviewStatus('status').notNull().default('published'),
  merchantReply: text('merchant_reply'),
  createdAt: created(),
}, (t) => [uniqueIndex('reviews_order_product_uq').on(t.orderId, t.productId), index('reviews_product_idx').on(t.productId)])

export const returnRequests = pgTable('return_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  subOrderId: integer('sub_order_id').notNull(),
  merchantId: text('merchant_id').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  reason: text('reason').notNull(),
  details: text('details').notNull().default(''),
  status: returnStatus('status').notNull().default('requested'),
  amount: integer('amount'),
  resolutionNote: text('resolution_note'),
  refundId: uuid('refund_id'),
  resolvedBy: uuid('resolved_by'),
  createdAt: created(),
  resolvedAt: ts('resolved_at'),
}, (t) => [index('returns_merchant_idx').on(t.merchantId, t.status), uniqueIndex('returns_sub_order_uq').on(t.subOrderId)])

export const supportTickets = pgTable('support_tickets', {
  id: uuid('id').primaryKey().defaultRandom(),
  number: serial('number'),
  userId: uuid('user_id').notNull().references(() => users.id),
  merchantId: text('merchant_id'),
  orderId: text('order_id'),
  subject: text('subject').notNull(),
  status: ticketStatus('status').notNull().default('open'),
  priority: text('priority').notNull().default('normal'),
  assignedTo: uuid('assigned_to'),
  createdAt: created(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('tickets_user_idx').on(t.userId), index('tickets_status_idx').on(t.status)])

export const ticketMessages = pgTable('ticket_messages', {
  id: serial('id').primaryKey(),
  ticketId: uuid('ticket_id').notNull().references(() => supportTickets.id, { onDelete: 'cascade' }),
  authorUserId: uuid('author_user_id').notNull(),
  authorRole: text('author_role').notNull(),
  body: text('body').notNull(),
  /** Internal notes are visible to platform staff only. */
  internal: boolean('internal').notNull().default(false),
  createdAt: created(),
}, (t) => [index('ticket_messages_ticket_idx').on(t.ticketId)])

/** In-app notifications (bell). Email/SMS/WhatsApp providers plug into the same events later. */
export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  title: jsonb('title').$type<L>().notNull(),
  body: jsonb('body').$type<L>(),
  link: text('link'),
  readAt: ts('read_at'),
  createdAt: created(),
}, (t) => [index('notifications_user_idx').on(t.userId, t.createdAt)])

/** Homepage CMS: hero copy, campaign banners and the announcement bar — editable without code. */
export const cmsBlocks = pgTable('cms_blocks', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(), // announcement | banner | hero
  title: jsonb('title').$type<L>().notNull(),
  subtitle: jsonb('subtitle').$type<L>(),
  imageUrl: text('image_url'),
  link: text('link'),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
  startsAt: ts('starts_at'),
  endsAt: ts('ends_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
})

/** Platform settings (general, features, AI) as JSON per key. */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
})

/** Merchant payout statements built from delivered, paid order parts. */
export const settlements = pgTable('settlements', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantId: text('merchant_id').notNull().references(() => merchants.id),
  periodStart: text('period_start').notNull(),
  periodEnd: text('period_end').notNull(),
  orderCount: integer('order_count').notNull(),
  gross: integer('gross').notNull(),
  deliveryFees: integer('delivery_fees').notNull(),
  commission: integer('commission').notNull(),
  refunds: integer('refunds').notNull(),
  net: integer('net').notNull(),
  status: settlementStatus('status').notNull().default('draft'),
  reference: text('reference'),
  createdBy: uuid('created_by'),
  createdAt: created(),
  paidAt: ts('paid_at'),
}, (t) => [index('settlements_merchant_idx').on(t.merchantId, t.createdAt)])

export const wishlists = pgTable('wishlists', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  occasion: text('occasion'),
  shareToken: text('share_token').notNull().unique(),
  isPublic: boolean('is_public').notNull().default(false),
  createdAt: created(),
}, (t) => [index('wishlists_user_idx').on(t.userId)])

export const wishlistItems = pgTable('wishlist_items', {
  wishlistId: uuid('wishlist_id').notNull().references(() => wishlists.id, { onDelete: 'cascade' }),
  productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  note: text('note'),
  addedAt: created(),
}, (t) => [primaryKey({ columns: [t.wishlistId, t.productId] })])
