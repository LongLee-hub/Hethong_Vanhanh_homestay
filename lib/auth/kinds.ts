// Vai trò đăng nhập gộp với vị trí công việc: Admin chọn một ô "Vai trò", app tự đặt quyền (role) và màn làm việc (position).
// Không import DB ở đây để form phía client dùng chung được.
import type { Role } from "./access";

export type Position = "CLEANER" | "SUPERVISOR" | "CSKH" | "TECH" | "MANAGER";
export type AccountKind = "ADMIN" | "INVESTOR" | "MANAGER" | "SUPERVISOR" | "CSKH" | "ACCOUNTANT" | "CLEANER" | "TECH";

export interface KindInfo { role: Role; position: Position | null; label: string; desc: string }

/**
 * Giám sát và CSKH giữ quyền Quản lý cơ sở (duyệt dọn phòng, giao việc, Daily report, ma trận KPI bộ phận) nhưng không xem
 * số tiền (xem can() ở access.ts). Dọn dẹp và Kỹ thuật dùng quyền Buồng phòng (không thấy số tiền).
 */
export const KINDS: Record<AccountKind, KindInfo> = {
  MANAGER: { role: "MANAGER", position: "MANAGER", label: "Quản lý cơ sở", desc: "Giao việc, duyệt dọn phòng, xem tổng quan KPI và chi phí ở các cơ sở được giao" },
  SUPERVISOR: { role: "MANAGER", position: "SUPERVISOR", label: "Giám sát buồng phòng", desc: "Nghiệm thu, kiểm phòng đột xuất, giao việc dọn ở các cơ sở được giao. Không xem chi phí, doanh thu" },
  CSKH: { role: "MANAGER", position: "CSKH", label: "Chăm sóc khách hàng", desc: "Ghi sự cố khách, phân loại đơn hủy, giao việc, báo cáo ca. Không xem chi phí, doanh thu" },
  CLEANER: { role: "HOUSEKEEPER", position: "CLEANER", label: "Nhân viên dọn dẹp", desc: "Nhận việc dọn phòng, chấm công, báo cáo cuối ca. Không thấy số tiền" },
  TECH: { role: "HOUSEKEEPER", position: "TECH", label: "Kỹ thuật và bảo trì", desc: "Nhận và đóng phiếu sửa chữa, chụp ảnh trước và sau. Không thấy số tiền" },
  ACCOUNTANT: { role: "ACCOUNTANT", position: null, label: "Kế toán", desc: "Nhập chi phí, đánh dấu đã trả, xem quyết toán và báo cáo NĐT ở các cơ sở được giao" },
  INVESTOR: { role: "INVESTOR", position: null, label: "Nhà đầu tư", desc: "Xem doanh thu, chi phí, quyết toán các cơ sở mình sở hữu" },
  ADMIN: { role: "ADMIN", position: null, label: "Admin LOCI", desc: "Toàn quyền: cơ sở, tài khoản, khóa sổ quyết toán, kết nối Dayladau" },
};

export const KIND_ORDER: AccountKind[] = ["MANAGER", "SUPERVISOR", "CSKH", "CLEANER", "TECH", "ACCOUNTANT", "INVESTOR", "ADMIN"];
/** Vai trò nhân viên (giao theo cơ sở), đổi qua lại với nhau được. */
export const STAFF_KINDS: AccountKind[] = ["MANAGER", "SUPERVISOR", "CSKH", "CLEANER", "TECH", "ACCOUNTANT"];
export const isKind = (v: unknown): v is AccountKind => typeof v === "string" && v in KINDS;

const WORK: Position[] = ["CLEANER", "SUPERVISOR", "CSKH", "TECH"];

const isWork = (p: string | null | undefined): p is Position => !!p && (WORK as string[]).includes(p);

/** Vai trò hiển thị của một tài khoản. Tài khoản cũ chưa có vị trí: Quản lý cơ sở hoặc Nhân viên dọn dẹp theo quyền. */
export function kindOf(role: Role, position: string | null | undefined): AccountKind {
  if (role === "ADMIN" || role === "INVESTOR") return role;
  if (isWork(position)) return position;
  return role === "MANAGER" ? "MANAGER" : role === "ACCOUNTANT" ? "ACCOUNTANT" : "CLEANER";
}

/** CSKH đăng nhập bằng quyền Quản lý cơ sở. */
export const isCskh = (u: { role: Role; position?: string | null }) => u.role === "MANAGER" && kindOf(u.role, u.position) === "CSKH";

/** Giám sát buồng phòng, đăng nhập bằng quyền Quản lý cơ sở. */
export const isSupervisor = (u: { role: Role; position?: string | null }) => u.role === "MANAGER" && kindOf(u.role, u.position) === "SUPERVISOR";

/** Nhân viên dọn dẹp (không gồm Kỹ thuật, cũng đăng nhập bằng quyền Buồng phòng). */
export const isCleaner = (u: { role: Role; position?: string | null }) => u.role === "HOUSEKEEPER" && kindOf(u.role, u.position) === "CLEANER";

/** Trang chính của mỗi vai trò: đăng nhập, bấm logo hay mở trang không dành cho mình đều về đây. */
export const homeOf = (u: { role: Role; position?: string | null }) =>
  u.role === "HOUSEKEEPER" ? "/don-dep" : isCskh(u) ? "/cskh" : isSupervisor(u) ? "/giam-sat" : u.role === "MANAGER" ? "/daily-report" : "/";

/** Menu của CSKH chỉ có các mục này, theo thứ tự này; 4 mục đầu nằm ở thanh dưới điện thoại (anh Long chốt 23/12/2026). Trang khác vẫn mở được khi bấm link từ trang chính. */
export const CSKH_NAV = ["/cskh", "/don-dep", "/tasks", "/attendance", "/kpi"];

/** Vị trí làm việc ở Báo cáo công việc. Admin chỉ có vị trí khi tự đặt để thử. */
export function workPosition(role: Role, position: string | null | undefined): Position | null {
  if (role === "INVESTOR") return null;
  if (position && position in POSITION_LABEL) return position as Position;
  return role === "MANAGER" ? "MANAGER" : role === "HOUSEKEEPER" ? "CLEANER" : null;
}

/** Tài khoản có quyền (role) khác với quyền chuẩn của vai trò đang hiện, ví dụ dữ liệu cũ đặt vị trí riêng. Lưu lại vai trò là khớp. */
export const roleMismatch = (role: Role, position: string | null | undefined) => KINDS[kindOf(role, position)].role !== role;

export const POSITION_LABEL: Record<Position, string> = {
  CLEANER: "Nhân viên dọn dẹp",
  SUPERVISOR: "Giám sát buồng phòng",
  CSKH: "Chăm sóc khách hàng",
  TECH: "Kỹ thuật và bảo trì",
  MANAGER: "Quản lý",
};
