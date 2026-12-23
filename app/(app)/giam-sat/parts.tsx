// Khối dùng chung của các màn giám sát.
import Link from "next/link";

export const BackHome = ({ href = "/giam-sat", label = "Việc của tôi" }: { href?: string; label?: string }) => (
  <Link className="gs-back" href={href}>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>{label}
  </Link>
);

/** "còn 40 phút", "còn 1h10", "quá 5 phút". */
export const leftText = (m: number) => {
  const a = Math.abs(m);
  const t = a < 60 ? `${a} phút` : `${Math.floor(a / 60)}h${a % 60 ? String(a % 60).padStart(2, "0") : ""}`;
  return m < 0 ? `quá ${t}` : `còn ${t}`;
};

export interface Split { accepted: number; waiting: number; doing: number; todo: number }
/** Thanh tiến độ: đã duyệt, chờ nghiệm thu, đang dọn, chưa dọn. */
export function SplitBar({ s, label }: { s: Split; label?: string }) {
  const parts = [["ok", s.accepted], ["wait", s.waiting], ["doing", s.doing], ["todo", s.todo]] as const;
  return (
    <div className="gs-bar" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      {parts.filter(([, n]) => n > 0).map(([k, n]) => <i key={k} data-k={k} style={{ flexGrow: n }} />)}
    </div>
  );
}
