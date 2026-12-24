// Khối dùng chung giữa Báo cáo công việc và trang chính CSKH (/cskh): chọn cơ sở và phòng, sự cố khách, báo cáo cuối ca.
import { and, asc, gte, inArray, isNull, or } from "drizzle-orm";
import type { DB } from "@/lib/db";
import * as D from "@/lib/domain";
import { properties, rooms } from "@/lib/db/schema";
import { allowedPropertyIds, type SessionUser } from "@/lib/auth/access";
import { ActionForm } from "@/components/ActionForm";
import { hmVN } from "@/lib/services/cleaning";
import {
  INCIDENT_CATEGORY, INCIDENT_TARGET_MIN, listIncidents, listInspections, myShiftReport, ROOM_CHANGE_MIN, shiftSummary, type Position, type ShiftSummary,
} from "@/lib/services/work-reports";
import { incidentAction, resolveIncidentAction, shiftReportAction } from "./actions";

export type Prop = { id: string; name: string };
export type Room = { id: string; name: string; propertyId: string };

export async function propsAndRooms(db: DB, user: SessionUser, today: string) {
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
export function PlacePicker({ props, roomList, idp, roomOptional = true }: { props: Prop[]; roomList: Room[]; idp: string; roomOptional?: boolean }) {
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

/** Kết quả nghiệm thu của giám sát trong 7 ngày qua cho người dọn. */
export async function InspectionPanel({ db, user }: { db: DB; user: SessionUser }) {
  const today = D.todayVN();
  const insp = (await listInspections(db, user, { from: new Date(`${D.addDays(today, -6)}T00:00:00+07:00`), to: new Date(`${D.addDays(today, 1)}T00:00:00+07:00`) }))
    .filter((i) => i.kind === "ACCEPT");
  return (
    <section className="panel" aria-labelledby="h-insp">
      <header><h2 id="h-insp">Kết quả nghiệm thu 7 ngày qua</h2>{insp.length > 0 && <span className="small muted">{insp.length} phiếu</span>}</header>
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
      ) : <p className="small muted">Chưa có phiếu nghiệm thu nào.</p>}
    </section>
  );
}

function summaryLines(p: Position, s: ShiftSummary): string[] {
  if (p === "CLEANER") return [`${s.roomsDone ?? 0}/${s.roomsAssigned ?? 0} phòng được giao đã dọn xong`];
  if (p === "SUPERVISOR") return [`${s.inspections ?? 0} phiếu kiểm phòng, ${s.inspectionsPassed ?? 0} phiếu đạt`];
  if (p === "CSKH") return [`${s.incidents ?? 0} sự cố khách đã ghi, ${s.incidentsResolved ?? 0} đã xử lý xong`];
  if (p === "TECH") return [`${s.ticketsClosed ?? 0} phiếu sửa chữa đã đóng`];
  return [];
}

export async function ShiftReportPanel({ db, user, position, props, title = "Báo cáo cuối ca" }: { db: DB; user: SessionUser; position: Position; props: Prop[]; title?: string }) {
  const [summary, mine] = await Promise.all([shiftSummary(db, user, position), myShiftReport(db, user)]);
  return (
    <section className="panel" id="cuoi-ca" aria-labelledby="h-cuoi-ca">
      <header>
        <h2 id="h-cuoi-ca">{title}</h2>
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

export async function IncidentPanel({ db, user, props, roomList }: { db: DB; user: SessionUser; props: Prop[]; roomList: Room[] }) {
  const open = await listIncidents(db, user, { openOnly: true });
  return (
    <>
      <section className="panel" id="su-co" aria-labelledby="h-inc">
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
        <details id="ghi-su-co">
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
    </>
  );
}
