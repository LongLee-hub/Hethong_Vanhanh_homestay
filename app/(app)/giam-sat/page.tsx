// Trang chính của giám sát buồng phòng: mọi phòng cần để ý ở các cơ sở được giao, xếp theo giờ khách vào.
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { hmVN, roomShort } from "@/lib/services/cleaning";
import { canSupervise, supervisorHome, type QueueItem } from "@/lib/services/supervisor";
import { SHIFT_CHECK_HOUR, shiftCheck } from "@/lib/services/supervisor-desk";
import { INCIDENT_CATEGORY, INCIDENT_TARGET_MIN, ROOM_CHANGE_MIN } from "@/lib/services/work-reports";
import { resolveIncidentAction } from "../bao-cao-cong-viec/actions";
import { leftText, SplitBar } from "./parts";

const DOW = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
const DO = { late: "Gọi người", todo: "Xem", doing: "Xem", wait: "Nghiệm thu", recheck: "Kiểm lại" } as const;
const hrefOf = (q: QueueItem) => (q.kind === "wait" || q.kind === "recheck" ? `/giam-sat/nghiem-thu/${q.taskId}` : `/giam-sat/goi/${q.taskId}`);

function Row({ q }: { q: QueueItem }) {
  return (
    <li>
      <Link className="gs-row" data-kind={q.kind} href={hrefOf(q)}>
        <span className="gs-time">{q.at ? <><b className="num">{hmVN(q.at)}</b><span>{leftText(q.minutes ?? 0)}</span></> : <span>Chưa có khách mới</span>}</span>
        <span className="gs-main"><b>{q.room} {q.propertyName}</b><span className="small">{q.hourly ? "Khách thuê theo giờ. " : ""}{q.line}</span></span>
        <span className="gs-do">{DO[q.kind]}</span>
      </Link>
    </li>
  );
}

export default async function SupervisorHome() {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const now = new Date();
  const today = D.todayVN(now);
  const [h, sc] = await Promise.all([supervisorHome(getDb(), user, now), shiftCheck(getDb(), user, now)]);
  const shiftOk = !sc.empty.length && !sc.unchecked;
  const t = h.totals;
  if (!h.properties.length) return <><div className="topbar"><h1>Việc của tôi</h1></div><div className="empty">Bạn chưa được giao cơ sở nào. Nhờ Admin giao cơ sở ở trang Tài khoản.</div></>;
  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="topbar gs-top">
        <div>
          <h1>Việc của tôi</h1>
          <p className="small muted">{DOW[new Date(`${today}T00:00:00Z`).getUTCDay()]} {D.formatDateVN(today)}, cập nhật {hmVN(now)}</p>
        </div>
        <div className="gs-progress">
          <p><b>{t.done} trên {t.total} phòng đã dọn xong</b><span className="muted">{t.accepted} đã duyệt</span></p>
          {t.total > 0 && <SplitBar s={t} label={`${t.accepted} phòng đã duyệt, ${t.waiting} chờ nghiệm thu, ${t.doing} đang dọn, ${t.todo} chưa dọn`} />}
          <ul className="gs-legend small muted"><li data-k="wait">{t.waiting} chờ nghiệm thu</li><li data-k="doing">{t.doing} đang dọn</li><li data-k="todo">{t.todo} chưa dọn</li></ul>
        </div>
      </div>

      <Link className="gs-shift" href="/giam-sat/vao-ca" data-tone={shiftOk ? "ok" : sc.afterHour ? "warn" : undefined}>
        <span className="gs-shift-main">
          <b>Vào ca: {sc.covered} trên {sc.properties.length} cơ sở có người</b>
          <span className="small">{shiftOk ? `Đã kiểm ảnh đủ ${sc.people} người` : [
            !sc.afterHour ? `Kiểm lúc ${SHIFT_CHECK_HOUR}:00` : "",
            sc.empty.length ? `Chưa ai vào ca: ${sc.empty.slice(0, 4).map((p) => p.name).join(", ")}${sc.empty.length > 4 ? ` và ${sc.empty.length - 4} cơ sở khác` : ""}` : "",
            sc.unchecked ? `${sc.unchecked} người chờ kiểm ảnh` : "",
          ].filter(Boolean).join(". ")}</span>
        </span>
        <span className="gs-shift-do">{shiftOk ? "Xem" : "Kiểm tra"}</span>
      </Link>

      {h.incidents.map((i) => (
        <section key={i.id} className="gs-incident" data-bad={i.minutes > INCIDENT_TARGET_MIN || undefined}>
          <p><b>{i.roomName ? `${roomShort(i.roomName)} ` : ""}{i.propertyName}: {i.description}</b>
            <span className="small">{INCIDENT_CATEGORY[i.category] ?? i.category}. Khách báo {i.minutes} phút trước, {i.minutes > ROOM_CHANGE_MIN ? `đã quá ${ROOM_CHANGE_MIN} phút, nên đổi phòng cho khách` : `cần xong trong ${INCIDENT_TARGET_MIN} phút`}</span></p>
          <ActionForm action={resolveIncidentAction} submit="Đã xử lý" className="row" submitClass="btn sm"><input type="hidden" name="id" value={i.id} /></ActionForm>
        </section>
      ))}

      <div className="gs-cols">
        <div className="gs-stack">
          <section className="panel gs-queue" aria-labelledby="h-queue">
            <header><h2 id="h-queue">Theo giờ khách vào</h2><span className="small muted">{h.queue.length} phòng</span></header>
            {h.queue.length ? <ul>{h.queue.map((q) => <Row key={q.taskId} q={q} />)}</ul> : <p className="gs-none muted">Không còn phòng nào đang chờ khách vào hôm nay.</p>}
          </section>
          {h.later.length > 0 && (
            <details className="panel gs-queue gs-later">
              <summary><span><b>{h.later.length} phòng khác chờ duyệt</b><span className="small muted">Chưa có khách mới, hoặc khách đã vào</span></span><span className="chev" aria-hidden>›</span></summary>
              <ul>{h.later.map((q) => <Row key={q.taskId} q={q} />)}</ul>
            </details>
          )}
        </div>

        <section className="panel gs-props" aria-labelledby="h-props">
          <header><h2 id="h-props">{h.properties.length} cơ sở</h2><span className="small muted">Tuần này đã kiểm đột xuất {h.spotDone}</span></header>
          <table>
            <thead><tr><th>Cơ sở</th><th>Đang trong ca</th><th className="n">Đã dọn</th><th className="n">Chờ duyệt</th><th>Kiểm đột xuất</th></tr></thead>
            <tbody>
              {h.properties.map((p) => (
                <tr key={p.id}>
                  <td><Link href={`/don-dep/phong?p=${p.id}`} data-late={p.late.length > 0 || undefined}><b>{p.name}</b></Link></td>
                  <td>{p.staff.join(", ") || <span className="muted">Chưa ai vào ca</span>}</td>
                  <td className="n">{p.done}/{p.total}</td>
                  <td className="n">{p.waiting ? <b>{p.waiting}</b> : 0}</td>
                  <td>{p.spotChecked ? <span className="muted">Đã kiểm</span> : <Link href={`/giam-sat/kiem/${p.id}`} aria-label={`Kiểm đột xuất ${p.name}`}>Kiểm</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
