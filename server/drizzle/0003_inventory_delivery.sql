ALTER TYPE "public"."sub_order_status" ADD VALUE 'exception';--> statement-breakpoint
CREATE TABLE "delivery_zones" (
	"code" text PRIMARY KEY NOT NULL,
	"city" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"districts" text[] DEFAULT '{}' NOT NULL,
	"fee" integer NOT NULL,
	"min_lead_hours" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" text NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"order_id" text,
	"actor_user_id" uuid,
	"stock_after" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sub_orders" ADD COLUMN "courier_name" text;--> statement-breakpoint
ALTER TABLE "sub_orders" ADD COLUMN "tracking_ref" text;--> statement-breakpoint
ALTER TABLE "sub_orders" ADD COLUMN "tracking_url" text;--> statement-breakpoint
ALTER TABLE "sub_orders" ADD COLUMN "delivery_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sub_orders" ADD COLUMN "exception_reason" text;--> statement-breakpoint
ALTER TABLE "sub_orders" ADD COLUMN "zone_code" text;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_zones_city_idx" ON "delivery_zones" USING btree ("city");--> statement-breakpoint
CREATE INDEX "inventory_product_idx" ON "inventory_movements" USING btree ("product_id","created_at");--> statement-breakpoint
-- Data migration (additive): opening stock balance per product, so the ledger reconciles from day one.
INSERT INTO "inventory_movements" ("product_id", "delta", "reason", "stock_after")
SELECT "id", "stock", 'opening_balance', "stock" FROM "products"
WHERE NOT EXISTS (SELECT 1 FROM "inventory_movements" m WHERE m."product_id" = "products"."id");--> statement-breakpoint
-- Riyadh launch zones (fees are launch defaults — admins change them in /admin/zones).
INSERT INTO "delivery_zones" ("code", "city", "name_ar", "name_en", "districts", "fee", "min_lead_hours", "sort") VALUES
('riyadh-north', 'riyadh', 'شمال الرياض', 'North Riyadh', ARRAY['النرجس','الملقا','الياسمين','الصحافة','الربيع','العارض','القيروان','حطين','النفل','الوادي','الغدير','العقيق','الندى','المرسلات'], 2000, 0, 1),
('riyadh-central', 'riyadh', 'وسط الرياض', 'Central Riyadh', ARRAY['العليا','السليمانية','الملز','الورود','المربع','الوزارات','المعذر','الرحمانية','الفيصلية','المروج'], 2000, 0, 2),
('riyadh-east', 'riyadh', 'شرق الرياض', 'East Riyadh', ARRAY['الروضة','النسيم','الريان','القدس','الحمراء','قرطبة','غرناطة','اشبيلية','الخليج','النهضة','الرمال','المونسية','اليرموك'], 2500, 0, 3),
('riyadh-west', 'riyadh', 'غرب الرياض', 'West Riyadh', ARRAY['السويدي','ظهرة لبن','العريجاء','البديعة','شبرا','عرقة','لبن','نمار','الحزم','طويق'], 2500, 0, 4),
('riyadh-south', 'riyadh', 'جنوب الرياض', 'South Riyadh', ARRAY['الشفا','العزيزية','الدار البيضاء','المنصورة','بدر','الشميسي','عتيقة','الفيحاء','المصانع','الجزيرة'], 2500, 2, 5)
ON CONFLICT ("code") DO NOTHING;
