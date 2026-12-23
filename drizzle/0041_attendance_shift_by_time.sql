-- Xếp lại ca sáng/tối cũ theo giờ vào ca thật (giờ Việt Nam): trước 12:00 là sáng, từ 12:00 là tối. Giữ nguyên tăng ca.
-- Bỏ qua dòng mà hôm đó người đó đã có sẵn ca đúng (mỗi người mỗi ngày mỗi ca một lần).
UPDATE "attendance" a
SET "shift" = (CASE WHEN a."shift" = 'MORNING' THEN 'EVENING' ELSE 'MORNING' END)::"attendance_shift"
WHERE a."shift" <> 'OVERTIME'
  AND (a."shift" = 'MORNING') <> (extract(hour from a."check_in_at" at time zone 'Asia/Ho_Chi_Minh') < 12)
  AND NOT EXISTS (
    SELECT 1 FROM "attendance" b
    WHERE b."user_id" = a."user_id" AND b."date" = a."date" AND b."id" <> a."id" AND b."shift" <> 'OVERTIME'
  );
