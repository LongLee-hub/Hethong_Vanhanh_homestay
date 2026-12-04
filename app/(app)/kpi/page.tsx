import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { requireUser } from "@/lib/server";
import { monthParam } from "@/lib/queries";
import { NoAccess } from "@/components/NoAccess";
import { MonthNav } from "@/components/MonthNav";
import { canViewKpiMatrix, kpiMatrix } from "@/lib/services/kpi-matrix";
import { DEPTS, matrixSummary, TIERS, CLEAN_MINUTES_OK, HK_COST_MAX, HK_COST_OK, OCCUPANCY_TARGET, type MatrixKpi, type MatrixStatus } from "@/lib/domain/kpi-matrix";
import s from "./kpi.module.css";

const STATUS_TXT: Record<MatrixStatus, string> = {
  ok: "Đạt", warn: "Cần chú ý", bad: "Vượt ngưỡng", info: "Đang theo dõi", empty: "Chưa phát sinh", none: "Chưa có dữ liệu",
};
const num = (n: number) => String(n).replace(".", ",");

function Tile({ k }: { k: MatrixKpi }) {
  const alarm = k.status === "warn" || k.status === "bad";
  return (
    <article id={`kpi-${k.no}`} className={`${s.tile} ${s[k.status]}`} aria-labelledby={`kpi-${k.no}-t`}>
      <div className={s.tileHead}>
        <span className={s.no} aria-hidden="true">{k.no}</span>
        <h3 id={`kpi-${k.no}-t`}>{k.name}</h3>
      </div>
      <div className={s.valueRow}>
        <span className={s.value}>{k.value ?? "Chưa đo"}</span>
        <span className={`pill ${k.status === "info" || k.status === "empty" || k.status === "none" ? "" : k.status}`}>{STATUS_TXT[k.status]}</span>
      </div>
      {k.bar && (
        <div className="kbar" role="img" aria-label={`${k.name}: ${k.value}, mục tiêu ${k.target}`}>
          <i className={`fill ${k.status === "ok" || k.status === "warn" || k.status === "bad" ? k.status : ""}`} style={{ width: `${Math.max(0, Math.min(100, k.bar.fill))}%` }} />
          {k.bar.mark !== null && <i className="mark" style={{ left: `${Math.max(0, Math.min(100, k.bar.mark))}%` }} />}
        </div>
      )}
      <p className={s.target}>Mục tiêu {k.target} <span>({k.frequency.toLowerCase()})</span></p>
      <p className={s.detail}>{k.detail}</p>
      {alarm && <p className={s.action}><b>Việc cần làm:</b> {k.action}</p>}
      <p className={s.source}>Nguồn: {k.source}</p>
    </article>
  );
}

const cell = (v: number | null, fmt: (n: number) => string, st: (n: number) => MatrixStatus) =>
  v === null ? <td className="n">—</td> : <td className={`n st-${st(v)}`}>{fmt(v)}</td>;

