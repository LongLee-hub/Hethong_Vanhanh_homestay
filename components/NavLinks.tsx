"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Mục đang mở: đường dẫn khớp và không có mục dài hơn cũng khớp (vd. /bao-cao-cong-viec/tong-quan không bật cả /bao-cao-cong-viec). */
export function navOn(path: string, href: string, hrefs: string[]) {
  const hit = (h: string) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`));
  return hit(href) && !hrefs.some((h) => h.length > href.length && h.startsWith(href) && hit(h));
}

export function NavLinks({ items }: { items: [string, string][] }) {
  const path = usePathname();
  return (
    <>
      {items.map(([href, label]) => {
        const on = navOn(path, href, items.map(([h]) => h));
        return <Link key={href} className="nav-btn" href={href} aria-current={on ? "page" : undefined}>{label}</Link>;
      })}
    </>
  );
}
