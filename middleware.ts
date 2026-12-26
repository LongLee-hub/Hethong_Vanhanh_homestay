import { NextResponse, type NextRequest } from "next/server";

// File cài app (PWA) và trang pháp lý (Google OAuth kiểm tra) phải tải được trước khi đăng nhập.
const PUBLIC_FILES = ["/favicon.ico", "/manifest.webmanifest", "/sw.js", "/offline.html", "/privacy", "/terms"];

// Chặn sớm người chưa có cookie phiên; kiểm tra chữ ký và vai trò nằm ở máy chủ (lib/server.ts).
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/login") || pathname.startsWith("/api/") || pathname.startsWith("/_next") || pathname.startsWith("/icons/") || PUBLIC_FILES.includes(pathname)) {
    return NextResponse.next();
  }
  if (!req.cookies.get("loci_session")) {
    const login = new URL("/login", req.url);
    if (pathname !== "/") login.searchParams.set("next", pathname + req.nextUrl.search);
    return NextResponse.redirect(login);
  }
  const h = new Headers(req.headers);
  h.set("x-loci-path", pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers: h } });
}

// Chỉ chạy middleware cho trang: file tĩnh của Next, ảnh icon và API vốn được cho qua ở trên, nên bỏ hẳn khỏi middleware
// để mỗi lần tải trang không tốn thêm hàng chục lượt middleware (Vercel tính CPU cả phần này).
export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|icons/|favicon.ico|manifest.webmanifest|sw.js|offline.html).*)"],
};
