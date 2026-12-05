// GET /api/photo?path=bucket/…[&size=thumb] — trả ảnh từ bucket private sau khi kiểm tra quyền xem bản ghi chứa ảnh.
// size=thumb: ảnh nhỏ 320px cho danh sách, đỡ tốn egress Supabase.
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { currentUser } from "@/lib/server";
import { canViewPhoto } from "@/lib/services/photos";
import { fetchPhoto, fetchThumb } from "@/lib/storage";

// Đường dẫn ảnh chứa UUID và không bao giờ bị ghi đè nội dung, nên trình duyệt giữ ảnh 1 năm, khỏi tải lại.
const CACHE = "private, max-age=31536000, immutable";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  const url = new URL(req.url);
  const path = url.searchParams.get("path") ?? "";
  // Không phân biệt "không có" và "không được xem" để khỏi lộ đường dẫn ảnh của người khác
  if (!(await canViewPhoto(getDb(), user, path))) return NextResponse.json({ error: "Không tìm thấy ảnh" }, { status: 404 });
  try {
    if (url.searchParams.get("size") === "thumb") {
      const t = await fetchThumb(path);
      if (!t) return NextResponse.json({ error: "Không đọc được ảnh" }, { status: 502 });
      return new Response(t.body, { headers: { "Content-Type": t.type, "Cache-Control": CACHE } });
    }
    const res = await fetchPhoto(path);
    if (!res.ok || !res.body) return NextResponse.json({ error: "Không đọc được ảnh" }, { status: 502 });
    return new Response(res.body, {
      headers: { "Content-Type": res.headers.get("content-type") ?? "image/jpeg", "Cache-Control": CACHE },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Không đọc được ảnh" }, { status: 502 });
  }
}
