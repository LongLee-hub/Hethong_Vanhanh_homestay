// Báo cáo công việc: màn làm việc hằng ngày theo vị trí (dọn dẹp, giám sát buồng phòng, CSKH, kỹ thuật).
// Vị trí đặt ở trang Tài khoản. Admin xem được mọi vị trí bằng ?v=. Quản lý xem tổng quan ở /bao-cao-cong-viec/tong-quan.
import Link from "next/link";
import { and, asc, inArray, isNull, or, gte } from "drizzle-orm";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { properties, rooms } from "@/lib/db/schema";
import { allowedPropertyIds, can, type SessionUser } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { ActionForm } from "@/components/ActionForm";
import { PhotoInput } from "@/components/PhotoInput";
import { requireUser } from "@/lib/server";
import { hmVN } from "@/lib/services/cleaning";
import {
  awaitingAcceptance, FATAL_ERRORS, INCIDENT_CATEGORY, INSPECTION_ITEMS, isPosition, listIncidents, listInspections, listTickets, myShiftReport,
  PASS_SCORE, POSITIONS, positionOf, recentCancellations, shiftSummary, spotCoverage, TICKET_CATEGORY, TICKET_CAUSE, techUsers,
  INCIDENT_TARGET_MIN, ROOM_CHANGE_MIN, type Position, type ShiftSummary,
} from "@/lib/services/work-reports";
import {
  acceptTicketAction, arriveTicketAction, closeTicketAction, incidentAction, inspectionAction, resolveIncidentAction, shiftReportAction, tagCancelAction, ticketAction,
} from "./actions";
import type { DB } from "@/lib/db";

type Prop = { id: string; name: string };
type Room = { id: string; name: string; propertyId: string };

async function propsAndRooms(db: DB, user: SessionUser, today: string) {
  const ids = await allowedPropertyIds(db, user);
  if (!ids.length) return { props: [] as Prop[], roomList: [] as Room[] };
  const [props, roomList] = await Promise.all([
    db.select({ id: properties.id, name: properties.name }).from(properties).where(inArray(properties.id, ids)).orderBy(asc(properties.name)),
    db.select({ id: rooms.id, name: rooms.name, propertyId: rooms.propertyId }).from(rooms)
      .where(and(inArray(rooms.propertyId, ids), or(isNull(rooms.closedOn), gte(rooms.closedOn, today)))).orderBy(asc(rooms.name)),
  ]);
  return { props, roomList };
}

