// Tiến độ từng cơ sở hôm nay và cơ sở chưa kiểm đột xuất trong tuần (mỗi cơ sở ít nhất một lần).
import Link from "next/link";
import { getDb } from "@/lib/db";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { canSupervise, supervisorHome } from "@/lib/services/supervisor";
import { SplitBar } from "../parts";

export default async function SupervisorProperties({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const left = (await searchParams).x === "chua-kiem";
  const h = await supervisorHome(getDb(), user);
  const n = h.properties.length;
  const shown = left ? h.properties.filter((p) => !p.spotChecked) : h.properties;
  return (
    <div className="gs-narrow">
      <div className="topbar"><div><h1>Cơ sở của tôi</h1><p className="small muted">Tuần này đã kiểm đột xuất {h.spotDone} trên {n} cơ sở</p></div></div>
      <nav className="chips gs-filter" aria-label="Lọc cơ sở">
        <Link className="chip" aria-pressed={!left} href="/giam-sat/co-so">Tất cả {n}</Link>
        <Link className="chip" aria-pressed={left} href="/giam-sat/co-so?x=chua-kiem">Chưa kiểm tuần này {n - h.spotDone}</Link>
      </nav>
      {shown.length ? (
        <ul className="panel gs-list">
          {shown.map((p) => {
            const parts = [p.waiting && `${p.waiting} chờ nghiệm thu`, p.doing && `${p.doing} đang dọn`, p.todo && `${p.todo} chưa dọn`].filter(Boolean).join(", ");
            return (
              <li key={p.id}>
                <Link className="gs-prop" href={`/don-dep/phong?p=${p.id}`}>
                  <span className="gs-prop-top"><b>{p.name}</b><span className="small num">{p.total ? `${p.done}/${p.total} phòng` : "Không có phòng"}</span></span>
                  {p.total > 0 && <SplitBar s={p} />}
                  <span className="small" data-late={p.late.length > 0 || undefined}>{p.late.length ? `Phòng ${p.late.join(", ")} sắp trễ. ` : ""}{parts || (p.total ? "Đã duyệt hết" : "Hôm nay không có khách trả phòng")}</span>
                </Link>
                {!p.spotChecked && <Link className="btn sm" href={`/giam-sat/kiem/${p.id}`} aria-label={`Kiểm đột xuất ${p.name}`}>Kiểm</Link>}
              </li>
            );
          })}
        </ul>
      ) : <div className="empty">{n ? "Tuần này đã kiểm đột xuất đủ mọi cơ sở." : "Bạn chưa được giao cơ sở nào. Nhờ Admin giao cơ sở ở trang Tài khoản."}</div>}
    </div>
  );
}
