// Chăm sóc listing: phòng lâu không có đơn, nhiều đêm trống, điểm thấp; và ghi listing có ở trang 1 kết quả tìm kiếm không (mỗi tuần).
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { ActionForm } from "@/components/ActionForm";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { canSupervise } from "@/lib/services/supervisor";
import { EMPTY_NIGHTS, listingCare, LOOK_BACK_NIGHTS, MIN_REVIEWS, NO_ORDER_DAYS, REVIEW_DAYS, type ListingRow } from "@/lib/services/supervisor-desk";
import { WEAK_SCORE } from "@/lib/services/reviews";
import { saveRanksAction } from "../actions";

const vn = (n: number) => n.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const orderText = (r: ListingRow) => (r.sinceOrder === null ? "Chưa có đơn trong 60 ngày" : r.sinceOrder === 0 ? "Có đơn mới hôm nay" : `${r.sinceOrder} ngày chưa có đơn mới`);
/** Việc nên làm theo dấu hiệu của listing. */
const advice = (r: ListingRow) => [
  r.flags.includes("order") && "Mở listing xem có bị ẩn hoặc khóa lịch không, rồi so giá với phòng cùng khu",
  r.flags.includes("empty") && !r.flags.includes("order") && "So giá và ảnh bìa với phòng cùng khu, báo CSKH giảm giá sát ngày",
  r.flags.includes("score") && (r.weakest ? `Khách chấm thấp nhất ở ${r.weakest.label.toLowerCase()} (${vn(r.weakest.score)}), xem lại nhận xét` : "Xem lại nhận xét của khách"),
].filter(Boolean).join(". ");

export default async function Listings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const sp = await searchParams;
  const rankTab = sp.x === "thu-hang";
  const v = await listingCare(getDb(), user, sp.p || null);
  const pid = v.props.some((p) => p.id === sp.p) ? sp.p : "";
  const care = v.rows.filter((r) => r.flags.length);
  const ranked = v.rows.filter((r) => r.top !== null);
  const top = ranked.filter((r) => r.top).length;
  const href = (x: boolean) => { const q = new URLSearchParams(); if (pid) q.set("p", pid); if (x) q.set("x", "thu-hang"); return `/giam-sat/listing${q.size ? `?${q}` : ""}`; };
  const groups = v.props.map((p) => ({ p, rows: v.rows.filter((r) => r.propertyId === p.id).sort((a, b) => a.room.localeCompare(b.room, "vi", { numeric: true })) })).filter((g) => g.rows.length);
  return (
    <div className="gs-narrow gs-stack">
      <div className="topbar" style={{ paddingBottom: 0 }}><div><h1>Chăm sóc listing</h1><p className="small muted">{care.length} trên {v.rows.length} listing cần xem lại. Tuần này đã kiểm thứ hạng {ranked.length}</p></div></div>
      <nav className="chips gs-filter" aria-label="Chọn việc" style={{ marginBottom: 0 }}>
        <Link className="chip" aria-pressed={!rankTab} href={href(false)}>Cần xem lại {care.length}</Link>
        <Link className="chip" aria-pressed={rankTab} href={href(true)}>Thứ hạng tuần này {ranked.length}/{v.rows.length}</Link>
      </nav>
      {v.props.length > 1 && (
        <form className="gs-pick" method="get">
          {rankTab && <input type="hidden" name="x" value="thu-hang" />}
          <label className="field"><span>Cơ sở</span><select name="p" id="lst-p" defaultValue={pid}><option value="">Tất cả cơ sở</option>{v.props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <button className="btn">Lọc</button>
        </form>
      )}

      {!rankTab && (
        <>
          {care.length ? (
            <ul className="panel gs-listings">
              {care.map((r) => (
                <li key={r.roomId}>
                  <b>{r.room} {r.propertyName}</b>
                  <ul className="gs-signs">
                    <li data-bad={r.flags.includes("order") || undefined}>{orderText(r)}</li>
                    <li data-bad={r.flags.includes("empty") || undefined}>Trống {r.emptyNights}/{LOOK_BACK_NIGHTS} đêm qua</li>
                    <li data-bad={r.flags.includes("score") || undefined}>{r.score === null ? "Chưa có đánh giá" : `Điểm ${vn(r.score)} (${r.reviews} đánh giá)`}</li>
                    {r.top !== null && <li data-bad={!r.top || undefined}>{r.top ? "Ở trang 1" : "Không ở trang 1"}</li>}
                  </ul>
                  <p className="small">{advice(r)}.</p>
                </li>
              ))}
            </ul>
          ) : <div className="empty">{v.rows.length ? "Không có listing nào cần xem lại." : "Chưa có phòng nào ở cơ sở của bạn."}</div>}
          <p className="small muted">Listing vào danh sách khi có một trong các dấu hiệu: {NO_ORDER_DAYS} ngày không có đơn mới, trống từ {EMPTY_NIGHTS} trong {LOOK_BACK_NIGHTS} đêm vừa qua, điểm {REVIEW_DAYS} ngày dưới {vn(WEAK_SCORE)} với ít nhất {MIN_REVIEWS} đánh giá.</p>
        </>
      )}

      {rankTab && (
        <>
          <p className="small muted" style={{ margin: 0 }}>Tuần từ {D.formatDateVN(v.week)}. Tìm phòng theo khu vực trên trang OTA bằng cửa sổ ẩn danh, rồi ghi listing có nằm ở trang 1 không. Kết quả vào chỉ số 4 của Bảng KPI, mục tiêu 80% ở trang 1.{ranked.length ? ` Hiện có ${top}/${ranked.length} listing ở trang 1.` : ""}</p>
          {groups.map(({ p, rows }) => (
            <section key={p.id} className="panel gs-ranks" aria-labelledby={`h-${p.id}`}>
              <header><h2 id={`h-${p.id}`}>{p.name}</h2><span className="small muted">Đã kiểm {rows.filter((r) => r.top !== null).length}/{rows.length}</span></header>
              <ActionForm action={saveRanksAction} submit={`Lưu ${p.name}`} className="gs-rank-form" submitClass="btn">
                {rows.map((r) => (
                  <fieldset key={r.roomId}>
                    <legend>{r.room}{r.lastTop !== null && <span className="small muted"> Tuần trước {r.lastTop ? "ở" : "không ở"} trang 1</span>}</legend>
                    <label className="chip"><input type="radio" className="sr-only" name={`top_${r.roomId}`} value="1" defaultChecked={r.top === true} />Trang 1</label>
                    <label className="chip"><input type="radio" className="sr-only" name={`top_${r.roomId}`} value="0" defaultChecked={r.top === false} />Không</label>
                  </fieldset>
                ))}
              </ActionForm>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
