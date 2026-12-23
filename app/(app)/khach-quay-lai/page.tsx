// Khách quay lại: bao nhiêu khách trở lại trong 30 ngày, trở lại mấy lần, và danh sách khách quen để CSKH mời lại.
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { NoAccess } from "@/components/NoAccess";
import { MonthNav } from "@/components/MonthNav";
import { requireUser } from "@/lib/server";
import { monthParam, visibleProperties } from "@/lib/queries";
import { canViewReturns, REGULAR_DAYS, returnsDashboard, type RegularRow } from "@/lib/services/guest-returns";
import { avgReturns, returnRate, type RentalGroup, type ReturnStats } from "@/lib/domain/guest-returns";

const LIST_LIMIT = 10;
/** Trước tháng này app chưa có đơn của đủ các cơ sở. */
const FULL_DATA_FROM = "2026-09";
const num = (n: number) => n.toLocaleString("vi-VN");
const pct = (n: number | null) => (n === null ? "—" : `${num(n)}%`);
const ml = (m: string) => `T${Number(m.slice(5))}`;

/** Thay đổi tỉ lệ so với tháng trước, tính bằng điểm %. */
function Delta({ cur, prev, vs }: { cur: number | null; prev: number | null; vs: string }) {
  if (cur === null || prev === null) return null;
  const d = Math.round((cur - prev) * 10) / 10;
  if (!d) return <span className="od-delta">Bằng {vs}</span>;
  return <span className={`od-delta ${d > 0 ? "up" : "down"}`}>{d > 0 ? "▲" : "▼"} {num(Math.abs(d))} điểm % so với {vs}</span>;
}

