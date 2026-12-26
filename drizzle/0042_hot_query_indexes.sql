-- Chỉ mục cho các câu đọc hay chạy nhất (pg_stat_statements 26/12/2026): mỗi câu trung bình 90–400 ms trên bảng chỉ vài nghìn
-- tới 21 nghìn dòng vì phải quét gần hết bảng. Bảng nhỏ nên tạo chỉ mục mất vài giây, không khóa lâu.
-- Khách đến trong khoảng giờ (bảng dọn phòng, cảnh báo dọn ngay, lịch ra vào): chỉ mục cũ bắt đầu bằng room_id nên không dùng được.
CREATE INDEX IF NOT EXISTS "bookings_prop_checkin_at" ON "bookings" ("property_id", "check_in_at");--> statement-breakpoint
-- Bảng dọn phòng đọc việc CLEANING theo cơ sở và hạn dọn, không lọc trạng thái (chỉ mục cũ có status ở giữa).
CREATE INDEX IF NOT EXISTS "tasks_prop_type_due" ON "tasks" ("property_id", "type", "due_at");--> statement-breakpoint
-- Đóng cảnh báo đang mở theo loại: chỉ quét cảnh báo chưa đóng.
CREATE INDEX IF NOT EXISTS "alerts_open_type" ON "alerts" ("type") WHERE "resolved_at" IS NULL;--> statement-breakpoint
-- Kiểm tra quyền xem ảnh (lib/services/photos.ts): mỗi ảnh mở ra tra lần lượt chi phí, đơn, chấm công, việc, công việc chung.
CREATE INDEX IF NOT EXISTS "expenses_receipt_urls" ON "expenses" USING gin ("receipt_urls");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bookings_transfer_proof" ON "bookings" ("transfer_proof_url") WHERE "transfer_proof_url" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "attendance_photo" ON "attendance" ("photo_url") WHERE "photo_url" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "attendance_checkout_photo" ON "attendance" ("check_out_photo_url") WHERE "check_out_photo_url" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_photo_urls" ON "tasks" USING gin ("photo_urls");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "area_checks_photo_urls" ON "area_checks" USING gin ("photo_urls");
