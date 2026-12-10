import Link from "next/link";
import { navFor, homeFor } from "@/lib/nav";
import { requireUser } from "@/lib/server";
import { NavLinks } from "@/components/NavLinks";
import { MobileNav } from "@/components/MobileNav";
import { Logo } from "@/components/Logo";

const ROLE_LABEL = { ADMIN: "Admin LOCI", INVESTOR: "Nhà đầu tư", MANAGER: "Quản lý cơ sở", ACCOUNTANT: "Kế toán", HOUSEKEEPER: "Buồng phòng" };

// 4 mục đặt trên thanh tab dưới của điện thoại, theo việc mỗi vai trò mở nhiều nhất; còn lại nằm trong "Thêm".
const MOBILE_PRIMARY = {
  ADMIN: ["/daily-report", "/settlements", "/expenses", "/reports"],
  ACCOUNTANT: ["/expenses", "/settlements", "/payouts", "/tasks"],
  INVESTOR: ["/settlements", "/reports", "/expenses", "/properties"],
  MANAGER: ["/daily-report", "/tasks", "/attendance", "/kpi"],
  HOUSEKEEPER: ["/don-dep", "/attendance", "/kpi", "/reviews"],
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const nav = navFor(user);
  return (
    <div className="app">
      <header className="topnav">
        <div className="topnav-in">
          <Link className="brand" href={homeFor(user)} aria-label="baocaodau.com – về trang chính"><Logo size={32} /></Link>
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