/** Chọn cơ sở và phòng. Phòng ghi kèm tên cơ sở để chọn đúng khi một người phụ trách nhiều cơ sở. */
function PlacePicker({ props, roomList, idp, roomOptional = true }: { props: Prop[]; roomList: Room[]; idp: string; roomOptional?: boolean }) {
  const name = Object.fromEntries(props.map((p) => [p.id, p.name]));
  return (
    <>
      <label className="field"><span>Cơ sở</span>
        <select name="propertyId" id={`${idp}-prop`} required defaultValue={props.length === 1 ? props[0].id : ""}>
          {props.length > 1 && <option value="" disabled>Chọn cơ sở</option>}
          {props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="field"><span>Phòng{roomOptional ? " (nếu có)" : ""}</span>
        <select name="roomId" id={`${idp}-room`} defaultValue="" required={!roomOptional}>
          <option value="">{roomOptional ? "Khu chung, không gắn phòng" : "Chọn phòng"}</option>
          {roomList.map((r) => <option key={r.id} value={r.id}>{props.length > 1 ? `${name[r.propertyId]} · ${r.name}` : r.name}</option>)}
        </select>
      </label>
    </>
  );
}

function summaryLines(p: Position, s: ShiftSummary): string[] {
  if (p === "CLEANER") return [`${s.roomsDone ?? 0}/${s.roomsAssigned ?? 0} phòng được giao đã dọn xong`];
  if (p === "SUPERVISOR") return [`${s.inspections ?? 0} phiếu kiểm phòng, ${s.inspectionsPassed ?? 0} phiếu đạt`];
  if (p === "CSKH") return [`${s.incidents ?? 0} sự cố khách đã ghi, ${s.incidentsResolved ?? 0} đã xử lý xong`, `${s.cancelsTagged ?? 0} đơn hủy đã phân loại`];
  if (p === "TECH") return [`${s.ticketsClosed ?? 0} phiếu sửa chữa đã đóng`];
  return [];
}

async function ShiftReportPanel({ db, user, position, props }: { db: DB; user: SessionUser; position: Position; props: Prop[] }) {
  const [summary, mine] = await Promise.all([shiftSummary(db, user, position), myShiftReport(db, user)]);
  return (
    <section className="panel" id="cuoi-ca" aria-labelledby="h-cuoi-ca">
      <header>
        <h2 id="h-cuoi-ca">Báo cáo cuối ca</h2>
        {mine ? <span className="pill ok">Đã nộp lúc {hmVN(mine.submittedAt)}</span> : <span className="pill warn">Chưa nộp</span>}
      </header>
      <p className="small muted">App tự điền số liệu từ việc bạn đã bấm hôm nay:</p>
      <ul className="small">{summaryLines(position, summary).map((l) => <li key={l}>{l}</li>)}</ul>
      <ActionForm action={shiftReportAction} submit={mine ? "Nộp lại báo cáo" : "Nộp báo cáo cuối ca"} okText="Đã nộp">
        {props.length > 1 && (
          <label className="field full"><span>Cơ sở làm hôm nay (nếu có)</span>
            <select name="propertyId" id="sr-prop" defaultValue={mine?.propertyId ?? ""}>
              <option value="">Nhiều cơ sở, không ghi</option>
              {props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {position === "CSKH" && (
          <>
            <label className="field"><span>Phút phản hồi tin nhắn TB, ca ngày (8:00–17:00)</span><input type="number" min={0} inputMode="numeric" name="msgDay" id="sr-msgday" defaultValue={mine?.msgResponseDayMin ?? ""} /></label>
            <label className="field"><span>Phút phản hồi tin nhắn TB, ca đêm (17:00–8:00)</span><input type="number" min={0} inputMode="numeric" name="msgNight" id="sr-msgnight" defaultValue={mine?.msgResponseNightMin ?? ""} /></label>
          </>
        )}
        <label className="field full"><span>Việc chưa xong, lý do</span><textarea name="unfinished" id="sr-unfinished" rows={2} defaultValue={mine?.unfinished ?? ""} /></label>
        {(position === "CLEANER" || position === "SUPERVISOR") && (
          <>
            <label className="field full"><span>Vật tư, amenities sắp hết</span><textarea name="supplies" id="sr-supplies" rows={2} defaultValue={mine?.supplies ?? ""} /></label>
            <label className="field full"><span>Đồ khách để quên</span><textarea name="lostItems" id="sr-lost" rows={2} defaultValue={mine?.lostItems ?? ""} /></label>
          </>
        )}
        <label className="field full"><span>Bàn giao cho ca sau</span><textarea name="handover" id="sr-handover" rows={2} defaultValue={mine?.handover ?? ""} /></label>
      </ActionForm>
    </section>
  );
}

function InspectionForm({ idp, propertyId, roomId, taskId, kind, props, roomList }: {
  idp: string; propertyId?: string; roomId?: string | null; taskId?: string; kind: "ACCEPT" | "SPOT"; props?: Prop[]; roomList?: Room[];
}) {
  return (
    <ActionForm action={inspectionAction} submit={kind === "ACCEPT" ? "Lưu phiếu nghiệm thu" : "Lưu phiếu kiểm đột xuất"} okText="Đã lưu phiếu">
      <input type="hidden" name="kind" value={kind} />
      {taskId && <input type="hidden" name="taskId" value={taskId} />}
      {propertyId ? <><input type="hidden" name="propertyId" value={propertyId} />{roomId && <input type="hidden" name="roomId" value={roomId} />}</>
        : <PlacePicker props={props ?? []} roomList={roomList ?? []} idp={idp} roomOptional={false} />}
      {INSPECTION_ITEMS.map((it) => (
        <label key={it.key} className="field"><span>{it.label} (tối đa {it.max})</span>
          <input type="number" name={`score_${it.key}`} id={`${idp}-${it.key}`} min={0} max={it.max} defaultValue={it.max} inputMode="numeric" required />
        </label>
      ))}
      <fieldset className="field full">
        <legend className="small muted">Lỗi nghiêm trọng (có một lỗi là không đạt)</legend>
        <div className="chips">
          {Object.entries(FATAL_ERRORS).map(([k, label]) => (
            <label key={k} className="chip"><input type="checkbox" name="fatal" value={k} id={`${idp}-f-${k}`} /> {label}</label>
          ))}
        </div>
      </fieldset>
      <label className="field full"><span>Ghi chú cho người dọn</span><input type="text" name="note" id={`${idp}-note`} /></label>
      <div className="field full"><PhotoInput name="photo" label="Ảnh lỗi (nếu có)" camera /></div>
      <p className="hint full">Đạt khi tổng từ {PASS_SCORE} điểm trở lên và không có lỗi nghiêm trọng.</p>
    </ActionForm>
  );
}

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

async function SupervisorView({ db, user, props, roomList }: { db: DB; user: SessionUser; props: Prop[]; roomList: Room[] }) {
  const [waiting, coverage] = await Promise.all([awaitingAcceptance(db, user), spotCoverage(db, user)]);
  const left = coverage.filter((c) => !c.checked);
  return (
    <>
      <section className="panel" aria-labelledby="h-accept">
        <header><h2 id="h-accept">Phòng chờ nghiệm thu</h2><span className="small muted">{waiting.length} phòng</span></header>
        {waiting.length ? (
          <ul className="room-list">
            {waiting.map((w) => (
              <li key={w.id}>
                <details>
                  <summary className="room-row">
                    <b>{w.roomName ?? "Phòng"}</b><span className="small muted">{w.propertyName}, dọn xong {w.completedAt ? hmVN(w.completedAt) : ""}</span>
                    <span className="spacer" />{w.returned ? <span className="pill warn">Đã trả lại, kiểm lại</span> : <span className="pill">Chưa kiểm</span>}
                    <span className="chev" aria-hidden>›</span>
                  </summary>
                  <div className="room-actions"><InspectionForm idp={`acc-${w.id}`} kind="ACCEPT" propertyId={w.propertyId} roomId={w.roomId} taskId={w.id} /></div>
                </details>
              </li>
            ))}
          </ul>
        ) : <p className="small muted">Không có phòng nào chờ nghiệm thu.</p>}
      </section>
      <section className="panel" aria-labelledby="h-spot">
        <header><h2 id="h-spot">Kiểm đột xuất</h2><span className="small muted">Tuần này {coverage.length - left.length}/{coverage.length} cơ sở</span></header>
        {left.length > 0 && <p className="small">Cơ sở chưa kiểm tuần này: {left.map((c) => c.name).join(", ")}.</p>}
        <details>
          <summary className="btn sm">Mở phiếu kiểm đột xuất</summary>
          <InspectionForm idp="spot" kind="SPOT" props={props} roomList={roomList} />
        </details>
      </section>
    </>
  );
}

async function CskhView({ db, user, props, roomList }: { db: DB; user: SessionUser; props: Prop[]; roomList: Room[] }) {
  const [open, cancels] = await Promise.all([listIncidents(db, user, { openOnly: true }), recentCancellations(db, user)]);
  const untagged = cancels.filter((c) => !c.byWhom);
  return (
    <>
      <section className="panel" aria-labelledby="h-inc">
        <header><h2 id="h-inc">Sự cố khách đang mở</h2><span className="small muted">{open.length} sự cố</span></header>
        {open.length ? (
          <ul className="room-list">
            {open.map((i) => (
              <li key={i.id}>
                <details>
                  <summary className="room-row">
                    <b>{i.roomName ?? i.propertyName}</b><span className="small muted">{INCIDENT_CATEGORY[i.category] ?? i.category}: {i.description}</span>
                    <span className="spacer" />
                    <span className={`pill ${i.minutes > ROOM_CHANGE_MIN ? "bad" : i.minutes > INCIDENT_TARGET_MIN ? "warn" : ""}`}>{i.minutes} phút</span>
                    {i.ticketId && <span className="pill">Đã báo kỹ thuật</span>}
                    <span className="chev" aria-hidden>›</span>
                  </summary>
                  <div className="room-actions">
                    {i.minutes > ROOM_CHANGE_MIN && <p className="banner bad">Quá {ROOM_CHANGE_MIN} phút: đổi phòng cho khách nếu còn phòng trống.</p>}
                    <ActionForm action={resolveIncidentAction} submit="Đã xử lý xong" okText="Đã đóng sự cố">
                      <input type="hidden" name="id" value={i.id} />
                      <label className="field"><span>Giờ xử lý xong (để trống là bây giờ)</span><input type="time" name="resolvedAt" id={`res-${i.id}`} /></label>
                      <label className="field"><span>Đổi phòng cho khách</span><select name="roomChanged" id={`rc-${i.id}`} defaultValue="0"><option value="0">Không</option><option value="1">Có</option></select></label>
                      <label className="field full"><span>Đã làm gì</span><input type="text" name="note" id={`rn-${i.id}`} /></label>
                    </ActionForm>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : <p className="small muted">Không có sự cố nào đang mở.</p>}
        <details>
          <summary className="btn sm">Ghi sự cố mới</summary>
          <ActionForm action={incidentAction} submit="Ghi sự cố" okText="Đã ghi">
            <PlacePicker props={props} roomList={roomList} idp="inc" />
            <label className="field"><span>Loại sự cố</span>
              <select name="category" id="inc-cat" required defaultValue=""><option value="" disabled>Chọn loại</option>
                {Object.entries(INCIDENT_CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span>Giờ khách báo (để trống là bây giờ)</span><input type="time" name="reportedAt" id="inc-time" /></label>
            <label className="field full"><span>Mô tả ngắn</span><input type="text" name="description" id="inc-desc" required /></label>
            <label className="field full"><span>Ai xử lý</span>
              <select name="handler" id="inc-handler" defaultValue="SELF">
                <option value="SELF">Tôi tự xử lý (hướng dẫn khách)</option>
                <option value="TECH">Chuyển kỹ thuật (tạo phiếu sửa khẩn)</option>
                <option value="SUPERVISOR">Chuyển giám sát buồng phòng</option>
              </select>
            </label>
            <p className="hint full">Mục tiêu xử lý dưới {INCIDENT_TARGET_MIN} phút, quá {ROOM_CHANGE_MIN} phút thì đổi phòng.</p>
          </ActionForm>
        </details>
      </section>
      <section className="panel" aria-labelledby="h-cancel">
        <header><h2 id="h-cancel">Phân loại đơn hủy</h2><span className="small muted">{untagged.length} đơn chưa phân loại</span></header>
        {cancels.length ? (
          <ul className="room-list">
            {cancels.map((c) => (
              <li key={c.id} className="room-row">
                <b>{c.roomName}</b><span className="small muted">{c.propertyName} · {c.channel} · nhận phòng {D.formatDateVN(c.checkIn)}</span>
                <span className="spacer" />
                {c.byWhom ? <span className={`pill ${c.byWhom === "HOST" ? "bad" : ""}`}>{c.byWhom === "HOST" ? "Chủ nhà hủy" : "Khách hủy"}</span> : (
                  <ActionForm action={tagCancelAction} submit="Lưu" className="row" submitClass="btn sm">
                    <input type="hidden" name="bookingId" value={c.id} />
                    <select name="byWhom" id={`cb-${c.id}`} aria-label="Ai hủy" required defaultValue=""><option value="" disabled>Ai hủy?</option><option value="GUEST">Khách hủy</option><option value="HOST">Chủ nhà hủy</option></select>
                    <input type="text" name="reason" id={`cr-${c.id}`} placeholder="Lý do" aria-label="Lý do hủy" />
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="small muted">Không có đơn hủy nào trong 7 ngày qua và 30 ngày tới.</p>}
      </section>
    </>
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
          {position === "SUPERVISOR" && <SupervisorView db={db} user={user} props={props} roomList={roomList} />}
          {position === "CSKH" && <CskhView db={db} user={user} props={props} roomList={roomList} />}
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
