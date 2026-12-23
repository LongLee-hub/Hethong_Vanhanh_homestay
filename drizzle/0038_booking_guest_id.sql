-- Trang "Khách quay lại": mã khách Dayladau (guest_id trong đơn gốc) thành cột riêng để đọc nhanh.
-- Đọc thẳng từ raw_payload mất ~10 giây với 16.000 đơn. Cột tự tính từ raw_payload nên phần đồng bộ không phải đổi gì.
-- Đơn Airbnb, đơn nhập tay và đơn tạo trên lịch Host không có mã khách: null.
-- Lúc chạy, bảng bookings bị khóa trong thời gian ghi lại bảng (khoảng vài chục giây).
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "guest_id" text GENERATED ALWAYS AS (nullif(raw_payload->>'guest_id', '')) STORED;
