-- Quy tắc giá: Quản lý nhập quy tắc, app nhắc trực hotline (CSKH) và lọc phòng trống từ đơn.
-- HOLIDAY / SEASON: dịp lễ và mùa. Trước ngày bắt đầu notify_days_before ngày (mặc định 14) app báo trực hotline tăng giá trên OTA;
--   hotline bấm "Đã tăng giá trên OTA" để ghi lại (ota_done_at). Còn 1 ngày mà chưa ai bấm thì nhắc lại.
-- LAST_MINUTE: giảm giá sát giờ. Mỗi ngày, hours_before giờ trước giờ bắt đầu khung bán (slot_start), app lọc phòng chưa có đơn
--   trong khung đó và báo trực hotline giảm discount_pct %, không thấp hơn floor_price (nghìn đồng).
-- Chỉ thêm bảng mới, không đổi dữ liệu cũ. Bộ quy tắc mặc định rút từ dữ liệu đơn 25/12/2025–13/12/2026.
CREATE TABLE IF NOT EXISTS "pricing_rules" (
  "id" text PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "name" text NOT NULL,
  "property_ids" text[] DEFAULT '{}'::text[] NOT NULL,
  "start_on" date,
  "end_on" date,
  "night_pct" numeric(5, 2),
  "hourly_pct" numeric(5, 2),
  "price_note" text,
  "notify_days_before" integer DEFAULT 14 NOT NULL,
  "slot_label" text,
  "slot_start" text,
  "slot_end" text,
  "hours_before" numeric(4, 2) DEFAULT 2 NOT NULL,
  "discount_pct" numeric(5, 2),
  "floor_price" integer,
  "min_empty_pct" integer DEFAULT 0 NOT NULL,
  "weekdays" integer[] DEFAULT '{0,1,2,3,4,5,6}'::integer[] NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "note" text,
  "notified_at" timestamp with time zone,
  "ota_done_at" timestamp with time zone,
  "ota_done_by" text,
  "created_by" text,
  "updated_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pricing_rules_kind_start" ON "pricing_rules" ("kind", "start_on");--> statement-breakpoint
ALTER TABLE "pricing_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "pricing_rules" ("id", "kind", "name", "start_on", "end_on", "night_pct", "hourly_pct", "price_note", "note") VALUES
  ('seed-2027-0103', 'HOLIDAY', 'Đêm cuối kỳ nghỉ Tết Dương lịch', '2027-01-03', '2027-01-03', NULL, 10, 'Đêm: giá T6', NULL),
  ('seed-2027-tet', 'HOLIDAY', 'Tết Nguyên đán: 28 Tết đến mùng 3', '2027-02-04', '2027-02-08', NULL, NULL, 'Đêm và theo giờ: giá sàn (đêm 249k, 2h 199k)', 'Năm 2026 phòng chỉ kín 6–14% dịp này. Có thể đóng bớt phòng để bảo trì.'),
  ('seed-2027-tet-after', 'HOLIDAY', 'Sau Tết: mùng 6 đến mùng 12', '2027-02-11', '2027-02-17', 15, 10, NULL, 'Tuần sau Tết 2026 kín 89–100%.'),
  ('seed-2027-0214', 'HOLIDAY', 'Valentine (mùng 9 Tết)', '2027-02-14', '2027-02-14', NULL, 20, 'Đêm: giá T7', NULL),
  ('seed-2027-0308', 'HOLIDAY', 'Quốc tế Phụ nữ 8/3', '2027-03-07', '2027-03-08', NULL, 20, 'Đêm: giá T7', NULL),
  ('seed-2027-0314', 'HOLIDAY', 'Valentine Trắng 14/3', '2027-03-14', '2027-03-14', NULL, 20, 'Đêm: giá T4–T5', NULL),
  ('seed-2027-giotu', 'HOLIDAY', 'Giỗ Tổ Hùng Vương', '2027-04-15', '2027-04-16', NULL, 10, 'Đêm 15/4: giá T6, đêm 16/4: giá T7', 'Lịch nghỉ 2027 là phương án dự kiến, đối chiếu khi Bộ Nội vụ công bố.'),
  ('seed-2027-3004', 'HOLIDAY', '30/4 và 1/5: đầu kỳ nghỉ', '2027-04-29', '2027-04-30', NULL, 10, 'Đêm 29/4: giá T6, đêm 30/4: giá T7', 'Lịch nghỉ 2027 là phương án dự kiến.'),
  ('seed-2027-0105', 'HOLIDAY', '30/4 và 1/5: giữa kỳ nghỉ', '2027-05-01', '2027-05-02', NULL, 10, 'Đêm: giá T7 và CN bình thường, không phụ thu', 'Đêm giữa kỳ nghỉ dài thường vắng.'),
  ('seed-2027-0305', 'HOLIDAY', '30/4 và 1/5: đêm cuối kỳ nghỉ', '2027-05-03', '2027-05-03', NULL, 10, 'Đêm: giá T6', NULL),
  ('seed-2027-0209', 'HOLIDAY', 'Quốc khánh 2/9', '2027-09-01', '2027-09-02', NULL, 10, 'Đêm 1/9: giá T6, đêm 2/9: giá T7', 'Lịch nghỉ 2027 là phương án dự kiến.'),
  ('seed-2027-0509', 'HOLIDAY', 'Quốc khánh: đêm cuối kỳ nghỉ', '2027-09-05', '2027-09-05', NULL, 10, 'Đêm: giá T6', NULL),
  ('seed-2027-2010', 'HOLIDAY', 'Phụ nữ Việt Nam 20/10', '2027-10-20', '2027-10-20', NULL, 20, 'Đêm: giá T7', NULL),
  ('seed-2027-2011', 'HOLIDAY', 'Nhà giáo 20/11', '2027-11-20', '2027-11-20', NULL, 20, 'Đêm: giá T7 tăng thêm 10%', NULL),
  ('seed-2027-2411', 'HOLIDAY', 'Ngày Văn hóa Việt Nam 24/11', '2027-11-24', '2027-11-24', NULL, 10, 'Đêm: giá T7', NULL),
  ('seed-2027-2412', 'HOLIDAY', 'Đêm Noel', '2027-12-24', '2027-12-24', NULL, 10, 'Đêm: giá T7', NULL),
  ('seed-2027-cao-3', 'SEASON', 'Cao điểm tháng 3', '2027-03-01', '2027-03-31', 7, NULL, 'T2–T5 +7%, T6–T7 +10%, CN bằng giá T4–T5', 'Tăng từng bước 5%, theo dõi 2 tuần. T6–T7 vẫn kín từ 95% thì tăng tiếp.'),
  ('seed-2027-thap-7', 'SEASON', 'Thấp điểm tháng 7–8', '2027-07-01', '2027-08-31', -7, NULL, 'T2–T5 −7%, CN −5%, T6–T7 giữ giá mùa thường', NULL),
  ('seed-2027-cao-9', 'SEASON', 'Cao điểm tháng 9–11', '2027-09-01', '2027-11-30', 7, NULL, 'T2–T5 +7%, T6–T7 +10%, CN bằng giá T4–T5', 'Năm 2026 tháng 9–11 kín 92–99%. Tăng từng bước 5%.'),
  ('seed-2027-thap-12', 'SEASON', 'Thấp điểm đầu tháng 12', '2027-12-01', '2027-12-20', -7, NULL, 'T2–T5 −7%, CN −5%, T6–T7 giữ giá mùa thường', NULL)
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
INSERT INTO "pricing_rules" ("id", "kind", "name", "slot_label", "slot_start", "slot_end", "hours_before", "discount_pct", "floor_price", "active", "note") VALUES
  ('seed-lm-dem', 'LAST_MINUTE', 'Qua đêm còn trống', 'Qua đêm', '21:00', '09:00', 2, 10, 249, true, 'Giảm cho phòng còn trống, không thấp hơn giá sàn.'),
  ('seed-lm-combo-ngay', 'LAST_MINUTE', 'Combo ngày còn trống', 'Combo ngày', '10:00', '20:00', 2, 10, NULL, false, 'Đang tắt: 56% đơn theo giờ đặt trong vòng 3 tiếng, giảm giá ban ngày ít tạo thêm khách.'),
  ('seed-lm-combo-chieu', 'LAST_MINUTE', 'Combo chiều còn trống', 'Combo chiều', '14:00', '20:00', 2, 10, NULL, false, 'Đang tắt, cùng lý do với combo ngày.')
ON CONFLICT ("id") DO NOTHING;
