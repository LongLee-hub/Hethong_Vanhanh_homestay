-- Nhà tắm: 3 mục "Giấy vệ sinh", "Dầu gội & sữa tắm", "Bàn chải" chuyển sang bắt buộc chụp ảnh (needPhoto), kèm hướng dẫn chụp.
-- Mục "Khăn tắm" trước đây dùng một ảnh chung cho cả đồ nhà tắm → đổi hướng dẫn thành chỉ chụp khăn (hướng dẫn cơ sở đã tự sửa thì giữ nguyên).
-- Áp cho mẫu mặc định, mẫu riêng của cơ sở, và các việc dọn còn mở (giữ nguyên tick/ảnh đã có).
UPDATE "checklist_templates" SET "steps" = (
  SELECT jsonb_agg(CASE
    WHEN x.e->>'item' LIKE 'Giấy vệ sinh%' THEN x.e || jsonb_build_object('needPhoto', true)
      || CASE WHEN coalesce(x.e->>'hint', '') = '' THEN jsonb_build_object('hint', 'Chụp cuộn giấy đang treo cùng cuộn dự phòng (nếu có) trong một khung, thấy rõ độ dày cuộn.') ELSE '{}'::jsonb END
    WHEN x.e->>'item' LIKE 'Dầu gội & sữa tắm%' THEN x.e || jsonb_build_object('needPhoto', true)
      || CASE WHEN coalesce(x.e->>'hint', '') = '' THEN jsonb_build_object('hint', 'Chụp ngang 2 bình dầu gội và sữa tắm cạnh nhau, thấy rõ mức còn trong bình.') ELSE '{}'::jsonb END
    WHEN x.e->>'item' LIKE 'Bàn chải%' THEN x.e || jsonb_build_object('needPhoto', true)
      || CASE WHEN coalesce(x.e->>'hint', '') = '' THEN jsonb_build_object('hint', 'Chụp 2 bàn chải còn nguyên túi và kem đánh răng đặt cạnh nhau, đếm được rõ số lượng.') ELSE '{}'::jsonb END
    WHEN x.e->>'item' LIKE 'Khăn tắm%' AND coalesce(x.e->>'hint', '') LIKE '%Một ảnh chung đồ dùng nhà tắm%' THEN x.e || jsonb_build_object('hint', 'Chụp 2 khăn tắm gấp gọn, thấy rõ số lượng và khăn khô, sạch.')
    ELSE x.e END ORDER BY x.o)
  FROM jsonb_array_elements("steps") WITH ORDINALITY AS x(e, o)
), "updated_at" = now()
WHERE "type" = 'CLEANING'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements("steps") e WHERE (e->>'item' LIKE 'Giấy vệ sinh%' OR e->>'item' LIKE 'Dầu gội & sữa tắm%' OR e->>'item' LIKE 'Bàn chải%'));--> statement-breakpoint
UPDATE "checklist_results" cr SET "results" = (
  SELECT jsonb_agg(CASE
    WHEN x.e->>'item' LIKE 'Giấy vệ sinh%' THEN x.e || jsonb_build_object('needPhoto', true)
      || CASE WHEN coalesce(x.e->>'hint', '') = '' THEN jsonb_build_object('hint', 'Chụp cuộn giấy đang treo cùng cuộn dự phòng (nếu có) trong một khung, thấy rõ độ dày cuộn.') ELSE '{}'::jsonb END
    WHEN x.e->>'item' LIKE 'Dầu gội & sữa tắm%' THEN x.e || jsonb_build_object('needPhoto', true)
      || CASE WHEN coalesce(x.e->>'hint', '') = '' THEN jsonb_build_object('hint', 'Chụp ngang 2 bình dầu gội và sữa tắm cạnh nhau, thấy rõ mức còn trong bình.') ELSE '{}'::jsonb END
    WHEN x.e->>'item' LIKE 'Bàn chải%' THEN x.e || jsonb_build_object('needPhoto', true)
      || CASE WHEN coalesce(x.e->>'hint', '') = '' THEN jsonb_build_object('hint', 'Chụp 2 bàn chải còn nguyên túi và kem đánh răng đặt cạnh nhau, đếm được rõ số lượng.') ELSE '{}'::jsonb END
    WHEN x.e->>'item' LIKE 'Khăn tắm%' AND coalesce(x.e->>'hint', '') LIKE '%Một ảnh chung đồ dùng nhà tắm%' THEN x.e || jsonb_build_object('hint', 'Chụp 2 khăn tắm gấp gọn, thấy rõ số lượng và khăn khô, sạch.')
    ELSE x.e END ORDER BY x.o)
  FROM jsonb_array_elements(cr."results") WITH ORDINALITY AS x(e, o)
)
FROM "tasks" t
WHERE t."id" = cr."task_id" AND t."type" = 'CLEANING' AND t."status" NOT IN ('DONE', 'CANCELLED')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(cr."results") e WHERE (e->>'item' LIKE 'Giấy vệ sinh%' OR e->>'item' LIKE 'Dầu gội & sữa tắm%' OR e->>'item' LIKE 'Bàn chải%'));
