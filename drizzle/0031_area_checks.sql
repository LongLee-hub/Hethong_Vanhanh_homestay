-- Công việc chung của buồng phòng: checklist khu vực chung, khu giặt sấy, kho amenities theo ngày.
CREATE TABLE IF NOT EXISTS "area_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"property_id" text NOT NULL,
	"date" date NOT NULL,
	"area" text NOT NULL,
	"results" jsonb NOT NULL,
	"photo_urls" text[] DEFAULT '{}'::text[] NOT NULL,
	"started_by_id" text,
	"updated_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"completed_by_id" text
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "area_checks" ADD CONSTRAINT "area_checks_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "area_checks_prop_date_area" ON "area_checks" ("property_id","date","area");
