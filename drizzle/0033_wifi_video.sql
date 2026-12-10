-- Mục "Wifi vào được, máy chiếu/TV mở Netflix…" cho phép quay video thay ảnh (allowVideo).
-- Áp cho mẫu mặc định và mẫu riêng của cơ sở, và cho các việc dọn còn mở (kể cả đang dọn dở, không mất ảnh/tick).
-- Hướng dẫn cũ ("…gửi qua kênh của cơ sở") đổi sang hướng dẫn mới; hướng dẫn cơ sở đã tự sửa thì giữ nguyên.
UPDATE "checklist_templates" SET "steps" = (
  SELECT jsonb_agg(
    CASE WHEN x.e->>'item' LIKE 'Wifi vào được%' THEN
      x.e || jsonb_build_object('allowVideo', true)
          || CASE WHEN coalesce(x.e->>'hint', '') LIKE '%gửi qua kênh của cơ sở%'
               THEN jsonb_build_object('hint', 'Bật máy → mở Netflix → chọn phim bấm play. Bấm "Quay video" quay 10–15 giây màn hình đang phát (không quay được thì chụp ảnh).')
               ELSE '{}'::jsonb END
    ELSE x.e END ORDER BY x.o)
  FROM jsonb_array_elements("steps") WITH ORDINALITY AS x(e, o)
), "updated_at" = now()
WHERE "type" = 'CLEANING'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements("steps") e WHERE e->>'item' LIKE 'Wifi vào được%');--> statement-breakpoint
UPDATE "checklist_results" cr SET "results" = (
  SELECT jsonb_agg(
    CASE WHEN x.e->>'item' LIKE 'Wifi vào được%' THEN
      x.e || jsonb_build_object('allowVideo', true)
          || CASE WHEN coalesce(x.e->>'hint', '') LIKE '%gửi qua kênh của cơ sở%'
               THEN jsonb_build_object('hint', 'Bật máy → mở Netflix → chọn phim bấm play. Bấm "Quay video" quay 10–15 giây màn hình đang phát (không quay được thì chụp ảnh).')
               ELSE '{}'::jsonb END
    ELSE x.e END ORDER BY x.o)
  FROM jsonb_array_elements(cr."results") WITH ORDINALITY AS x(e, o)
)
FROM "tasks" t
WHERE t."id" = cr."task_id" AND t."type" = 'CLEANING' AND t."status" NOT IN ('DONE', 'CANCELLED')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(cr."results") e WHERE e->>'item' LIKE 'Wifi vào được%');
