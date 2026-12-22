import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { can } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { monthParam } from "@/lib/queries";
import { MonthNav } from "@/components/MonthNav";
import { ActionForm } from "@/components/ActionForm";
import { CRITERIA, CRITERION_LABEL, HEALTH_LABEL, healthOf, monthlyReviewSummary, ratePct, WEAK_SCORE as WEAK, type MonthlyReviewSummary, type ReviewHealth, type ReviewItem, type ReviewStats } from "@/lib/services/reviews";
import { LOW_REVIEW_SCORE } from "@/lib/dayladau/reviews";
import { syncReviewsAction } from "./actions";
import css from "./reviews.module.css";

/** Điểm kiểu Việt Nam: 4,86. */
const sc = (n: number | null) => (n === null ? "–" : n.toFixed(2).replace(".", ","));

function Delta({ now, before }: { now: number | null; before: number | null }) {
  if (now === null || before === null) return null;
  const d = Math.round((now - before) * 100) / 100;
  if (d === 0) return <span className="muted">bằng tháng trước</span>;
  return <span className={d > 0 ? "pos" : "neg"}>{d > 0 ? "+" : "−"}{sc(Math.abs(d))} so với tháng trước</span>;
}

const money = (n: number) => (n ? D.formatVND(n) : "–");
const pctTxt = (n: number | null) => (n === null ? "–" : `${n.toFixed(1).replace(".", ",").replace(",0", "")}%`);
const dateTxt = (d: string | null) => (d ? D.formatDateVN(d).slice(0, 5) : "–");

type Prop = MonthlyReviewSummary["byProperty"][number];
type Metrics = Pick<Prop, "stats" | "stays" | "reviewRate" | "prevOverall" | "revenue" | "revenueKpi" | "kpiPct" | "bookings">;

const PILL: Record<ReviewHealth, string> = { BAD: "pill bad", WATCH: "pill warn", GOOD: "pill ok", NONE: "pill" };
function Health({ st }: { st: ReviewStats }) {
  const h = healthOf(st);
  return <span className={PILL[h]}>{HEALTH_LABEL[h]}</span>;
}

/** Các ô chỉ số, dùng chung cho dòng phòng và dòng tổng cơ sở. */
function MetricCells({ m, finance, kpi }: { m: Metrics; finance: boolean; kpi: boolean }) {
  const { stats: st } = m;
  const d = st.avg.overall !== null && m.prevOverall !== null ? Math.round((st.avg.overall - m.prevOverall) * 100) / 100 : null;
  return (
    <>
      <td><Health st={st} /></td>
      <td className="n">{m.stays ? <>{st.count}/{m.stays}<div className="small muted">{pctTxt(m.reviewRate)}</div></> : st.count || "–"}</td>
      <td className="n">{pctTxt(ratePct(st.fiveStar, st.count))}</td>
      <td className={`n ${st.low ? "neg" : ""}`}>{st.low || "–"}</td>
      {CRITERIA.map((c) => {
        const v = st.avg[c];
        return (
          <td key={c} className={`n ${v !== null && v < WEAK ? "neg" : ""}`}>
            {c === "overall" ? <b>{sc(v)}</b> : sc(v)}
            {c === "overall" && d !== null && d !== 0 && <div className={`small ${d > 0 ? "pos" : "neg"}`}>{d > 0 ? "+" : "−"}{sc(Math.abs(d))}</div>}
          </td>
        );
      })}
      {finance && <td className="n">{money(m.revenue)}</td>}
      {finance && kpi && <td className="n muted">{m.revenueKpi ? D.formatVND(m.revenueKpi) : "–"}</td>}
      {finance && kpi && <td className={`n ${m.kpiPct === null ? "muted" : m.kpiPct >= 100 ? "pos" : ""}`}>{pctTxt(m.kpiPct)}</td>}
      {finance && <td className="n">{m.bookings || "–"}</td>}
    </>
  );
}

