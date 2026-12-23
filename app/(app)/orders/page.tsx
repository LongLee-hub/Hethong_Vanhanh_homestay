import { homeOf } from "@/lib/auth/kinds";
import { redirect } from "next/navigation";
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { can } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { monthParam, visibleProperties } from "@/lib/queries";
import { MonthNav, vnd } from "@/components/MonthNav";
import { orderDashboard } from "@/lib/services/order-stats";
import { dailyRate, orderStats, pctChange, weekdayIndex, type OrderStats } from "@/lib/domain/orders";

/** Số tiền gọn: 925,3 tr, 1,15 tỷ, 450k. */
function short(n: number): string {
  const a = Math.abs(n);
  const s = n < 0 ? "−" : "";
  const dec = (x: number, d: number) => x.toFixed(d).replace(/\.?0+$/, "").replace(".", ",");
  if (a >= 1e9) return `${s}${dec(a / 1e9, 2)} tỷ`;
  if (a >= 1e6) return `${s}${dec(a / 1e6, 1)} tr`;
  if (a >= 1e3) return `${s}${Math.round(a / 1e3)}k`;
  return `${s}${a}`;
}
const num = (n: number) => String(n).replace(".", ",");
const pct = (n: number) => `${num(n)}%`;
const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const LEAD_LABEL: Record<string, string> = { "0–1": "0–1 ngày", "2–7": "2–7 ngày", "8–14": "8–14 ngày", "15–30": "15–30 ngày", ">30": "Trên 30 ngày" };
const CH_COLOR: Record<string, string> = { Airbnb: "var(--ch-airbnb)", "Booking.com": "var(--ch-booking)", Agoda: "var(--ch-agoda)", "Trực tiếp": "var(--ch-direct)" };
const chColor = (c: string) => CH_COLOR[c] ?? "var(--muted)";

/** Thay đổi so với tháng trước. points: chỉ số là tỷ lệ % thì so bằng điểm %. lowerIsBetter: tỷ lệ hủy. */
function Delta({ cur, prev, vs, lowerIsBetter, points }: { cur: number; prev: number; vs: string; lowerIsBetter?: boolean; points?: boolean }) {
  const d = points ? Math.round((cur - prev) * 10) / 10 : pctChange(cur, prev);
  if (d === null) return <span className="od-delta">{vs} chưa có đơn</span>;
  if (d === 0) return <span className="od-delta">Bằng {vs}</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return <span className={`od-delta ${good ? "up" : "down"}`}>{d > 0 ? "▲" : "▼"} {points ? `${num(Math.abs(d))} điểm %` : pct(Math.abs(d))} so với {vs}</span>;
}

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="stat">
      <span className="lbl">{label}</span>
      <span className="v">{value}</span>
      {children}
    </div>
  );
}

