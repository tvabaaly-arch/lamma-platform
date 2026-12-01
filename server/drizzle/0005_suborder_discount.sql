ALTER TABLE "sub_orders" ADD COLUMN "discount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sub_orders" ADD COLUMN "discount_funded_by" text;--> statement-breakpoint
-- Data migration (additive): allocate existing order-level (platform) discounts to parts proportionally.
UPDATE "sub_orders" s SET "discount" = ROUND(o."discount"::numeric * s."subtotal" / NULLIF(o."subtotal", 0)), "discount_funded_by" = 'platform'
FROM "orders" o WHERE o."id" = s."order_id" AND o."discount" > 0 AND s."discount" = 0;
