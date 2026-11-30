CREATE TYPE "public"."admin_role" AS ENUM('super', 'ops', 'finance', 'catalog', 'support');--> statement-breakpoint
CREATE TYPE "public"."merchant_staff_role" AS ENUM('owner', 'manager', 'catalog', 'fulfilment', 'finance');--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_user_id" uuid,
	"actor_role" text,
	"merchant_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchant_staff" (
	"id" serial PRIMARY KEY NOT NULL,
	"merchant_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "merchant_staff_role" NOT NULL,
	"invited_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "admin_role" "admin_role";--> statement-breakpoint
ALTER TABLE "merchant_staff" ADD CONSTRAINT "merchant_staff_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_staff" ADD CONSTRAINT "merchant_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entity_idx" ON "audit_events" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_actor_idx" ON "audit_events" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "audit_created_idx" ON "audit_events" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_staff_user_uq" ON "merchant_staff" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "merchant_staff_merchant_idx" ON "merchant_staff" USING btree ("merchant_id");--> statement-breakpoint
-- Data migration (additive): existing admins become super admins; existing store users become owners.
UPDATE "users" SET "admin_role" = 'super' WHERE "role" = 'admin' AND "admin_role" IS NULL;--> statement-breakpoint
INSERT INTO "merchant_staff" ("merchant_id", "user_id", "role")
SELECT "merchant_id", "id", 'owner' FROM "users" WHERE "role" = 'merchant' AND "merchant_id" IS NOT NULL
ON CONFLICT DO NOTHING;
