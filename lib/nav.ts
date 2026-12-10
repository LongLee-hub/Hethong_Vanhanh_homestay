import { can } from "@/lib/auth/access";
import type { requireUser } from "@/lib/server";

type User = Awaited<ReturnType<typeof requireUser>>;

/** Các mục menu mà người dùng được xem, theo thứ tự hiển thị. Mục đầu tiên là trang mở ra khi vào "/". */
export function navFor(user: User): [string, string][] {
  return ([
    ["/daily-report", "Daily report", can(user, "assignTask")],
    ["/properties", "Cơ sở & phòng", can(user, "viewFinance")],
    ["/expenses", "Chi phí", can(user, "viewFinance")],
    ["/settlements", "Quyết toán", can(user, "viewFee")],
    ["/payouts", "Payout", can(user, "viewFee")],
    ["/reports", "Báo cáo NĐT", can(user, "viewFee")],
    ["/reviews", "Đánh giá", can(user, "viewReviews")],
    ["/kpi", user.role === "HOUSEKEEPER" ? "KPI của tôi" : "Bảng KPI", can(user, "admin") || user.role === "MANAGER" || user.role === "HOUSEKEEPER"],
    ["/targets", "Chỉ tiêu", can(user, "admin")],
    ["/don-dep", "Dọn dẹp", can(user, "workTask") && user.role !== "ACCOUNTANT"],
    // Buồng phòng làm việc ở tab Dọn phòng; tab Công việc chỉ còn cho quản lý/kế toán/admin (giao việc, xử lý đánh giá)
    ["/tasks", "Công việc", can(user, "workTask") && user.role !== "HOUSEKEEPER"],
    ["/attendance", "Chấm công", can(user, "clock") || can(user, "viewAllAttendance")],
    ["/payroll", "Lương buồng phòng", can(user, "admin")],
    ["/dayladau", "Kết nối Dayladau", can(user, "admin")],
    ["/users", "Tài khoản", can(user, "admin")],
  ] as [string, string, boolean][]).filter((x) => x[2]).map(([href, label]) => [href, label]);
}

/** Trang chính của từng vai trò (thay cho trang Tổng quan đã bỏ). */
const HOME: Record<User["role"], string> = {
  ADMIN: "/daily-report",
  ACCOUNTANT: "/expenses",
  INVESTOR: "/settlements",
  MANAGER: "/daily-report",
  HOUSEKEEPER: "/don-dep",
};

export function homeFor(user: User): string {
  const nav = navFor(user);
  const home = HOME[user.role];
  return nav.some(([href]) => href === home) ? home : nav[0]?.[0] ?? "/login";
}