function RoomTable({ p, finance }: { p: Prop; finance: boolean }) {
  // Cơ sở chưa đặt KPI doanh thu cho phòng nào thì bỏ hai cột KPI cho gọn
  const kpi = p.revenueKpi !== null;
  return (
    <div className="tbl-wrap">
      <table className={css.roomTbl}>
        <thead>
          <tr>
            <th>Phòng</th><th>Xếp loại</th><th className="n">Đánh giá / lượt khách</th><th className="n">% 5★</th><th className="n">Dưới {LOW_REVIEW_SCORE}★</th>
            {CRITERIA.map((c) => <th key={c} className="n">{CRITERION_LABEL[c]}</th>)}
            {finance && <th className="n">Doanh thu</th>}
            {finance && kpi && <><th className="n">KPI doanh thu</th><th className="n">% KPI</th></>}
            {finance && <th className="n">Số đơn</th>}
          </tr>
        </thead>
        <tbody>
          {p.rooms.map((r) => (
            <tr key={r.roomId ?? "none"}>
              <td className={css.nowrap}>{r.roomId ? r.roomName : <span className="muted">{r.roomName}</span>}</td>
              <MetricCells m={r} finance={finance} kpi={kpi} />
            </tr>
          ))}
          <tr className="total"><td className={css.nowrap}>Cả cơ sở</td><MetricCells m={p} finance={finance} kpi={kpi} /></tr>
        </tbody>
      </table>
    </div>
  );
}

