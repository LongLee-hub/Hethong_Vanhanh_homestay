-- Bật bảo mật theo dòng (Row Level Security) cho mọi bảng trong schema public.
-- Supabase tự mở schema public qua Data API (PostgREST): ai có địa chỉ dự án và khóa anon/publishable là đọc, sửa, xóa được
-- bảng chưa bật RLS (cảnh báo rls_disabled_in_public hằng tuần của Supabase). App không dùng Data API: máy chủ kết nối thẳng
-- Postgres qua DATABASE_URL bằng chính role tạo bảng (chủ bảng bỏ qua RLS khi không FORCE), ảnh dùng khóa service_role (cũng
-- bỏ qua RLS). Nên chỉ bật RLS, không tạo policy: anon/authenticated qua Data API thấy 0 dòng và không ghi được, app vẫn chạy như cũ.
-- Bảng nào role chạy migration không sở hữu (tạo tay trên Supabase) thì bỏ qua kèm thông báo, không làm hỏng lần deploy.
-- Bảng mới thêm sau này phải có "ALTER TABLE ... ENABLE ROW LEVEL SECURITY" trong migration của nó (tests/rls.test.ts kiểm tra).
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Không bật được RLS cho bảng % (không phải chủ bảng)', t.relname;
    END;
  END LOOP;
END $$;