/** Thanh ngang có nhãn, dùng cho phân bố thứ trong tuần, đặt trước và cột so sánh. */
function Bars({ items, max, fmt = String, labelWidth = 40 }: { items: [string, number][]; max?: number; fmt?: (n: number) => string; labelWidth?: number }) {
  const top = max ?? Math.max(1, ...items.map(([, v]) => v));
  return (
    <ul className="od-bars" style={{ ["--od-k" as string]: `${labelWidth}px` }}>
      {items.map(([k, v]) => (
        <li key={k}>
          <span className="k">{k}</span>
          <span className="track"><i style={{ width: `${(v / top) * 100}%` }} /></span>
          <span className="v num">{fmt(v)}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function OrdersDashboard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (user.role === "MANAGER") redirect(homeOf(user)); // quản lý cơ sở không dùng trang này
  if (!can(user, "viewBookingAmounts")) return <NoAccess />;
  const sp = await searchParams;
  const month = monthParam(sp.month);
  const db = getDb();
  const props = await visibleProperties(db, user);
  const prop = props.find((p) => p.id === sp.p) ?? null;
  const data = await orderDashboard(db, user, month, prop?.id ?? null);
  const prevM = data.months[data.months.length - 2];
  const cur = data.total[month];
  const prev = data.total[prevM];
  const extra = prop ? `&p=${prop.id}` : "";
  const scopeProps = prop ? [prop] : props;
  const ml = (m: string) => `T${Number(m.slice(5))}`;
  const vs = ml(prevM);
  const today = D.todayVN();
  const rowsOf = (m: string, pid?: string) => data.all.filter((r) => D.monthOf(r.checkIn) === m && (!pid || r.propertyId === pid));
  const dr = dailyRate(rowsOf(month), month, today);
  const drPrev = dailyRate(rowsOf(prevM), prevM, today);
  const drOf = (pid: string, m = month) => dailyRate(rowsOf(m, pid), m, today);
  const rateText = (r: number | null) => (r === null ? "—" : num(r));
  const isCurrent = dr.days > 0 && dr.days < dr.daily.length;
  const dailyMax = Math.max(1, ...dr.daily);

  // Bảng so sánh cơ sở, xếp theo số đơn
  const rows = scopeProps
    .map((p) => ({ p, s: data.byProperty[p.id]?.[month], pv: data.byProperty[p.id]?.[prevM] }))
    .filter((r): r is { p: (typeof props)[number]; s: OrderStats; pv: OrderStats } => !!r.s)
    .sort((a, b) => b.s.orders - a.s.orders || b.s.value - a.s.value);
  const maxOrders = Math.max(1, ...rows.map((r) => r.s.orders));
  const maxAvg = Math.max(1, ...rows.map((r) => r.s.avgOrder));

  // Theo phòng khi đang xem một cơ sở
  const roomOrders = (roomId: string, m: string) => data.all.filter((o) => o.roomId === roomId && D.monthOf(o.checkIn) === m);
  const roomRows = prop
    ? prop.rooms
        .map((r) => {
          const mine = roomOrders(r.id, month);
          const prevRows = roomOrders(r.id, prevM);
          return {
            r,
            s: orderStats(mine),
            pv: orderStats(prevRows),
            d: dailyRate(mine, month, today),
            dp: dailyRate(prevRows, prevM, today),
            trend: data.months.map((m) => orderStats(roomOrders(r.id, m))),
          };
        })
        .filter((x) => x.s.orders || x.s.cancelled || x.trend.some((t) => t.orders) || !x.r.closedOn)
        .sort((a, b) => b.s.value - a.s.value || b.s.orders - a.s.orders)
    : [];
  const roomMaxOrders = Math.max(1, ...roomRows.map((x) => x.s.orders));
  const roomMaxDay = Math.max(1, ...roomRows.flatMap((x) => x.d.daily));
  const roomMaxTrend = Math.max(1, ...roomRows.flatMap((x) => x.trend.map((t) => t.orders)));
  const dayList = dr.daily.map((_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);

  const trendMax = Math.max(1, ...data.months.map((m) => data.total[m].orders));
  const leadTotal = Object.values(cur.leadBuckets).reduce((s, v) => s + v, 0);

  return (
    <>
      <div className="topbar">
        <h1>Phân tích đơn</h1>
        <MonthNav month={month} path="/orders" extra={extra} />
        <p className="sub">
          {prop ? prop.name : `${props.length} cơ sở`} · Đơn tính theo ngày nhận phòng trong {D.formatMonthVN(month).toLowerCase()}. Giá trị đơn là tiền host nhận sau hoa hồng kênh bán.
        </p>
        <div className="chips" style={{ width: "100%" }}>
          <Link className="chip" aria-pressed={!prop} href={`/orders?month=${month}`}>Tất cả cơ sở</Link>
          {props.map((p) => (
            <Link key={p.id} className="chip" aria-pressed={prop?.id === p.id} href={`/orders?month=${month}&p=${p.id}`}>{p.name}</Link>
          ))}
        </div>
      </div>

      {!props.length ? (
        <div className="panel empty">Chưa có cơ sở nào trong phạm vi bạn được xem.</div>
      ) : (
        <>
          <div className="cards od-cards">
            <Stat label="Số đơn" value={String(cur.orders)}>
              {isCurrent ? <span className="od-delta">Tháng đang chạy, so sánh ở số đơn / ngày</span> : <Delta cur={cur.orders} prev={prev.orders} vs={vs} />}
              <span className="s">{cur.nightlyOrders} đơn đêm · {cur.hourlyOrders} đơn giờ</span>
            </Stat>
            <Stat label="Số đơn trung bình / ngày" value={rateText(dr.rate)}>
              {dr.rate !== null && drPrev.rate !== null && <Delta cur={dr.rate} prev={drPrev.rate} vs={vs} />}
              <span className="s">{dr.rate === null ? "Tháng chưa bắt đầu" : `${dr.orders} đơn trong ${dr.days} ngày${isCurrent ? " đã qua" : ""}`}</span>
            </Stat>
            <Stat label="Giá trị trung bình / đơn" value={vnd(cur.avgOrder)}>
              <Delta cur={cur.avgOrder} prev={prev.avgOrder} vs={vs} />
              <span className="s">Tổng giá trị đơn {short(cur.value)}</span>
            </Stat>
            <Stat label="Giá trung bình / đêm" value={vnd(cur.adr)}>
              <Delta cur={cur.adr} prev={prev.adr} vs={vs} />
              <span className="s">Chỉ tính đơn thuê đêm{cur.hourlyOrders ? `; thuê giờ TB ${short(cur.avgHourly)}/lượt` : ""}</span>
            </Stat>
            <Stat label="Số đêm trung bình / đơn" value={num(cur.avgNights)}>
              <span className="s">{cur.nights} đêm từ {cur.nightlyOrders} đơn thuê đêm</span>
            </Stat>
            <Stat label="Tỷ lệ hủy" value={pct(cur.cancelRate)}>
              <Delta cur={cur.cancelRate} prev={prev.cancelRate} vs={vs} lowerIsBetter points />
              <span className="s">{cur.cancelled} đơn hủy{cur.cancelFees ? `, thu phí hủy ${short(cur.cancelFees)}` : ""}</span>
            </Stat>
            <Stat label="Đặt trước trung bình" value={cur.leadAvg === null ? "—" : `${num(cur.leadAvg)} ngày`}>
              <span className="s">Từ ngày đặt đến ngày nhận phòng</span>
            </Stat>
            <Stat label="Hoa hồng kênh bán" value={pct(cur.commissionRate)}>
              <span className="s">{short(cur.commission)} trên {short(cur.gross)} khách trả</span>
            </Stat>
          </div>

          {!prop && (
            <section className="panel">
              <header><div><h2>So sánh các cơ sở</h2><p>Bấm tên cơ sở để xem chi tiết. Mũi tên so với {vs}{isCurrent ? "; tháng đang chạy chỉ so số đơn / ngày" : ""}.</p></div></header>
              <div className="tbl-wrap">
                <table className="od-table">
                  <thead>
                    <tr>
                      <th>Cơ sở</th><th>Số đơn</th><th className="n">Đơn / ngày</th><th>Giá trị TB / đơn</th>
                      <th className="n">Giá TB / đêm</th><th className="n">Đêm TB / đơn</th><th className="n">Hủy</th>
                      <th className="n">Đặt trước</th><th className="n">Hoa hồng</th><th className="n">Tổng giá trị</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ p, s, pv }) => {
                      const d = isCurrent ? null : pctChange(s.orders, pv.orders);
                      return (
                        <tr key={p.id}>
                          <td><Link href={`/orders?month=${month}&p=${p.id}`}><b>{p.name}</b></Link><span className="s">{p.rooms.filter((r) => !r.closedOn).length} phòng</span></td>
                          <td className="od-barcell">
                            <span className="num"><b>{s.orders}</b>{d !== null && d !== 0 && <small className={d > 0 ? "up" : "down"}>{d > 0 ? "▲" : "▼"}{pct(Math.abs(d))}</small>}</span>
                            <i style={{ width: `${(s.orders / maxOrders) * 100}%` }} />
                          </td>
                          <td className="n">{(() => { const a = drOf(p.id), b = drOf(p.id, prevM); const d = a.rate !== null && b.rate ? pctChange(a.rate, b.rate) : null; return <><b>{rateText(a.rate)}</b>{d !== null && d !== 0 && <span className={`s ${d > 0 ? "pos" : "neg"}`}>{d > 0 ? "▲" : "▼"}{pct(Math.abs(d))}</span>}</>; })()}</td>
                          <td className="od-barcell alt">
                            <span className="num"><b>{short(s.avgOrder)}</b></span>
                            <i style={{ width: `${(s.avgOrder / maxAvg) * 100}%` }} />
                          </td>
                          <td className="n">{short(s.adr)}</td>
                          <td className="n">{num(s.avgNights)}</td>
                          <td className={`n ${s.cancelRate >= 15 ? "neg" : ""}`}>{pct(s.cancelRate)}</td>
                          <td className="n">{s.leadAvg === null ? "—" : `${num(s.leadAvg)} ng`}</td>
                          <td className="n">{pct(s.commissionRate)}</td>
                          <td className="n">{short(s.value)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>Tổng</td><td className="num">{cur.orders}</td><td className="n">{rateText(dr.rate)}</td><td className="num">{short(cur.avgOrder)}</td>
                      <td className="n">{short(cur.adr)}</td><td className="n">{num(cur.avgNights)}</td><td className="n">{pct(cur.cancelRate)}</td>
                      <td className="n">{cur.leadAvg === null ? "—" : `${num(cur.leadAvg)} ng`}</td><td className="n">{pct(cur.commissionRate)}</td><td className="n">{short(cur.value)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          )}

          {prop && (
            <>
              <section className="panel">
                <header><div><h2>Chỉ số từng phòng</h2><p>Xếp theo tổng giá trị đơn trong tháng. Mũi tên so với {vs}.</p></div></header>
                <div className="tbl-wrap">
                  <table className="od-table">
                    <thead>
                      <tr>
                        <th>Phòng</th><th>Số đơn</th><th className="n">Đơn / ngày</th><th className="n">Giá trị TB / đơn</th>
                        <th className="n">Giá TB / đêm</th><th className="n">Đêm TB / đơn</th><th className="n">Hủy</th>
                        <th className="n">Đặt trước</th><th>Kênh chính</th><th className="n">Tổng giá trị</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roomRows.map(({ r, s, pv, d, dp }) => {
                        const dOrders = isCurrent ? null : pctChange(s.orders, pv.orders);
                        const dRate = d.rate !== null && dp.rate ? pctChange(d.rate, dp.rate) : null;
                        const dAvg = pctChange(s.avgOrder, pv.avgOrder);
                        const arrow = (x: number | null) => x !== null && x !== 0 && <span className={`s ${x > 0 ? "pos" : "neg"}`}>{x > 0 ? "▲" : "▼"}{pct(Math.abs(x))}</span>;
                        const top = s.byChannel[0];
                        return (
                          <tr key={r.id}>
                            <td><b>{r.name}</b><span className="s">{r.closedOn ? "Đã đóng" : `${s.nightlyOrders} đêm · ${s.hourlyOrders} giờ`}</span></td>
                            <td className="od-barcell">
                              <span className="num"><b>{s.orders}</b>{dOrders !== null && dOrders !== 0 && <small className={dOrders > 0 ? "up" : "down"}>{dOrders > 0 ? "▲" : "▼"}{pct(Math.abs(dOrders))}</small>}</span>
                              <i style={{ width: `${(s.orders / roomMaxOrders) * 100}%` }} />
                            </td>
                            <td className="n"><b>{rateText(d.rate)}</b>{arrow(dRate)}</td>
                            <td className="n">{s.orders ? short(s.avgOrder) : "—"}{s.orders > 0 && pv.orders > 0 && arrow(dAvg)}</td>
                            <td className="n">{s.adr ? short(s.adr) : "—"}</td>
                            <td className="n">{s.nightlyOrders ? num(s.avgNights) : "—"}</td>
                            <td className={`n ${s.cancelRate >= 15 ? "neg" : ""}`}>{pct(s.cancelRate)}<span className="s">{s.cancelled} đơn</span></td>
                            <td className="n">{s.leadAvg === null ? "—" : `${num(s.leadAvg)} ng`}</td>
                            <td className="nowrap">{top ? <><span className="od-dot" style={{ background: chColor(top.channel) }} />{top.channel}<span className="s">{pct(Math.round((top.orders / s.orders) * 100))} số đơn</span></> : "—"}</td>
                            <td className="n"><b>{short(s.value)}</b><span className="s">{cur.value ? pct(Math.round((s.value / cur.value) * 1000) / 10) : "—"} cơ sở</span></td>
                          </tr>
                        );
                      })}
                      {!roomRows.length && <tr><td colSpan={10} className="muted small">Chưa có phòng nào.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="panel od-trend-panel">
                <header><div><h2>Đơn từng phòng theo ngày</h2><p>Mỗi ô là số đơn nhận phòng trong ngày; ô càng đậm càng nhiều đơn.{isCurrent ? " Ô có viền nét đứt là ngày tới, khách đã đặt trước." : ""}</p></div></header>
                <div className="tbl-wrap">
                  <table className="od-grid-tbl">
                    <thead>
                      <tr>
                        <th>Phòng</th>
                        {dayList.map((day, i) => <th key={day} className={`${weekdayIndex(day) >= 5 ? "wkend" : ""} ${day === today ? "today" : ""}`}>{i + 1}</th>)}
                        <th className="n">Tổng</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roomRows.map(({ r, d }) => (
                        <tr key={r.id}>
                          <th scope="row">{r.name}</th>
                          {d.daily.map((n, i) => (
                            <td key={i} className={`${dayList[i] > today ? "ahead" : ""} ${n / roomMaxDay > 0.45 ? "hi" : ""}`} title={`${r.name}, ${D.formatDateVN(dayList[i])}: ${n} đơn`}
                              style={n ? { ["--od-a" as string]: String(0.18 + 0.82 * (n / roomMaxDay)) } : undefined}>
                              {n ? <span>{n}</span> : null}
                            </td>
                          ))}
                          <td className="n"><b>{d.daily.reduce((a, b) => a + b, 0)}</b></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="panel od-trend-panel">
                <header><div><h2>Xu hướng từng phòng {data.months.length} tháng</h2><p>Số đơn mỗi tháng; dòng nhỏ là giá trị trung bình mỗi đơn.</p></div></header>
                <div className="tbl-wrap">
                  <table className="od-table od-room-trend">
                    <thead><tr><th>Phòng</th>{data.months.map((m) => <th key={m} className={`n ${m === month ? "on" : ""}`}>{ml(m)}</th>)}</tr></thead>
                    <tbody>
                      {roomRows.map(({ r, trend }) => (
                        <tr key={r.id}>
                          <td><b>{r.name}</b></td>
                          {trend.map((t, i) => (
                            <td key={data.months[i]} className={`n ${data.months[i] === month ? "on" : ""}`}>
                              <span className="od-mini"><i style={{ width: `${(t.orders / roomMaxTrend) * 100}%` }} /></span>
                              <b>{t.orders || "—"}</b>
                              {t.orders > 0 && <span className="s">{short(t.avgOrder)}</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          <section className="panel od-trend-panel">
            <header><div><h2>Số đơn theo từng ngày</h2><p>Đơn tính theo ngày nhận phòng.{isCurrent ? " Cột nhạt là những ngày tới, khách đã đặt trước." : ""} Thứ Bảy và Chủ nhật in đậm.</p></div></header>
            <div className="od-days" style={{ ["--od-n" as string]: dr.daily.length }} role="img" aria-label={dr.daily.map((n, i) => `ngày ${i + 1}: ${n} đơn`).join("; ")}>
              {dr.daily.map((n, i) => {
                const day = `${month}-${String(i + 1).padStart(2, "0")}`;
                const wd = weekdayIndex(day);
                return (
                  <div key={day} className={`${day > today ? "ahead" : ""} ${day === today ? "today" : ""} ${wd >= 5 ? "wkend" : ""}`} title={`${D.formatDateVN(day)}: ${n} đơn`}>
                    <span className="v num">{n || ""}</span>
                    <span className="col"><i style={{ height: `${(n / dailyMax) * 100}%` }} /></span>
                    <span className="d">{i + 1}</span>
                  </div>
                );
              })}
            </div>
            {dr.rate !== null && <p className="muted small od-days-note">Trung bình {rateText(dr.rate)} đơn mỗi ngày{drPrev.rate !== null ? `, ${vs} là ${rateText(drPrev.rate)}` : ""}.</p>}
          </section>

          <section className="panel od-trend-panel">
            <header><div><h2>Xu hướng {data.months.length} tháng</h2><p>Cột là số đơn; dòng dưới là giá trị trung bình mỗi đơn.</p></div></header>
            <div className="od-trend" role="img" aria-label={data.months.map((m) => `${ml(m)}: ${data.total[m].orders} đơn, TB ${short(data.total[m].avgOrder)}`).join("; ")}>
              {data.months.map((m) => {
                const s = data.total[m];
                return (
                  <div key={m} className={m === month ? "on" : ""}>
                    <span className="v num">{s.orders}</span>
                    <span className="col"><i style={{ height: `${(s.orders / trendMax) * 100}%` }} /></span>
                    <span className="m">{ml(m)}</span>
                    <span className="a num">{s.orders ? short(s.avgOrder) : "—"}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="od-grid">
            <section className="panel">
              <header><div><h2>Kênh bán</h2><p>Tỷ trọng số đơn trong tháng.</p></div></header>
              {cur.byChannel.length ? (
                <>
                  <div className="od-stack" role="img" aria-label={cur.byChannel.map((c) => `${c.channel} ${c.orders} đơn`).join(", ")}>
                    {cur.byChannel.map((c) => <i key={c.channel} style={{ flex: c.orders, background: chColor(c.channel) }} />)}
                  </div>
                  <div className="tbl-wrap"><table className="od-table compact">
                    <thead><tr><th>Kênh</th><th className="n">Đơn</th><th className="n">TB / đơn</th><th className="n">Hoa hồng</th></tr></thead>
                    <tbody>
                      {cur.byChannel.map((c) => (
                        <tr key={c.channel}>
                          <td className="nowrap"><span className="od-dot" style={{ background: chColor(c.channel) }} />{c.channel}</td>
                          <td className="n">{c.orders}<span className="s">{pct(Math.round((c.orders / cur.orders) * 100))}</span></td>
                          <td className="n">{short(Math.round(c.value / c.orders))}</td>
                          <td className="n">{c.gross ? pct(Math.round((c.commission / c.gross) * 1000) / 10) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table></div>
                </>
              ) : <p className="muted small">Chưa có đơn trong tháng.</p>}
            </section>

            <section className="panel">
              <header><div><h2>Ngày nhận phòng</h2><p>Số đơn theo thứ trong tuần.</p></div></header>
              <Bars items={WEEKDAYS.map((w, i) => [w, cur.byWeekday[i]])} labelWidth={28} />
            </section>

            <section className="panel">
              <header><div><h2>Khách đặt trước bao lâu</h2><p>{leadTotal ? `${leadTotal} đơn có ngày đặt.` : "Chưa có đơn nào có ngày đặt."}</p></div></header>
              <Bars items={Object.entries(cur.leadBuckets).map(([k, v]) => [LEAD_LABEL[k] ?? k, v])} labelWidth={92} />
            </section>
          </div>
        </>
      )}
    </>
  );
}
