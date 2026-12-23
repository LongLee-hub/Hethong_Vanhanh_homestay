import Link from "next/link";

// Thanh chuyển giữa các màn của buồng phòng; giữ cơ sở đang chọn (?p=).
// manage: Admin / Quản lý thấy thêm mục sửa checklist.
export type CleanNavKey = "overview" | "rooms" | "calendar" | "issues" | "checklist";

// cskh: chỉ xem tình trạng phòng và lịch ra vào của mọi cơ sở.
export function CleanNav({ current, p, manage, cskh }: { current: CleanNavKey; p?: string; manage?: boolean; cskh?: boolean }) {
  const q = p ? `?p=${p}` : "";
  const items: [CleanNavKey, string, string][] = cskh ? [
    ["overview", "Phòng hôm nay", "/don-dep"],
    ["calendar", "Lịch ra vào", "/don-dep/lich"],
  ] : [
    ["overview", "Tổng quan", `/don-dep${q}`],
    ["rooms", "Dọn phòng", `/don-dep/phong${q}`],
    ["calendar", "Lịch ra vào", `/don-dep/lich${q}`],
    ["issues", "Báo sự cố", `/don-dep/su-co${q}`],
    ...(manage ? [["checklist", "Checklist", `/don-dep/checklist${q}`] as [CleanNavKey, string, string]] : []),
  ];
  return (
    <nav className="clean-nav" aria-label="Dọn phòng">
      {items.map(([k, label, href]) => <Link key={k} href={href} aria-current={current === k ? "page" : undefined}>{label}</Link>)}
    </nav>
  );
}
