-- Dấu sha1 của raw_payload: đồng bộ đơn so dấu này thay vì đọc lại ~8 MB raw_payload và so JSON cả hai phía mỗi lượt
-- (phần tốn CPU Vercel nhất). Để trống với đơn cũ: lượt đồng bộ đầu tiên tự điền (lib/dayladau/sync.ts).
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "raw_hash" text;
