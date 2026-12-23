-- Màn giám sát: giám sát xác nhận đã kiểm ảnh vào ca, và thứ hạng hiển thị của listing ghi mỗi tuần.
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "checked_by_id" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "listing_ranks" (
	"room_id" text NOT NULL,
	"week" date NOT NULL,
	"top" boolean NOT NULL,
	"checked_by_id" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_ranks_room_id_week_pk" PRIMARY KEY("room_id","week"),
	CONSTRAINT "listing_ranks_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade
);--> statement-breakpoint
ALTER TABLE "listing_ranks" ENABLE ROW LEVEL SECURITY;
