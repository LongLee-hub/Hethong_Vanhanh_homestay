// Tổng quan hiệu quả cho quản lý: báo cáo cuối ca đã nộp, việc đang mở, các KPI tính từ Báo cáo công việc.
// KPI doanh thu, đánh giá, thời gian dọn vẫn ở Bảng KPI.
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { can } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { hmVN } from "@/lib/services/cleaning";
import { listIncidents, listTickets, POSITIONS, workOverview, INCIDENT_CATEGORY } from "@/lib/services/work-reports";

const PERIODS = { today: "Hôm nay", "7d": "7 ngày", month: "Tháng này" } as const;
type PeriodKey = keyof typeof PERIODS;

export default async function WorkOverviewPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!can(user, "assignTask")) return <NoAccess />;
  const sp = await searchParams;
  const k: PeriodKey = sp.k in PERIODS ? (sp.k as PeriodKey) : "7d";
  const today = D.todayVN();
  const from = k === "today" ? today : k === "7d" ? D.addDays(today, -6) : D.firstDay(D.monthOf(today));
  const db = getDb();
  const since = new Date(`${from}T00:00:00+07:00`);
  const [ov, incidents, tickets] = await Promise.all([
    workOverview(db, user, from, today),
    listIncidents(db, user, { since }),
    listTickets(db, user, { openOnly: true }),
  ]);
  const t = ov.tiles;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Tổng quan hiệu quả</h1>
          <p className="small muted">Báo cáo công việc, {from === today ? D.formatDateVN(today) : `${D.formatDateVN(from)} đến ${D.formatDateVN(today)}`}</p>
        </div>
        <span className="spacer" />
        <Link className="btn" href="/bao-cao-cong-viec">Màn làm việc</Link>
        <Link className="btn" href="/kpi">Bảng KPI</Link>
      </div>
      <nav className="chips" aria-label="Chọn kỳ" style={{ marginBottom: 16 }}>
        {(Object.keys(PERIODS) as PeriodKey[]).map((p) => <Link key={p} className="chip" aria-pressed={p === k} href={`/bao-cao-cong-viec/tong-quan?k=${p}`}>{PERIODS[p]}</Link>)}
      </nav>

      <div className="cards">
        <div className="stat"><span className="lbl">Báo cáo cuối ca</span><span className="v">{t.reportsIn}/{t.reportsDue}</span><span className="s">đã nộp / ngày có làm</span></div>
        <div className="stat"><span className="lbl">Sự cố khách đang mở</span><span className="v">{t.openIncidents}</span><span className="s">trong kỳ</span></div>
        <div className="stat"><span className="lbl">Phiếu sửa chữa đang mở</span><span className="v">{t.openTickets}</span><span className="s">{t.oldTickets} phiếu quá 24 giờ</span></div>
        <div className="stat"><span className="lbl">Phòng chờ nghiệm thu</span><span className="v">{t.awaiting}</span><span className="s">hôm nay</span></div>
      </div>

      {ov.alerts.map((a, i) => <p key={i} className={`banner ${a.tone === "bad" ? "bad" : ""}`} role={a.tone === "bad" ? "alert" : undefined}>{a.text}</p>)}

      <div className="grid">
        <section className="panel" aria-labelledby="h-kpi">
          <header><h2 id="h-kpi">Chỉ số theo ma trận KPI</h2></header>
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>KPI</th><th>Kết quả</th><th>Mục tiêu</th><th /></tr></thead>
              <tbody>
                {ov.kpis.map((x) => (
                  <tr key={x.n}>
                    <td>{x.n}. {x.name}{x.note && <div className="small muted">{x.note}</div>}</td>
                    <td>{x.value}</td>
                    <td className="small muted">{x.target}</td>
                    <td>{x.tone !== "none" && <span className={`pill ${x.tone}`}>{x.tone === "ok" ? "Đạt" : x.tone === "warn" ? "Sát" : "Chưa đạt"}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel" aria-labelledby="h-people">
          <header><h2 id="h-people">Theo người</h2></header>
          {ov.people.length ? (
            <div className="tbl-wrap">
              <table>
                <thead><tr><th>Người</th><th>Vị trí</th><th>Báo cáo cuối ca</th><th>Lần nộp gần nhất</th></tr></thead>
                <tbody>
                  {ov.people.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="small">{POSITIONS[p.position]}</td>
                      <td><span className={`pill ${p.reports >= p.due ? "ok" : "warn"}`}>{p.reports}/{p.due}</span></td>
                      <td className="small">
                        {p.last ? <>{D.formatDateVN(p.last.date)} {hmVN(p.last.submittedAt)}{p.last.unfinished ? `. Chưa xong: ${p.last.unfinished}` : ""}{p.last.handover ? `. Bàn giao: ${p.last.handover}` : ""}</> : "Chưa nộp"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="small muted">Chưa có ai được đặt vị trí công việc. Đặt ở trang Tài khoản.</p>}
        </section>

        <section className="panel" aria-labelledby="h-open">
          <header><h2 id="h-open">Việc đang mở</h2></header>
          {tickets.length === 0 && incidents.filter((i) => !i.resolvedAt).length === 0 ? <p className="small muted">Không có việc nào đang mở.</p> : (
            <ul className="room-list">
              {incidents.filter((i) => !i.resolvedAt).map((i) => (
                <li key={i.id} className="room-row">
                  <b>{i.roomName ?? i.propertyName}</b><span className="small muted">Sự cố khách, {INCIDENT_CATEGORY[i.category] ?? i.category}: {i.description}</span>
                  <span className="spacer" /><span className={`pill ${i.minutes > 30 ? "bad" : "warn"}`}>{i.minutes} phút</span>
                </li>
              ))}
              {tickets.map((x) => (
                <li key={x.id} className="room-row">
                  <b>{x.roomName ?? x.propertyName}</b><span className="small muted">Sửa chữa: {x.title}{x.assigneeName ? `, ${x.assigneeName}` : ", chưa ai nhận"}</span>
                  <span className="spacer" />{x.urgent && <span className="pill bad">Khẩn</span>}{x.recurredFromId && <span className="pill warn">Tái phát</span>}
                  <span className="pill">{x.ageDays > 0 ? `${x.ageDays} ngày` : "Hôm nay"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