function DetailTable({ items }: { items: ReviewItem[] }) {
  return (
    <div className="tbl-wrap">
      <table className={css.detailTbl}>
        <thead>
          <tr>
            <th>Phòng</th><th>Ngày đến</th><th>Ngày đi</th><th>Khách</th>
            {CRITERIA.map((c) => <th key={c} className="n">{CRITERION_LABEL[c]}</th>)}
            <th>Nhận xét</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} className={r.low ? css.lowRow : undefined}>
              <td className={css.nowrap}>{r.roomName ?? <span className="muted">{r.listingName ?? "Chưa gắn phòng"}</span>}</td>
              <td className={css.nowrap}>{dateTxt(r.checkIn)}</td>
              <td className={css.nowrap}>{dateTxt(r.checkOut ?? r.reviewDate)}</td>
              <td>{r.guestName ?? <span className="muted">Không rõ</span>}</td>
              {CRITERIA.map((c) => {
                const v = c === "overall" ? r.overall : r.scores[c];
                return <td key={c} className={`n ${v !== null && v < LOW_REVIEW_SCORE ? "neg" : ""}`}>{c === "overall" ? <b>{sc(v)}</b> : sc(v)}</td>;
              })}
              <td className={css.comment}>{r.content ?? <span className="muted">Không viết nhận xét</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Một cơ sở: chỉ số từng phòng rồi tới nhận xét của khách ở cơ sở đó. Bấm tiêu đề để mở. */
function PropertyBlock({ p, items, open, finance, taskLink }: { p: Prop; items: ReviewItem[]; open: boolean; finance: boolean; taskLink: boolean }) {
  return (
    <details className={`panel ${css.prop}`} open={open} id={`cs-${p.propertyId}`}>
      <summary className={css.propHead}>
        <span className="chev" aria-hidden="true">›</span>
        <h2>{p.name}</h2>
        <Health st={p.stats} />
        <span className={css.propFacts}>
          <span><b>{sc(p.stats.avg.overall)}</b>/5</span>
          <span>{p.stats.count} đánh giá</span>
          {p.stats.low > 0 && <span className="neg">{p.stats.low} dưới {LOW_REVIEW_SCORE}★</span>}
          <span>{p.rooms.filter((r) => r.roomId).length} phòng</span>
        </span>
      </summary>
      <div className={css.propBody}>
        <RoomTable p={p} finance={finance} />
        <h3 className={css.subHead}>Nhận xét của khách</h3>
        {items.length === 0 ? <p className="muted">Chưa có đánh giá nào trong tháng.</p>
          : finance ? <DetailTable items={items} />
          : <div className={css.list}>{items.map((r) => <ReviewCard key={r.id} r={r} taskLink={taskLink} />)}</div>}
      </div>
    </details>
  );
}

function PropertyChips({ s, month, active }: { s: MonthlyReviewSummary; month: string; active: string | null }) {
  if (s.byProperty.length < 2) return null;
  return (
    <nav className={`chips ${css.picker}`} aria-label="Chọn cơ sở">
      <Link className="chip" aria-pressed={!active} href={`/reviews?month=${month}`}>Tất cả cơ sở</Link>
      {s.byProperty.map((x) => <Link key={x.propertyId} className="chip" aria-pressed={active === x.propertyId} href={`/reviews?month=${month}&p=${x.propertyId}`}>{x.name} ({x.stats.count})</Link>)}
    </nav>
  );
}

function PropertyBlocks({ s, active, finance, taskLink }: { s: MonthlyReviewSummary; active: string | null; finance: boolean; taskLink: boolean }) {
  const shown = active ? s.byProperty.filter((p) => p.propertyId === active) : s.byProperty;
  return (
    <section id="theo-phong">
      <h2 className="section-title">Chỉ số từng phòng</h2>
      <p className={`small muted ${css.legend}`}>
        Đánh giá / lượt khách: số đánh giá trên số lượt khách đã trả phòng. Cần xử lý: có đánh giá dưới {LOW_REVIEW_SCORE}★. Cần chú ý: có tiêu chí dưới {sc(WEAK)}. Số nhỏ dưới điểm tổng thể là chênh lệch so với tháng trước.
        {finance ? " Doanh thu đã trừ hoa hồng OTA." : ""}
      </p>
      <div className={css.props}>
        {shown.map((p) => <PropertyBlock key={`${s.month}-${active ?? "all"}-${p.propertyId}`} p={p} items={s.items.filter((r) => r.propertyId === p.propertyId)} open={shown.length === 1} finance={finance} taskLink={taskLink} />)}
      </div>
    </section>
  );
}

function ReviewCard({ r, taskLink = true }: { r: ReviewItem; taskLink?: boolean }) {
  return (
    <article className={`${css.review} ${r.low ? css.low : ""}`}>
      <header className={css.reviewHead}>
        <span className={css.score} aria-label={`${r.overall ?? "chưa chấm"} sao`}>{r.overall === null ? "–" : `${sc(r.overall)}★`}</span>
        <div className={css.who}>
          <b>{r.guestName ?? "Khách không rõ tên"}</b>
          <span className="small muted">{r.propertyName}{r.roomName ? `, phòng ${r.roomName}` : r.listingName ? `, ${r.listingName}` : ""}. Trả phòng {D.formatDateVN(r.reviewDate)}</span>
        </div>
      </header>
      {r.low && taskLink && <Link className={`small ${css.taskLink}`} href="/tasks">Xem việc xử lý</Link>}
      {r.content ? <p className={css.text}>{r.content}</p> : <p className={`${css.text} muted`}>Khách chỉ chấm điểm, không viết nhận xét.</p>}
      <div className={css.sub}>
        {CRITERIA.slice(1).map((c) => {
          const v = r.scores[c as keyof typeof r.scores];
          return v === null ? null : <span key={c} className={v < LOW_REVIEW_SCORE ? "neg" : undefined}>{CRITERION_LABEL[c]} {sc(v)}</span>;
        })}
      </div>
    </article>
  );
}

/** Buồng phòng: đánh giá của cơ sở được giao, không có doanh thu. Thưởng 5★ và phạt dưới 4★ tính vào lương tháng. */
function StaffReviews({ s, month, p, taskLink }: { s: Awaited<ReturnType<typeof monthlyReviewSummary>>; month: string; p?: string; taskLink: boolean }) {
  const monthLow = D.formatMonthVN(month).toLowerCase();
  const showProp = p && s.byProperty.some((x) => x.propertyId === p) ? p : null;
  const st = s.byProperty.find((x) => x.propertyId === showProp)?.stats ?? s.total;
  return (
    <>
      <div className="topbar">
        <h1>Đánh giá khách</h1>
        <MonthNav month={month} path="/reviews" extra={showProp ? `&p=${showProp}` : ""} />
        <p className="sub">Đánh giá các cơ sở bạn được giao, tính vào tháng khách trả phòng. Mỗi đánh giá 5★ được thưởng, mỗi đánh giá dưới {LOW_REVIEW_SCORE}★ bị trừ vào lương tháng.</p>
      </div>
      <PropertyChips s={s} month={month} active={showProp} />
      <div className="cards">
        <div className="stat"><span className="lbl">Điểm trung bình</span><span className="v">{sc(st.avg.overall)}</span><span className="s">Sạch sẽ {sc(st.avg.cleanliness)}</span></div>
        <div className="stat"><span className="lbl">Đánh giá 5★</span><span className="v pos">{st.fiveStar}</span><span className="s">trên {st.count} đánh giá</span></div>
        <div className="stat"><span className="lbl">Dưới {LOW_REVIEW_SCORE}★</span><span className={`v ${st.low ? "neg" : ""}`}>{st.low}</span><span className="s">{st.low ? "Đọc nhận xét để rút kinh nghiệm" : "Chưa có đánh giá thấp"}</span></div>
      </div>
      {s.byProperty.length ? <PropertyBlocks s={s} active={showProp} finance={false} taskLink={taskLink} /> : <p className="muted">Chưa có đánh giá nào trong {monthLow}.</p>}
    </>
  );
}

export default async function Reviews({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!can(user, "viewReviews")) return <NoAccess />;
  const db = getDb();
  const month = monthParam(sp.month);
  const s = await monthlyReviewSummary(db, user, month);
  if (!can(user, "viewFinance")) return <StaffReviews s={s} month={month} p={sp.p} taskLink={user.role !== "HOUSEKEEPER"} />;
  const isAdmin = can(user, "admin");
  const monthLow = D.formatMonthVN(month).toLowerCase();
  const active = s.byProperty.find((p) => p.propertyId === sp.p) ?? null;
  const low = s.items.filter((r) => r.low && (!active || r.propertyId === active.propertyId));
  const st = active?.stats ?? s.total;
  const prevOverall = active ? active.prevOverall : s.prevTotal.avg.overall;
  // Xem tất cả: đặt sau phần theo cơ sở. Xem một cơ sở: đặt ngay trên bảng phòng.
  const lowPanel = low.length > 0 && (
            <section className="panel" style={{ marginBlock: 24 }}>
              <header><div><h2>Cần xử lý</h2><p>Đánh giá dưới {LOW_REVIEW_SCORE}★ trong {monthLow}. Mỗi đánh giá thấp mới tự tạo việc "Xử lý đánh giá" cho quản lý cơ sở, hạn 2 ngày.</p></div></header>
              <div className={css.list}>{low.map((r) => <ReviewCard key={r.id} r={r} />)}</div>
            </section>
          );

  return (
    <>
      <div className="topbar">
        <h1>Đánh giá khách</h1>
        <MonthNav month={month} path="/reviews" extra={active ? `&p=${active.propertyId}` : ""} />
        <p className="sub">
          Đánh giá lấy từ Dayladau mỗi sáng lúc 6:00 và tính vào tháng khách trả phòng.{" "}
          {s.inProgress ? `Số liệu ${monthLow} tính đến hết ngày ${D.formatDateVN(s.asOf)}, còn cập nhật đến cuối tháng.` : `Đã hết ${monthLow}, đánh giá viết muộn vẫn được cộng thêm khi về.`}
        </p>
        <div className={css.actions}>
          {s.total.count > 0 && <a className="btn sm" href={`/reviews/export?month=${month}`} download>Xuất Excel</a>}
          {isAdmin && <ActionForm action={syncReviewsAction} submit="Lấy đánh giá mới" submitClass="btn sm" className={css.syncForm} />}
        </div>
      </div>

      {s.total.count === 0 ? (
        <div className="panel empty">
          <p>Chưa có đánh giá nào cho {monthLow}.</p>
          {isAdmin && <p className="small muted">Nếu cơ sở đã có đánh giá trên Dayladau, bấm Lấy đánh giá mới. Đánh giá của listing chưa gắn phòng sẽ bị bỏ qua, gắn listing ở trang <Link href="/dayladau">Kết nối Dayladau</Link>.</p>}
        </div>
      ) : (
        <>
          <PropertyChips s={s} month={month} active={active?.propertyId ?? null} />
          <section className="hero">
            <div>
              <div className="row">
                <span className="cap">Điểm trung bình {active ? `${active.name} ` : ""}{monthLow}</span>
                {s.inProgress ? <span className="pill fc">Đang chạy</span> : <span className="pill ok">Đã hết tháng</span>}
              </div>
              <div className={`big ${css.bigScore}`}>{sc(st.avg.overall)}<span className={css.of}>/5</span></div>
              <p className="note">
                {st.count} đánh giá, {st.fiveStar} đánh giá 5★
                {st.low ? <>, <b className="neg">{st.low} đánh giá dưới {LOW_REVIEW_SCORE}★</b></> : null}.{" "}
                <Delta now={st.avg.overall} before={prevOverall} />
              </p>
            </div>
            <div className={css.bars} role="list" aria-label="Điểm từng tiêu chí">
              {CRITERIA.slice(1).map((c) => {
                const v = st.avg[c];
                return (
                  <div key={c} role="listitem" className={css.bar}>
                    <div className="kv"><span>{CRITERION_LABEL[c]}</span><b className={v !== null && v < WEAK ? "neg" : undefined}>{sc(v)}</b></div>
                    <div className="progress"><i style={{ width: `${v ? (v / 5) * 100 : 0}%`, background: v !== null && v < WEAK ? "var(--neg)" : undefined }} /></div>
                  </div>
                );
              })}
            </div>
          </section>

          {active && lowPanel}

          {!active && s.byProperty.length > 1 && (
          <section className="panel" style={{ marginBottom: 24 }}>
            <header><div><h2>So sánh các cơ sở</h2><p>Điểm trung bình từng tiêu chí. Ô đỏ là tiêu chí dưới {sc(WEAK)}. Bấm tên cơ sở để xem riêng.</p></div></header>
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Cơ sở</th><th className="n">Số đánh giá</th>
                    {CRITERIA.map((c) => <th key={c} className="n">{CRITERION_LABEL[c]}</th>)}
                    <th className="n">Dưới {LOW_REVIEW_SCORE}★</th>
                  </tr>
                </thead>
                <tbody>
                  {s.byProperty.map((p) => (
                    <tr key={p.propertyId}>
                      <td>
                        <Link href={`/reviews?month=${month}&p=${p.propertyId}`}>{p.name}</Link>
                        {p.prevOverall !== null && <div className="small"><Delta now={p.stats.avg.overall} before={p.prevOverall} /></div>}
                      </td>
                      <td className="n">{p.stats.count}</td>
                      {CRITERIA.map((c) => {
                        const v = p.stats.avg[c];
                        return <td key={c} className={`n ${v !== null && v < WEAK ? "neg" : ""}`}>{c === "overall" ? <b>{sc(v)}</b> : sc(v)}</td>;
                      })}
                      <td className={`n ${p.stats.low ? "neg" : ""}`}>{p.stats.low || "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          )}

          <PropertyBlocks s={s} active={active?.propertyId ?? null} finance taskLink />

          {!active && lowPanel}
        </>
      )}
    </>
  );
}
