-- Báo cáo công việc: dọn dẹp, giám sát buồng phòng, CSKH, kỹ thuật cập nhật việc hằng ngày; quản lý xem tổng quan theo bộ 21 KPI.
-- Chỉ thêm cột và bảng mới, không đổi dữ liệu cũ.
-- Vị trí công việc, tách khỏi vai trò (quyền truy cập): CLEANER, SUPERVISOR, CSKH, TECH, MANAGER. Trống = chưa đặt.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "position" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shift_reports" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id"),
  "date" date NOT NULL,
  "position" text NOT NULL,
  "property_id" text REFERENCES "properties"("id"),
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "unfinished" text,
  "supplies" text,
  "lost_items" text,
  "handover" text,
  "msg_response_day_min" integer,
  "msg_response_night_min" integer,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shift_reports_user_date" ON "shift_reports" ("user_id", "date");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "room_inspections" (
  "id" text PRIMARY KEY NOT NULL,
  "property_id" text NOT NULL REFERENCES "properties"("id"),
  "room_id" text,
  "task_id" text,
  "kind" text NOT NULL,
  "scores" jsonb NOT NULL,
  "total" integer NOT NULL,
  "fatal" text[] DEFAULT '{}'::text[] NOT NULL,
  "passed" boolean NOT NULL,
  "first_attempt" boolean DEFAULT true NOT NULL,
  "note" text,
  "photo_url" text,
  "inspector_id" text NOT NULL REFERENCES "users"("id"),
  "cleaner_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "room_inspections_prop_at" ON "room_inspections" ("property_id", "created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "guest_incidents" (
  "id" text PRIMARY KEY NOT NULL,
  "property_id" text NOT NULL REFERENCES "properties"("id"),
  "room_id" text,
  "category" text NOT NULL,
  "description" text NOT NULL,
  "guest_reported_at" timestamp with time zone NOT NULL,
  "handler" text DEFAULT 'SELF' NOT NULL,
  "created_by_id" text NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone,
  "resolved_by_id" text,
  "room_changed" boolean DEFAULT false NOT NULL,
  "resolution_note" text,
  "ticket_id" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_incidents_prop_open" ON "guest_incidents" ("property_id", "resolved_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "maintenance_tickets" (
  "id" text PRIMARY KEY NOT NULL,
  "property_id" text NOT NULL REFERENCES "properties"("id"),
  "room_id" text,
  "title" text NOT NULL,
  "category" text DEFAULT 'OTHER' NOT NULL,
  "urgent" boolean DEFAULT false NOT NULL,
  "source" text DEFAULT 'STAFF' NOT NULL,
  "incident_id" text,
  "reported_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_id" text NOT NULL REFERENCES "users"("id"),
  "assignee_id" text REFERENCES "users"("id"),
  "accepted_at" timestamp with time zone,
  "arrived_at" timestamp with time zone,
  "arrived_photo_url" text,
  "completed_at" timestamp with time zone,
  "cause" text,
  "fix_note" text,
  "cost" bigint DEFAULT 0 NOT NULL,
  "invoice_photo_url" text,
  "before_photo_url" text,
  "after_photo_url" text,
  "need_revisit" boolean DEFAULT false NOT NULL,
  "recurred_from_id" text,
  "expense_id" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_tickets_prop_open" ON "maintenance_tickets" ("property_id", "completed_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cancel_tags" (
  "booking_id" text PRIMARY KEY NOT NULL REFERENCES "bookings"("id"),
  "by_whom" text NOT NULL,
  "reason" text,
  "tagged_by_id" text NOT NULL,
  "tagged_at" timestamp with time zone DEFAULT now() NOT NULL
);
