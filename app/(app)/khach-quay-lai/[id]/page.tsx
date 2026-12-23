// Chi tiết một khách: số điện thoại để CSKH gọi mời lại, và lịch sử đặt phòng. Không hiện số tiền (CSKH không xem tiền).
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { canViewReturns, guestDetail } from "@/lib/services/guest-returns";
import { rentalGroup } from "@/lib/domain/guest-returns";

const when = (at: Date | null, day: string) => {
  if (!at) return D.formatDateVN(day);
  const t = new Date(at);
  return `${t.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" })} ${D.formatDateVN(D.todayVN(t))}`;
};

export default async function GuestPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canViewReturns(user)) return <NoAccess />;
  const g = await guestDetail(getDb(), user, decodeURIComponent((await params).id));
  const back = <Link className="clean-back" href="/khach-quay-lai">← Khách quay lại</Link>;
  if (!g) return <>{back}<div className="panel empty">Không tìm thấy khách này ở các cơ sở bạn được xem.</div></>;

  const ok = g.orders.filter((o) => o.status !== "CANCELLED");
  const count = new Map<string, number>();
  for (const o of ok) count.set(o.property, (count.get(o.property) ?? 0) + 1);
  const places = [...count].sort((a, b) => b[1] - a[1]);

  return (
    <>
      {back}
      <div className="topbar"><h1>{g.name}</h1></div>
      <section className="panel gr-contact">
        <div>
          <span className="lbl">Số điện thoại</span>
          <b className="gr-phone num">{g.phone?.local ?? "Chưa có"}</b>
          {g.phone && !g.phone.tel && <p className="muted small">Dayladau che số của khách này. Liên hệ khách qua tin nhắn trên Dayladau.</p>}
          {!g.phone && <p className="muted small">Đơn của khách không kèm số điện thoại.</p>}
        </div>
        {g.phone?.tel && <a className="btn primary" href={`tel:${g.phone.tel}`}>Gọi khách</a>}
      </section>
      <section className="panel od-trend-panel">
        <header><div><h2>Lịch sử đặt phòng</h2><p>{ok.length} đơn{g.orders.length > ok.length ? `, ${g.orders.length - ok.length} đơn hủy` : ""}. {places.map(([p, n]) => `${p} ${n}`).join(", ")}{places.length ? "." : ""}</p></div></header>
        <div className="tbl-wrap">
          <table className="od-table compact">
            <thead><tr><th>Nhận phòng</th><th>Trả phòng</th><th>Phòng</th><th>Loại thuê</th></tr></thead>
            <tbody>
              {g.orders.map((o) => (
                <tr key={o.id} className={o.status === "CANCELLED" ? "gr-cancelled" : ""}>
                  <td>{when(o.inAt, o.checkIn)}</td>
                  <td>{when(o.outAt, o.checkOut)}</td>
                  <td><b>{o.property}</b><span className="s">{o.room}</span></td>
                  <td>{rentalGroup(o.rentalType)}{o.status === "CANCELLED" && <span className="s neg">Đã hủy</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
