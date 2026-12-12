// Bảng KPI theo vị trí cho quản lý: thẻ tóm tắt bốn vị trí, rồi mỗi vị trí một tab với ô KPI (kết quả, mục tiêu, trạng thái)
// và bảng từng người. Số liệu từ Báo cáo công việc và Dọn phòng; KPI doanh thu, đánh giá vẫn ở Bảng KPI.
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { can } from "@/lib/auth/access";
import { POSITION_LABEL } from "@/lib/auth/kinds";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { INCIDENT_CATEGORY, listIncidents, listTickets, workOverview, type KpiTone } from "@/lib/services/work-reports";
import { DASH_POSITIONS, positionDashboard, sectionScore, type PositionSection, type WorkPos } from "@/lib/services/work-dashboard";

const PERIODS = { today: "Hôm nay", "7d": "7 ngày", month: "Tháng này" } as const;
type PeriodKey = keyof typeof PERIODS;
const TONE_TEXT: Record<KpiTone, string> = { ok: "Đạt", warn: "Sát", bad: "Chưa đạt", none: "Chưa có số" };

function Tiles({ s }: { s: PositionSection }) {
  return (
    <div className="cards">
      {s.tiles.map((t) => (
        <div key={t.name} className="stat kpi-tile" data-tone={t.tone}>
          <span className="lbl"><span>{t.kpi ? <span className="no">KPI {t.kpi} · </span> : null}{t.name}</span><span className={`pill ${t.tone === "none" ? "" : t.tone}`}>{TONE_TEXT[t.tone]}</span></span>
          <span className="v">{t.value}</span>
          <span className="s">{t.target ? `Mục tiêu: ${t.target}` : ""}{t.note ? <><br />{t.note}</> : null}</span>
        </div>
      ))}
    </div>
  );
}

