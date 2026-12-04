-- Giờ bắt đầu làm việc (tick hoặc chụp mục checklist đầu tiên): đo thời gian dọn một phòng ở Bảng KPI.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "started_at" timestamp with time zone;