function GuestTable({ rows, all, moreHref, names, empty, monthLabel, byMonth, sortHref }: {
  rows: RegularRow[]; all: boolean; moreHref: string; names: Map<string, string>; empty: string;
  monthLabel: string; byMonth: boolean; sortHref: (byMonth: boolean) => string;
}) {
  if (!rows.length) return <p className="muted small">{empty}</p>;
  // Danh sách gốc đã xếp theo tổng lượt ở; sort giữ nguyên thứ tự đó khi số trong tháng bằng nhau
  const sorted = byMonth ? [...rows].sort((a, b) => b.inMonth - a.inMonth) : rows;
  const shown = all ? sorted : sorted.slice(0, LIST_LIMIT);
  const head = (label: string, on: boolean, m: boolean) => (
    <th className="n" aria-sort={on ? "descending" : undefined}><Link className="gr-sort" href={sortHref(m)} title={`Xếp theo ${label.toLowerCase()}`}>{label}{on ? " ▼" : ""}</Link></th>
  );
  return (
    <>
      <div className="tbl-wrap">
        <table className="od-table compact">
          <thead><tr><th>Khách</th>{head(monthLabel, byMonth, true)}{head("Tổng lượt", !byMonth, false)}<th className="gr-wide">Hay ở</th><th className="n">Lần cuối</th></tr></thead>
          <tbody>
            {shown.map((g) => (
              <tr key={g.guestId}>
                <td><Link href={`/khach-quay-lai/${encodeURIComponent(g.guestId)}`}><b>{g.name}</b><span className="s gr-narrow">Hay ở {names.get(g.favorite)}</span><span className="s gr-more">Xem số điện thoại</span></Link></td>
                <td className="n"><b>{g.inMonth}</b></td>
                <td className="n">{g.visits}</td>
                <td className="gr-wide">{names.get(g.favorite)}{g.lastProperty !== g.favorite && <span className="s">Gần nhất: {names.get(g.lastProperty)}</span>}</td>
                <td className="n">{D.formatDateVN(D.todayVN(new Date(g.lastOut)))}<span className="s">{g.daysSince ? `${g.daysSince} ngày trước` : "Hôm nay"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length < rows.length && <p className="small"><Link href={moreHref}>Xem tất cả {rows.length} khách</Link></p>}
    </>
  );
}

export default async function GuestReturnsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!canViewReturns(user)) return <NoAccess />;
  const sp = await searchParams;
  // Mặc định mở tháng trước: tháng này hầu như chưa khách nào đủ 30 ngày để tính
  const month = sp.month ? monthParam(sp.month) : D.prevMonth(monthParam(undefined));
  const db = getDb();
  const props = await visibleProperties(db, user);
  const prop = props.find((p) => p.id === sp.p) ?? null;
  const data = await returnsDashboard(db, user, month, prop?.id ?? null);
  const names = new Map(props.map((p) => [p.id, p.name]));
  const extra = prop ? `&p=${prop.id}` : "";
  const prevM = data.months[data.months.length - 2];
  const vs = ml(prevM);
  const cur = data.total[month];
  const prev = data.total[prevM];
  // Một cơ sở: chỉ số chính là quay lại đúng cơ sở đó. Nhiều cơ sở: quay lại bất kỳ cơ sở nào.
  const main = (s: ReturnStats) => (prop ? s.same : s.any);
  const m = main(cur);
  const other = prop ? cur.any : cur.same;
  const partial = m.guests < cur.total;
  const byMonth = sp.sort === "thang";
  const listHref = (o: { byMonth: boolean; all: boolean }) => `/khach-quay-lai?month=${month}${extra}${o.byMonth ? "&sort=thang" : ""}${o.all ? "&all=1" : ""}`;
  const moreHref = listHref({ byMonth, all: true });
  const listProps = { all: sp.all === "1", names, monthLabel: `Lượt ${ml(month)}`, byMonth };
  const sortTo = (anchor: string) => (m: boolean) => `${listHref({ byMonth: m, all: sp.all === "1" })}#${anchor}`;

  const rows = (prop ? [prop] : props)
    .map((p) => ({ p, s: data.byProperty[p.id].cur, pv: data.byProperty[p.id].prev }))
    .filter((r) => r.s.total)
    .sort((a, b) => (returnRate(b.s.same) ?? -1) - (returnRate(a.s.same) ?? -1));
  const maxRate = Math.max(1, ...rows.map((r) => returnRate(r.s.same) ?? 0));
  const trend = data.months.map((x) => ({ m: x, t: main(data.total[x]), partial: data.total[x].any.guests < data.total[x].total }));
  const trendMax = Math.max(1, ...trend.map((x) => returnRate(x.t) ?? 0));
  const rental = (Object.keys(cur.byRental) as RentalGroup[]).map((k) => ({ k, t: prop ? cur.byRental[k].same : cur.byRental[k].any }));
  const times: [string, number][] = [["1 lần", m.times[0]], ["2 lần", m.times[1]], ["Từ 3 lần", m.times[2]]];

  return (
    <>
      <div className="topbar">
        <h1>Khách quay lại</h1>
        <MonthNav month={month} path="/khach-quay-lai" extra={extra} />
        <p className="sub">
          Khách ở trong {D.formatMonthVN(month).toLowerCase()} có nhận phòng lại trong 30 ngày sau khi trả phòng hay không. Đơn cách nhau dưới 2 giờ tính là gia hạn.
        </p>
        <div className="chips" style={{ width: "100%" }}>
          <Link className="chip" aria-pressed={!prop} href={`/khach-quay-lai?month=${month}`}>Tất cả cơ sở</Link>
          {props.map((p) => (
            <Link key={p.id} className="chip" aria-pressed={prop?.id === p.id} href={`/khach-quay-lai?month=${month}&p=${p.id}`}>{p.name}</Link>
          ))}
        </div>
      </div>

      {!props.length ? (
        <div className="panel empty">Chưa có cơ sở nào trong phạm vi bạn được xem.</div>
      ) : (
        <>
          {partial && (
            <p className="gr-note" role="status">
              <b>Tạm tính.</b> {m.guests ? `Mới có ${num(m.guests)} trên ${num(cur.total)} khách trả phòng đủ 30 ngày; tỉ lệ chỉ tính trên ${num(m.guests)} khách này.` : `${num(cur.total)} khách của tháng này chưa ai trả phòng đủ 30 ngày, nên chưa có tỉ lệ. Bấm ‹ để xem tháng trước.`}
            </p>
          )}
          <div className="cards od-cards">
            <div className="stat">
              <span className="lbl">{prop ? `Quay lại ${prop.name}` : "Quay lại bất kỳ cơ sở nào"}</span>
              <span className="v">{pct(returnRate(m))}</span>
              <Delta cur={returnRate(m)} prev={returnRate(main(prev))} vs={vs} />
              <span className="s">{num(m.returned)} trên {num(m.guests)} khách</span>
            </div>
            <div className="stat">
              <span className="lbl">{prop ? "Quay lại bất kỳ cơ sở nào" : "Quay lại đúng cơ sở đã ở"}</span>
              <span className="v">{pct(returnRate(other))}</span>
              <Delta cur={returnRate(other)} prev={returnRate(prop ? prev.any : prev.same)} vs={vs} />
              <span className="s">{num(other.returned)} trên {num(other.guests)} khách</span>
            </div>
            <div className="stat">
              <span className="lbl">Số lần quay lại trung bình</span>
              <span className="v">{avgReturns(m) === null ? "—" : num(avgReturns(m)!)}</span>
              <span className="s">{num(m.returns)} lần, từ {num(m.returned)} khách có quay lại</span>
            </div>
            <div className="stat">
              <span className="lbl">Khách quen lâu chưa quay lại</span>
              <span className="v">{data.lapsed.length}</span>
              <span className="s">Tính đến hôm nay. <a href="#lau-chua-quay-lai">Xem danh sách</a></span>
            </div>
          </div>

          {!prop && (
            <section className="panel">
              <header><div><h2>So sánh các cơ sở</h2><p>Xếp theo tỉ lệ quay lại đúng cơ sở. Mũi tên là số điểm % so với {vs}.</p></div></header>
              <div className="tbl-wrap">
                <table className="od-table">
                  <thead>
                    <tr><th>Cơ sở</th><th>Về đúng cơ sở</th><th className="n">Về bất kỳ cơ sở</th><th className="n">Lần TB</th><th className="n">1 lần</th><th className="n">2 lần</th><th className="n">Từ 3 lần</th></tr>
                  </thead>
                  <tbody>
                    {rows.map(({ p, s, pv }) => {
                      const r = returnRate(s.same), rp = returnRate(pv.same);
                      const d = r !== null && rp !== null ? Math.round((r - rp) * 10) / 10 : 0;
                      return (
                        <tr key={p.id}>
                          <td><Link href={`/khach-quay-lai?month=${month}&p=${p.id}`}><b>{p.name}</b></Link><span className="s">{s.same.guests < s.total ? `${s.same.guests}/${s.total}` : s.total} khách{s.same.guests < 30 ? ", còn ít" : ""}</span></td>
                          <td className="od-barcell">
                            <span className="num"><b>{pct(r)}</b>{d !== 0 && <small className={d > 0 ? "up" : "down"}>{d > 0 ? "▲" : "▼"}{num(Math.abs(d))}</small>}</span>
                            <i style={{ width: `${((r ?? 0) / maxRate) * 100}%` }} />
                          </td>
                          <td className="n">{pct(returnRate(s.any))}</td>
                          <td className="n">{avgReturns(s.same) === null ? "—" : num(avgReturns(s.same)!)}</td>
                          {s.same.times.map((n, i) => <td key={i} className="n">{n}</td>)}
                        </tr>
                      );
                    })}
                    {!rows.length && <tr><td colSpan={7} className="muted small">Chưa có khách nào có mã khách trong tháng này.</td></tr>}
                  </tbody>
                </table>
              </div>
              <p className="muted small">Số lần trung bình và các cột 1, 2, 3 lần đếm lượt quay lại đúng cơ sở.</p>
            </section>
          )}

          <section className="panel od-trend-panel">
            <header><div><h2>Tỉ lệ quay lại {data.months.length} tháng</h2><p>{prop ? `Khách quay lại ${prop.name}.` : "Khách quay lại bất kỳ cơ sở nào."} Dòng dưới là số khách được tính.{trend.some((x) => x.partial) ? " Dấu * là tháng tạm tính." : ""}</p></div></header>
            <div className="od-trend" role="img" aria-label={trend.map((x) => `${ml(x.m)}: ${pct(returnRate(x.t))}`).join("; ")}>
              {trend.map((x) => (
                <div key={x.m} className={x.m === month ? "on" : ""}>
                  <span className="v num">{pct(returnRate(x.t))}</span>
                  <span className="col"><i style={{ height: `${((returnRate(x.t) ?? 0) / trendMax) * 100}%` }} /></span>
                  <span className="m">{ml(x.m)}{x.partial ? "*" : ""}</span>
                  <span className="s small muted num">{num(x.t.guests)}</span>
                </div>
              ))}
            </div>
            {data.months[0] < FULL_DATA_FROM && <p className="muted small od-days-note">Trước tháng 9/2026 app chưa có đơn của đủ các cơ sở, nên các tháng đó chỉ để tham khảo.</p>}
          </section>

          <div className="gr-pair">
            <section className="panel">
              <header><div><h2>Quay lại mấy lần</h2><p>{m.returned} khách có quay lại trong 30 ngày.</p></div></header>
              <Bars items={times} max={Math.max(1, ...m.times)} fmt={String} />
            </section>
            <section className="panel">
              <header><div><h2>Theo loại thuê</h2><p>Loại thuê của lượt ở đầu tiên trong tháng.</p></div></header>
              <Bars items={rental.map(({ k, t }) => [k, returnRate(t) ?? 0])} max={Math.max(1, ...rental.map(({ t }) => returnRate(t) ?? 0))} fmt={(_, i) => pct(returnRate(rental[i].t))} sub={(i) => `${rental[i].t.guests} khách`} />
            </section>
          </div>

          <div className="gr-pair">
            <section className="panel" id="lau-chua-quay-lai">
              <header><div><h2>Khách quen lâu chưa quay lại</h2><p>{data.lapsed.length} khách đã ở từ 3 lượt, quá 30 ngày chưa quay lại và chưa đặt lượt mới.</p></div></header>
              <GuestTable rows={data.lapsed} {...listProps} moreHref={`${moreHref}#lau-chua-quay-lai`} sortHref={sortTo("lau-chua-quay-lai")} empty="Không có khách quen nào vắng quá 30 ngày." />
            </section>
            <section className="panel" id="khach-quen">
              <header><div><h2>Khách quen đang quay lại đều</h2><p>{data.active.length} khách đã ở từ 3 lượt, lần cuối trong 30 ngày qua hoặc đã đặt lượt mới.</p></div></header>
              <GuestTable rows={data.active} {...listProps} moreHref={`${moreHref}#khach-quen`} sortHref={sortTo("khach-quen")} empty="Chưa có khách nào ở từ 3 lượt." />
            </section>
          </div>
          <p className="muted small">
            Cột "Lượt {ml(month)}" là số lượt ở trong {D.formatMonthVN(month).toLowerCase()}; đổi tháng ở đầu trang. Khách quen tính theo các lượt ở toàn chuỗi trong {REGULAR_DAYS} ngày gần nhất. Đơn Airbnb và đơn nhập tay không có mã khách nên không được tính. Khách dùng nhiều tài khoản Dayladau được đếm là nhiều người.
          </p>
        </>
      )}
    </>
  );
}

function Bars({ items, max, fmt, sub }: { items: [string, number][]; max: number; fmt: (n: number, i: number) => string; sub?: (i: number) => string }) {
  return (
    <ul className="od-bars gr-bars">
      {items.map(([k, v], i) => (
        <li key={k}>
          <span className="k">{k}{sub && <small>{sub(i)}</small>}</span>
          <span className="track"><i style={{ width: `${(v / max) * 100}%` }} /></span>
          <span className="v num">{fmt(v, i)}</span>
        </li>
      ))}
    </ul>
  );
}
