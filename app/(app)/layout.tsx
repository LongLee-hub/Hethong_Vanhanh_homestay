import Link from "next/link";
import { can } from "@/lib/auth/access";
import { requireUser } from "@/lib/server";
import { NavLinks } from "@/components/NavLinks";
import { MobileNav } from "@/components/MobileNav";
import { Logo } from "@/components/Logo";
import { CSKH_NAV, homeOf, isCleaner, isCskh, isSupervisor, kindOf, KINDS, type AccountKind } from "@/lib/auth/kinds";
import { canViewPricing } from "@/lib/services/pricing";
import { canViewReturns } from "@/lib/services/guest-returns";

// 4 mục đặt trên thanh tab dưới của điện thoại, theo việc mỗi vai trò mở nhiều nhất; còn lại nằm trong "Thêm".
const MOBILE_PRIMARY: Record<AccountKind, string[]> = {
  ADMIN: ["/", "/bookings", "/expenses", "/settlements"],
  ACCOUNTANT: ["/", "/bookings", "/expenses", "/settlements"],
  INVESTOR: ["/", "/bookings", "/settlements", "/reports"],
  MANAGER: ["/daily-report", "/bao-cao-cong-viec/tong-quan", "/tasks", "/kpi"],
  SUPERVISOR: ["/giam-sat", "/giam-sat/su-co", "/giam-sat/co-so", "/giam-sat/cuoi-ca"],
  CSKH: CSKH_NAV.slice(0, 4),
  CLEANER: ["/don-dep", "/attendance", "/kpi"],
  TECH: ["/bao-cao-cong-viec", "/attendance", "/kpi", "/reviews"],
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const kind = kindOf(user.role, user.position);
  const roleLabel = KINDS[kind].label;
  // Quản lý cơ sở không có trang Tổng quan, Đặt phòng, Phân tích đơn: trang chính của họ là Daily report.
  const isManager = user.role === "MANAGER";
  const cskh = isCskh(user);
  const supervisor = isSupervisor(user);
  // Nhân viên dọn dẹp: không có Đặt phòng (xem Lịch ra vào), báo cáo cuối ca nằm trong Chấm công lúc kết thúc ca
  const cleaner = isCleaner(user);
  const nav = [
    ["/cskh", "Trang chính", cskh],
    ["/giam-sat", "Việc của tôi", supervisor],
    ["/giam-sat/su-co", "Sự cố", supervisor],
    ["/giam-sat/co-so", "Cơ sở", supervisor],
    ["/giam-sat/listing", "Chăm sóc listing", supervisor],
    ["/giam-sat/cuoi-ca", "Báo cáo cuối ca", supervisor],
    ["/", "Tổng quan", user.role !== "HOUSEKEEPER" && !isManager],
    ["/properties", "Cơ sở & phòng", can(user, "viewFinance")],
    ["/bookings", "Đặt phòng", can(user, "viewBookings") && !isManager && !cleaner],
    ["/orders", "Phân tích đơn", can(user, "viewBookingAmounts") && !isManager],
    // Có danh sách tên khách: chỉ Admin và CSKH
    ["/khach-quay-lai", "Khách quay lại", canViewReturns(user)],
    ["/expenses", "Chi phí", can(user, "viewFinance")],
    ["/settlements", "Quyết toán", can(user, "viewFee")],
    ["/payouts", "Payout", can(user, "viewFee")],
    ["/reports", "Báo cáo NĐT", can(user, "viewFee")],
    ["/reviews", "Đánh giá", can(user, "viewReviews") && !supervisor],
    ["/kpi", user.role === "HOUSEKEEPER" ? "KPI của tôi" : "Bảng KPI", can(user, "admin") || user.role === "MANAGER" || user.role === "HOUSEKEEPER"],
    ["/targets", "Chỉ tiêu", can(user, "admin")],
    ["/don-dep", "Dọn dẹp", can(user, "workTask") && user.role !== "ACCOUNTANT"],
    ["/bao-cao-cong-viec", "Báo cáo công việc", (can(user, "workTask") || can(user, "assignTask")) && !supervisor && !cleaner],
    ["/bao-cao-cong-viec/tong-quan", "KPI theo vị trí", can(user, "assignTask")],
    // Giám sát: tab Sự cố thay Đánh giá và Daily report, tab Chăm sóc listing thay Quy tắc giá
    ["/daily-report", "Daily report", can(user, "assignTask") && !supervisor],
    // Quản lý nhập quy tắc giá; giám sát và CSKH (trực hotline) xem việc cần tăng giá OTA và phòng trống sát giờ
    ["/gia", "Quy tắc giá", canViewPricing(user) && !supervisor],
    // Buồng phòng làm việc ở tab Dọn phòng; tab Công việc chỉ còn cho quản lý/kế toán/admin (giao việc, xử lý đánh giá)
    ["/tasks", "Công việc", can(user, "workTask") && user.role !== "HOUSEKEEPER"],
    ["/attendance", "Chấm công", can(user, "clock") || can(user, "viewAllAttendance")],
    ["/payroll", "Lương buồng phòng", can(user, "admin")],
    ["/dayladau", "Kết nối Dayladau", can(user, "admin")],
    ["/users", "Tài khoản", can(user, "admin")],
  ].filter((x) => x[2] && (!cskh || CSKH_NAV.includes(x[0] as string))).map(([href, label]) => [href, label]) as [string, string][];
  if (cskh) nav.sort((a, b) => CSKH_NAV.indexOf(a[0]) - CSKH_NAV.indexOf(b[0]));
  return (
    <div className="app">
      <header className="topnav">
        <div className="topnav-in">
          <Link className="brand" href={homeOf(user)} aria-label="baocaodau.com – về trang chính"><Logo size={32} /></Link>
          <nav className="tabs"><NavLinks items={nav} /></nav>
          <div className="who">
            <span className="name"><b>{user.name}</b><span className="lbl">{roleLabel}</span></span>
            <form action="/api/auth/logout" method="post"><button className="btn sm">Đăng xuất</button></form>
          </div>
        </div>
      </header>
      <main className="main">{children}</main>
      <MobileNav items={nav} primary={MOBILE_PRIMARY[kind]} user={{ name: user.name, role: roleLabel }} />
    </div>
  );
}