export default async function KpiMatrixPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!canViewKpiMatrix(user)) return <NoAccess />;
  const sp = await searchParams;
  const month = monthParam(sp.month);
  const db = getDb();
  const data = await kpiMatrix(db, user, month, { propertyId: sp.p || null });
  const prop = data.properties.find((p) => p.id === sp.p) ?? null;
  const extra = prop ? `&p=${prop.id}` : "";
  const sum = matrixSummary(data.kpis);
  const running = data.daysElapsed > 0 && data.daysElapsed < data.daysInMonth;
  const mine = data.scope === "mine";
  const has = (d: (typeof data.depts)[number]) => data.depts.includes(d);
  const depts = DEPTS.filter((d) => has(d.key));

  return (
    <>
      <div className="topbar">
        <h1>{mine ? "KPI của tôi" : "Bảng KPI"}</h1>
        <MonthNav month={month} path="/kpi" extra={extra} />
        <p className="sub">
          {mine ? "Chỉ số dọn phòng của chính bạn và đánh giá vệ sinh của cơ sở bạn phụ trách, theo ma trận David Parmenter. "
            : data.scope === "dept" ? `Chỉ số của bộ phận ${depts.map((d) => d.name.toLowerCase()).join(" và ")}, theo ma trận David Parmenter. `
              : "18 chỉ số theo ma trận David Parmenter, chia theo bộ phận. "}{data.daysElapsed === 0
            ? "Tháng này chưa bắt đầu."
            : running ? `Số liệu từ ${D.formatDateVN(data.from)} đến hết hôm nay ${D.formatDateVN(data.to)} (${data.daysElapsed}/${data.daysInMonth} ngày); chỉ tiêu tháng quy theo số ngày đã qua.`
              : `Số liệu cả ${D.formatMonthVN(month).toLowerCase()}.`}
        </p>
        <div className="chips" style={{ width: "100%" }}>
          <Link className="chip" aria-pressed={!prop} href={`/kpi?month=${month}`}>Tất cả cơ sở</Link>
          {data.properties.map((p) => (
            <Link key={p.id} className="chip" aria-pressed={prop?.id === p.id} href={`/kpi?month=${month}&p=${p.id}`}>{p.name}</Link>
          ))}
        </div>
      </div>

      {!data.properties.length ? (
        <div className="panel empty">Chưa có cơ sở nào trong phạm vi bạn được xem.</div>
      ) : (
        <div className="grid">
          <section className={`panel ${s.pulse}`} aria-label={`Tình trạng ${data.kpis.length} chỉ số`}>
            <div className={s.pulseHead}>
              <p className={s.pulseLine}>
                <b className={s.okTxt}>{sum.ok} đạt</b>, <b className={s.warnTxt}>{sum.warn} cần chú ý</b>, <b className={s.badTxt}>{sum.bad} vượt ngưỡng</b>
                <span> trên {sum.total - sum.none} chỉ số đo được.{sum.measured ? ` ${sum.measured} chỉ số đang theo dõi hoặc chưa phát sinh.` : ""}{sum.none ? ` ${sum.none} chỉ số app chưa có dữ liệu.` : ""}</span>
              </p>
            </div>
            <ol className={s.strip} style={{ ["--n" as string]: data.kpis.length }}>
              {data.kpis.map((k) => (
                <li key={k.no} className={s[k.status]}>
                  <a href={`#kpi-${k.no}`} title={`${k.no}. ${k.name}: ${k.value ?? "chưa đo"} (${STATUS_TXT[k.status]})`}>
                    <span>{k.no}</span>
                  </a>
                </li>
              ))}
            </ol>
            <ul className={s.legend} aria-label="Chú thích màu">
              {(["ok", "warn", "bad", "info", "none"] as MatrixStatus[]).map((st) => <li key={st}><i className={s[st]} />{st === "info" ? "Theo dõi / chưa phát sinh" : STATUS_TXT[st]}</li>)}
            </ul>
          </section>

          <section className={s.matrix} aria-label="Ma trận KPI theo bộ phận">
            <div className={s.mHead} aria-hidden="true">
              <span />
              {TIERS.map((t) => <span key={t.key}><b>{t.name}</b><small>{t.hint}</small></span>)}
            </div>
            {depts.map((d) => (
              <div key={d.key} className={s.mRow}>
                <div className={s.dept}><h2>{d.name}</h2><p>{d.who}</p></div>
                {TIERS.map((t) => {
                  const list = data.kpis.filter((k) => k.dept === d.key && k.tier === t.key);
                  return (
                    <div key={t.key} className={s.mCell}>
                      <span className={s.tierTag}>{t.name}</span>
                      {list.length ? list.map((k) => <Tile key={k.no} k={k} />) : <p className={s.gap}>Không có chỉ số ở tầng này</p>}
                    </div>
                  );
                })}
              </div>
            ))}
          </section>

          {!mine && <section className="panel">
            <header>
              <div>
                <h2>Từng cơ sở</h2>
                <p>Các chỉ số đo được ở cấp cơ sở. Xanh: đạt, vàng: cần chú ý, đỏ: vượt ngưỡng.</p>
              </div>
            </header>
            <div className="tbl-wrap">
              <table className="kpi-table">
                <thead>
                  <tr>
                    <th>Cơ sở</th>
                    {has("bgd") && <><th className="n">Lấp đầy</th><th className="n">CP buồng phòng / DT</th></>}
                    <th className="n">Review sạch 5★</th>
                    <th className="n">Review dưới 3★</th>
                    <th className="n">Checklist đủ ảnh</th>
                    <th className="n">Dọn trễ</th>
                    {has("nvdd") && <th className="n">Phút dọn / phòng</th>}
                    {has("ktbt") && <th className="n">Sự cố đang mở</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id}>
                      <td><Link href={`/kpi?month=${month}&p=${r.id}`}>{r.name}</Link></td>
                      {has("bgd") && cell(r.occupancy, (n) => `${num(n)}%`, (n) => (n >= OCCUPANCY_TARGET ? "ok" : n >= 80 ? "warn" : "bad"))}
                      {has("bgd") && cell(r.hkCostPct, (n) => `${num(n)}%`, (n) => (n <= HK_COST_OK ? "ok" : n <= HK_COST_MAX ? "warn" : "bad"))}
                      <td className={`n st-${r.cleanFive >= r.cleanFiveNeed ? "ok" : "warn"}`}>{r.cleanFive}<span className="s">cần {r.cleanFiveNeed}</span></td>
                      <td className={`n st-${r.lowReviews ? "bad" : "ok"}`}>{r.lowReviews}</td>
                      {cell(r.checklistPct, (n) => `${num(n)}%`, (n) => (n >= 100 ? "ok" : n >= 90 ? "warn" : "bad"))}
                      <td className={`n st-${r.late === 0 ? "ok" : r.late <= 2 ? "warn" : "bad"}`}>{r.late}</td>
                      {has("nvdd") && cell(r.cleanMinutes, String, (n) => (n <= CLEAN_MINUTES_OK ? "ok" : n <= 60 ? "warn" : "bad"))}
                      {has("ktbt") && <td className={`n st-${r.openIssues ? "warn" : "ok"}`}>{r.openIssues}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>}

          <section className={`panel ${s.notes}`}>
            <h2>Cách tính</h2>
            <ul>
              {mine && <li>Chỉ tính phòng bạn bấm hoàn thành, và phòng được giao cho bạn mà chưa xong. Phòng đạt chuẩn là phòng đủ ảnh nghiệm thu.</li>}
              {has("bgd") && <li>Lấp đầy chỉ tính đêm bán trên đêm mở bán; thuê giờ không tính vào lấp đầy nhưng có trong doanh thu.</li>}
              {has("bgd") && <li>Chi phí buồng phòng là các loại chi trực tiếp của cơ sở có tên chứa dọn dẹp, buồng phòng, giặt, nhu yếu phẩm, vật tư tiêu hao, amenities; tháng hạch toán là tháng chi tiền.</li>}
              <li>Dọn trễ: checklist xong sau giờ khách kế tiếp vào phòng, hoặc chưa xong khi khách đã đến.</li>
              <li>Đánh giá vệ sinh tính theo tháng khách trả phòng; cần 5 review sạch sẽ 5★ mỗi cơ sở mỗi tháng, quy theo số ngày đã qua, và không review nào dưới 3★.</li>
              {(mine || has("nvdd")) && <li>Thời gian dọn tính từ lúc tick hoặc chụp mục checklist đầu tiên đến lúc bấm xong, lấy trung vị. App bắt đầu ghi giờ bắt đầu từ bản này nên các tháng trước chưa có số.</li>}
              {(has("ktbt") || has("cskh")) && <li>Sự cố tái phát: cùng phòng, cùng loại sự cố lại được báo trong 30 ngày sau khi đóng.</li>}
              {sum.none > 0 && <li>Chỉ số &quot;Chưa có dữ liệu&quot; cần nguồn ngoài app (thứ hạng listing, đối soát chủ đầu tư, danh sách backup) và chưa được chấm.</li>}
            </ul>
          </section>
        </div>
      )}
    </>
  );
}