function People({ s, pos }: { s: PositionSection; pos: WorkPos }) {
  if (!s.rows.length) return <p className="small muted">Chưa có ai ở vai trò {POSITION_LABEL[pos]} tại các cơ sở này. Đặt vai trò ở trang Tài khoản.</p>;
  return (
    <div className="tbl-wrap">
      <table>
        <thead><tr><th>Người</th>{s.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {s.rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              {r.cells.map((c, i) => <td key={i} className={c.tone && c.tone !== "none" ? `t-${c.tone}` : undefined}>{c.v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function WorkOverviewPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!can(user, "assignTask")) return <NoAccess />;
  const sp = await searchParams;
  const k: PeriodKey = sp.k in PERIODS ? (sp.k as PeriodKey) : "7d";
  const pos: WorkPos | null = (DASH_POSITIONS as string[]).includes(sp.p) ? (sp.p as WorkPos) : null;
  const today = D.todayVN();
  const from = k === "today" ? today : k === "7d" ? D.addDays(today, -6) : D.firstDay(D.monthOf(today));
  const db = getDb();
  const since = new Date(`${from}T00:00:00+07:00`);
  const [dash, ov, incidents, tickets] = await Promise.all([
    positionDashboard(db, user, from, today),
    workOverview(db, user, from, today),
    pos === null || pos === "CSKH" ? listIncidents(db, user, { since }) : Promise.resolve([]),
    pos === null || pos === "TECH" ? listTickets(db, user, { openOnly: true }) : Promise.resolve([]),
  ]);
  const href = (p: WorkPos | null, kk: PeriodKey = k) => `/bao-cao-cong-viec/tong-quan?k=${kk}${p ? `&p=${p}` : ""}`;
  const openInc = incidents.filter((i) => !i.resolvedAt);
  const t = ov.tiles;

  const openList = (showInc: boolean, showTix: boolean) => {
    const inc = showInc ? openInc : [];
    const tix = showTix ? tickets : [];
    if (!inc.length && !tix.length) return <p className="small muted">Không có việc nào đang mở.</p>;
    return (
      <ul className="room-list">
        {inc.map((i) => (
          <li key={i.id} className="room-row">
            <b>{i.roomName ?? i.propertyName}</b><span className="small muted">Sự cố khách, {INCIDENT_CATEGORY[i.category] ?? i.category}: {i.description}</span>
            <span className="spacer" /><span className={`pill ${i.minutes > 30 ? "bad" : "warn"}`}>{i.minutes} phút</span>
          </li>
        ))}
        {tix.map((x) => (
          <li key={x.id} className="room-row">
            <b>{x.roomName ?? x.propertyName}</b><span className="small muted">Sửa chữa: {x.title}{x.assigneeName ? `, ${x.assigneeName}` : ", chưa ai nhận"}</span>
            <span className="spacer" />{x.urgent && <span className="pill bad">Khẩn</span>}{x.recurredFromId && <span className="pill warn">Tái phát</span>}
            <span className="pill">{x.ageDays > 0 ? `${x.ageDays} ngày` : "Hôm nay"}</span>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>{pos ? `KPI ${POSITION_LABEL[pos]}` : "KPI theo vị trí"}</h1>
          <p className="small muted">{from === today ? D.formatDateVN(today) : `${D.formatDateVN(from)} đến ${D.formatDateVN(today)}`}</p>
        </div>
        <span className="spacer" />
        <Link className="btn" href="/bao-cao-cong-viec">Màn làm việc</Link>
        <Link className="btn" href="/kpi">Bảng KPI</Link>
      </div>
      <nav className="chips" aria-label="Chọn vị trí" style={{ marginBottom: 8 }}>
        <Link className="chip" aria-pressed={!pos} href={href(null)}>Tất cả</Link>
        {DASH_POSITIONS.map((p) => <Link key={p} className="chip" aria-pressed={p === pos} href={href(p)}>{POSITION_LABEL[p]}</Link>)}
      </nav>
      <nav className="chips" aria-label="Chọn kỳ" style={{ marginBottom: 16 }}>
        {(Object.keys(PERIODS) as PeriodKey[]).map((p) => <Link key={p} className="chip" aria-pressed={p === k} href={href(pos, p)}>{PERIODS[p]}</Link>)}
      </nav>

      {pos === null ? (
        <>
          <div className="cards">
            {DASH_POSITIONS.map((p) => {
              const s = dash.sections[p];
              const sc = sectionScore(s);
              return (
                <Link key={p} href={href(p)} className="stat kpi-tile pos-card" data-tone={sc.worst}>
                  <span className="lbl"><b>{POSITION_LABEL[p]}</b><span className={`pill ${sc.worst === "none" ? "" : sc.worst}`}>{sc.rated ? `${sc.ok}/${sc.rated} KPI đạt` : "Chưa có số"}</span></span>
                  <span className="v">{s.rows.length} người</span>
                  <span className="s">{sc.total - sc.rated > 0 ? `${sc.total - sc.rated} KPI chưa có số liệu trong kỳ` : "Đủ số liệu các KPI"}</span>
                  {s.alerts.length > 0 && <ul>{s.alerts.slice(0, 2).map((a) => <li key={a}>{a}</li>)}</ul>}
                </Link>
              );
            })}
          </div>
          <div className="cards">
            <div className="stat"><span className="lbl">Báo cáo cuối ca</span><span className="v">{t.reportsIn}/{t.reportsDue}</span><span className="s">đã nộp / ngày có làm</span></div>
            <div className="stat"><span className="lbl">Sự cố khách đang mở</span><span className="v">{t.openIncidents}</span><span className="s">trong kỳ</span></div>
            <div className="stat"><span className="lbl">Phiếu sửa chữa đang mở</span><span className="v">{t.openTickets}</span><span className="s">{t.oldTickets} phiếu quá 24 giờ</span></div>
            <div className="stat"><span className="lbl">Phòng chờ nghiệm thu</span><span className="v">{t.awaiting}</span><span className="s">hôm nay</span></div>
          </div>
          {ov.alerts.filter((a) => a.tone === "bad").map((a, i) => <p key={i} className="banner bad" role="alert">{a.text}</p>)}
          <section className="panel" aria-labelledby="h-open">
            <header><h2 id="h-open">Việc đang mở</h2></header>
            {openList(true, true)}
          </section>
        </>
      ) : (
        <>
          <Tiles s={dash.sections[pos]} />
          {dash.sections[pos].alerts.map((a) => <p key={a} className="banner">{a}</p>)}
          <div className="grid">
            <section className="panel" aria-labelledby="h-people">
              <header><h2 id="h-people">Từng người</h2></header>
              <People s={dash.sections[pos]} pos={pos} />
            </section>
            {(pos === "CSKH" || pos === "TECH") && (
              <section className="panel" aria-labelledby="h-open">
                <header><h2 id="h-open">{pos === "CSKH" ? "Sự cố khách đang mở" : "Phiếu sửa chữa đang mở"}</h2></header>
                {openList(pos === "CSKH", pos === "TECH")}
              </section>
            )}
          </div>
        </>
      )}
    </>
  );
}
