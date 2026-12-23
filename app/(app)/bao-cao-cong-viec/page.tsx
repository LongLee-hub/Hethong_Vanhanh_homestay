// Báo cáo công việc: màn làm việc hằng ngày theo vị trí (dọn dẹp, giám sát buồng phòng, CSKH, kỹ thuật).
// Vị trí đặt ở trang Tài khoản. Admin xem được mọi vị trí bằng ?v=. Quản lý xem tổng quan ở /bao-cao-cong-viec/tong-quan.
import Link from "next/link";
import { redirect } from "next/navigation";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { can, type SessionUser } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { ActionForm } from "@/components/ActionForm";
import { PhotoInput } from "@/components/PhotoInput";
import { requireUser } from "@/lib/server";
import { hmVN } from "@/lib/services/cleaning";
import {
  isPosition, listInspections, listTickets, POSITIONS, positionOf, TICKET_CATEGORY, TICKET_CAUSE, techUsers,
  type Position,
} from "@/lib/services/work-reports";
import {
  acceptTicketAction, arriveTicketAction, closeTicketAction, ticketAction,
} from "./actions";
import { IncidentPanel, PlacePicker, propsAndRooms, ShiftReportPanel, type Prop, type Room } from "./panels";
import type { DB } from "@/lib/db";

