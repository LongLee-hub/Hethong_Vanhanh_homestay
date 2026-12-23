-- Hotline (CSKH) xác nhận đã giảm giá trên OTA cho phòng trống sát giờ: mỗi quy tắc, mỗi cơ sở, mỗi ngày một dòng.
CREATE TABLE IF NOT EXISTS "pricing_slot_done" (
  "rule_id" text NOT NULL REFERENCES "pricing_rules"("id") ON DELETE CASCADE,
  "property_id" text NOT NULL REFERENCES "properties"("id") ON DELETE CASCADE,
  "date" date NOT NULL,
  "done_by" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "done_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("rule_id", "property_id", "date")
);--> statement-breakpoint
ALTER TABLE "pricing_slot_done" ENABLE ROW LEVEL SECURITY;
