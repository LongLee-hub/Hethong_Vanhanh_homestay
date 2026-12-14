-- Báo cáo nhanh dọn phòng: nhân viên chụp một ảnh toàn cảnh để hoàn thành phòng thay cho checklist đầy đủ.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "quick_photo_url" text;
