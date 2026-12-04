import Link from "next/link";
import { can } from "@/lib/auth/access";
import { requireUser } from "@/lib/server";
import { NavLinks } from "@/components/NavLinks";
import { MobileNav } from "@/components/MobileNav";
import { Logo } from "@/components/Logo";

const ROLE_LABEL = { ADMIN: "Admin LOCI", INVESTOR: "Nhà đầu tư", MANAGER: "Quản lý cơ sở", ACCOUNTANT: "Kế toán", HOUSEKEEPER: "Buồng phòng" };

// 4 mục đặt trên thanh tab dưới của điện thoại, theo việc mỗi vai trò mở nhiều nhất; còn lại nằm trong "Thêm".
const MOBILE_PRIMARY = {
  ADMIN: ["/", "/bookings", "/expenses", "/settlements"],
  ACCOUNTANT: ["/", "/bookings", "/expenses", "/settlements"],
  INVESTOR: ["/", "/bookings", "/settlements", "/reports"],
  MANAGER: ["/", "/daily-report", "/tasks", "/attendance"],
  HOUSEKEEPER: ["/don-dep", "/attendance", "/kpi", "/reviews"],
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const nav = [
    ["/", "Tổng quan", user.role !== "HOUSEKEEPER"],
    ["/properties", "Cơ sở & phòng", can(user, "viewFinance")],
    ["/bookings", "Đặt phòng", can(user, "viewBookings")],
    ["/orders", "Phân tích đơn", can(user, "viewBookingAmounts")],
    ["/expenses", "Chi phí", can(user, "viewFinance")],
    ["/settlements", "Quyết toán", can(user, "viewFee")],
    ["/payouts", "Payout", can(user, "viewFee")],
    ["/reports", "Báo cáo NĐT", can(user, "viewFee")],
    ["/reviews", "Đánh giá", can(user, "viewReviews")],
    ["/kpi", user.role === "HOUSEKEEPER" ? "KPI của tôi" : "Bảng KPI", can(user, "admin") || user.role === "MANAGER" || user.role === "HOUSEKEEPER"],
    ["/targets", "Chỉ tiêu", can(user, "admin")],
    ["/don-dep", "Dọn dẹp", can(user, "workTask") && user.role !== "ACCOUNTANT"],
    ["/daily-report", "Daily report", can(user, "assignTask")],
    // Buồng phòng làm việc ở tab Dọn phòng; tab Công việc chỉ còn cho quản lý/kế toán/admin (giao việc, xử lý đánh giá)
    ["/tasks", "Công việc", can(user, "workTask") && user.role !== "HOUSEKEEPER"],
    ["/attendance", "Chấm công", can(user, "clock") || can(user, "viewAllAttendance")],
    ["/payroll", "Lương buồng phòng", can(user, "admin")],
    ["/dayladau", "Kết nối Dayladau", can(user, "admin")],
    ["/users", "Tài khoản", can(user, "admin")],
  ].filter((x) => x[2]).map(([href, label]) => [href, label]) as [string, string][];
  return (
    <div className="app">
      <header className="topnav">
        <div className="topnav-in">
          <Link className="brand" href="/" aria-label="baocaodau.com – về trang tổng quan"><Logo size={32} /></Link>
          <nav className="tabs"><NavLinks items={nav} /></nav>
          <div className="who">
            <span className="name"><b>{user.name}</b><span className="lbl">{ROLE_LABEL[user.role]}</span></span>
            <form action="/api/auth/logout" method="post"><button className="btn sm">Đăng xuất</button></form>
          </div>
        </div>
      </header>
      <main className="main">{children}</main>
      <MobileNav items={nav} primary={MOBILE_PRIMARY[user.role]} user={{ name: user.name, role: ROLE_LABEL[user.role] }} />
    </div>
  );
}