async function CleanerView({ db, user }: { db: DB; user: SessionUser }) {
  const today = D.todayVN();
  const insp = (await listInspections(db, user, { from: new Date(`${D.addDays(today, -6)}T00:00:00+07:00`), to: new Date(`${D.addDays(today, 1)}T00:00:00+07:00`) }))
    .filter((i) => i.kind === "ACCEPT");
  return (
    <section className="panel" aria-labelledby="h-cleaner">
      <header><h2 id="h-cleaner">Dọn phòng hôm nay</h2><Link className="btn primary sm" href="/don-dep">Mở Dọn dẹp</Link></header>
      <p className="small muted">Bạn làm checklist và chụp ảnh ở mục Dọn dẹp như mọi ngày. Ở đây xem kết quả nghiệm thu của giám sát trong 7 ngày qua, rồi nộp báo cáo cuối ca.</p>
      {insp.length ? (
        <ul className="room-list">
          {insp.slice(0, 15).map((i) => (
            <li key={i.id} className="room-row">
              <b>{i.roomName ?? "Khu chung"}</b><span className="small muted">{i.propertyName} · {hmVN(i.createdAt)} {D.formatDateVN(D.todayVN(i.createdAt))}</span>
              <span className="spacer" /><span className="small">{i.total} điểm</span>
              <span className={`pill ${i.passed ? "ok" : "bad"}`}>{i.passed ? "Đạt" : "Trả lại"}</span>
              {i.note && <span className="small full">{i.note}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="small muted">Chưa có phiếu nghiệm thu nào trong 7 ngày qua.</p>}
    </section>
  );
}

async function NewTicket({ db, props, roomList }: { db: DB; props: Prop[]; roomList: Room[] }) {
  const techs = await techUsers(db);
  return (
    <details>
      <summary className="btn sm">Tạo phiếu sửa chữa</summary>
      <ActionForm action={ticketAction} submit="Tạo phiếu" okText="Đã tạo phiếu">
        <PlacePicker props={props} roomList={roomList} idp="tk" />
        <label className="field"><span>Loại</span>
          <select name="category" id="tk-cat" defaultValue="OTHER">{Object.entries(TICKET_CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="field"><span>Mức độ</span><select name="urgent" id="tk-urgent" defaultValue="0"><option value="0">Thường</option><option value="1">Khẩn (có mặt trong 2 giờ)</option></select></label>
        <label className="field full"><span>Việc cần sửa</span><input type="text" name="title" id="tk-title" required /></label>
        {techs.length > 0 && (
          <label className="field full"><span>Giao cho</span>
            <select name="assigneeId" id="tk-assignee" defaultValue=""><option value="">Chưa giao, ai trong kỹ thuật cũng nhận được</option>{techs.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </label>
        )}
      </ActionForm>
    </details>
  );
}

async function TechView({ db, user, props, roomList }: { db: DB; user: SessionUser; props: Prop[]; roomList: Room[] }) {
  const list = await listTickets(db, user, { openOnly: true });
  return (
    <section className="panel" aria-labelledby="h-tech">
      <header><h2 id="h-tech">Phiếu sửa chữa đang mở</h2><span className="small muted">{list.length} phiếu</span></header>
      {list.length ? (
        <ul className="room-list">
          {list.map((t) => (
            <li key={t.id}>
              <details>
                <summary className="room-row">
                  <b>{t.roomName ?? "Khu chung"}</b><span className="small muted">{t.propertyName}: {t.title}</span>
                  <span className="spacer" />
                  {t.urgent && <span className="pill bad">Khẩn</span>}
                  {t.recurredFromId && <span className="pill warn">Tái phát</span>}
                  {t.arriveLeftMin !== null && <span className={`pill ${t.arriveLeftMin < 0 ? "bad" : "warn"}`}>{t.arriveLeftMin < 0 ? `Quá ${-t.arriveLeftMin} phút` : `Còn ${t.arriveLeftMin} phút`}</span>}
                  <span className="pill">{t.arrivedAt ? "Đang sửa" : t.acceptedAt ? "Đã nhận" : "Mới"}</span>
                  <span className="chev" aria-hidden>›</span>
                </summary>
                <div className="room-actions">
                  <p className="small muted">Báo lúc {hmVN(t.reportedAt)} {D.formatDateVN(D.todayVN(t.reportedAt))}{t.assigneeName ? `, giao ${t.assigneeName}` : ""}.</p>
                  {!t.acceptedAt && (
                    <ActionForm action={acceptTicketAction} submit="Nhận phiếu" className="row" submitClass="btn sm"><input type="hidden" name="id" value={t.id} /></ActionForm>
                  )}
                  {!t.arrivedAt && (
                    <ActionForm action={arriveTicketAction} submit="Đã có mặt tại phòng" okText="Đã ghi giờ có mặt">
                      <input type="hidden" name="id" value={t.id} />
                      <div className="field full"><PhotoInput name="photo" label="Ảnh tại phòng" camera required /></div>
                    </ActionForm>
                  )}
                  <ActionForm action={closeTicketAction} submit="Đóng phiếu" okText="Đã đóng phiếu">
                    <input type="hidden" name="id" value={t.id} />
                    <label className="field"><span>Nguyên nhân</span>
                      <select name="cause" id={`cause-${t.id}`} required defaultValue=""><option value="" disabled>Chọn nguyên nhân</option>{Object.entries(TICKET_CAUSE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    </label>
                    <label className="field"><span>Chi phí (đồng)</span><input type="number" min={0} step={1000} inputMode="numeric" name="cost" id={`cost-${t.id}`} defaultValue={0} /></label>
                    <label className="field full"><span>Đã làm gì</span><input type="text" name="fixNote" id={`fix-${t.id}`} required /></label>
                    <div className="field"><PhotoInput name="before" label="Ảnh trước khi sửa" camera /></div>
                    <div className="field"><PhotoInput name="after" label="Ảnh sau khi sửa" camera required /></div>
                    <div className="field"><PhotoInput name="invoice" label="Ảnh hoá đơn (bắt buộc khi có chi phí)" /></div>
                    <label className="field"><span>Cần quay lại</span><select name="needRevisit" id={`rv-${t.id}`} defaultValue="0"><option value="0">Không</option><option value="1">Có</option></select></label>
                    <p className="hint full">Có chi phí thì app tạo một khoản chi chờ duyệt ở mục Chi phí, kèm ảnh hoá đơn.</p>
                  </ActionForm>
                </div>
              </details>
            </li>
          ))}
        </ul>
      ) : <p className="small muted">Không có phiếu nào đang mở.</p>}
      <NewTicket db={db} props={props} roomList={roomList} />
    </section>
  );
}

export default async function WorkReportPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!can(user, "workTask") && !can(user, "assignTask")) return <NoAccess />;
  const sp = await searchParams;
  const db = getDb();
  const today = D.todayVN();
  const own = await positionOf(db, user.id);
  const manager = can(user, "assignTask");
  const position: Position | null = user.role === "ADMIN" && isPosition(sp.v) ? sp.v : (own ?? (manager ? "MANAGER" : null));
  if (position === "SUPERVISOR") redirect("/giam-sat"); // giám sát có màn làm việc riêng
  const { props, roomList } = await propsAndRooms(db, user, today);

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Báo cáo công việc</h1>
          <p className="small muted">{position ? POSITIONS[position] : "Chưa đặt vị trí"} · {D.formatDateVN(today)}</p>
        </div>
        <span className="spacer" />
        {manager && <Link className="btn primary" href="/bao-cao-cong-viec/tong-quan">KPI theo vị trí</Link>}
      </div>

      {user.role === "ADMIN" && position === "CSKH" && <p style={{ marginTop: 0 }}><Link className="btn sm" href="/cskh">Mở trang chính của CSKH</Link></p>}

      {user.role === "ADMIN" && (
        <nav className="chips" aria-label="Xem theo vị trí" style={{ marginBottom: 16 }}>
          {(Object.keys(POSITIONS) as Position[]).map((p) => <Link key={p} className="chip" aria-pressed={p === position} href={`/bao-cao-cong-viec?v=${p}`}>{POSITIONS[p]}</Link>)}
        </nav>
      )}

      {!position ? (
        <div className="empty">Tài khoản của bạn chưa được đặt vị trí công việc. Nhờ Admin chọn vai trò cho bạn ở trang Tài khoản (dọn dẹp, giám sát, CSKH hoặc kỹ thuật).</div>
      ) : !props.length ? (
        <div className="empty">Bạn chưa được giao cơ sở nào. Nhờ Admin giao cơ sở ở trang Tài khoản.</div>
      ) : (
        <div className="grid">
          {position === "CLEANER" && <CleanerView db={db} user={user} />}
          {position === "CSKH" && <IncidentPanel db={db} user={user} props={props} roomList={roomList} />}
          {position === "TECH" && <TechView db={db} user={user} props={props} roomList={roomList} />}
          {position === "MANAGER" && (
            <section className="panel" aria-labelledby="h-mgr">
              <header><h2 id="h-mgr">Quản lý</h2></header>
              <p className="small muted">Xem số liệu cả đội ở Tổng quan hiệu quả. Bạn vẫn tạo được phiếu sửa chữa ở đây.</p>
              <NewTicket db={db} props={props} roomList={roomList} />
            </section>
          )}
          {position !== "MANAGER" && <ShiftReportPanel db={db} user={user} position={position} props={props} />}
        </div>
      )}
    </>
  );
}
