// GET /api/photo?path=bucket/…[&size=thumb] — trả ảnh từ bucket private sau khi kiểm tra quyền xem bản ghi chứa ảnh.
// size=thumb: ảnh nhỏ 320px cho danh sách, đỡ tốn egress Supabase.
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { currentUser } from "@/lib/server";
import { canViewPhoto } from "@/lib/services/photos";
import { fetchPhoto, fetchThumb, signedVideoUrl } from "@/lib/storage";
import { isVideo } from "@/lib/video";

/** Ảnh nhỏ thay cho video trong danh sách: ô tối có nút play (khỏi tải video chỉ để làm ảnh nhỏ). */
const VIDEO_THUMB = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><rect width="320" height="320" fill="#222"/><circle cx="160" cy="150" r="64" fill="#fff" fill-opacity=".92"/><path d="M140 118v64l52-32z" fill="#222"/><text x="160" y="272" fill="#fff" font-family="Inter,Arial,sans-serif" font-size="40" font-weight="600" text-anchor="middle">VIDEO</text></svg>`;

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
    if (isVideo(path)) {
      if (url.searchParams.get("size") === "thumb") return new Response(VIDEO_THUMB, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": CACHE } });
      // Video phát thẳng từ Supabase qua link có chữ ký 1 giờ (tua được, không tốn băng thông máy chủ app)
      const signed = await signedVideoUrl(path);
      if (!signed) return NextResponse.json({ error: "Không đọc được video" }, { status: 502 });
      return NextResponse.redirect(signed, { status: 302, headers: { "Cache-Control": "private, no-store" } });
    }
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
