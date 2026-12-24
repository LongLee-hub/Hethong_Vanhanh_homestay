import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import * as D from "@/lib/domain";
import { properties, users } from "@/lib/db/schema";
import { getDb } from "@/lib/db";
import { can } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { attendanceForMonth } from "@/lib/services/tasks";
import { SHIFT_LABEL, type Shift } from "@/lib/services/payroll";
import { isCleaner, isCskh } from "@/lib/auth/kinds";
import { cskhShiftDraft, openCskhShift } from "@/lib/services/cskh-shift";
import { cleanerShiftDraft } from "@/lib/services/cleaner-shift";
import { myShiftReport } from "@/lib/services/work-reports";
import { CleanerReportFields, ShiftReportFields } from "@/components/ShiftReportFields";
import { monthParam, visibleProperties } from "@/lib/queries";
import { photoHref } from "@/lib/storage";
import { MonthNav } from "@/components/MonthNav";
import { ActionForm } from "@/components/ActionForm";
import { CameraStamp } from "@/components/CameraStamp";
import { clockAction } from "../actions";
import { InspectionPanel } from "../bao-cao-cong-viec/panels";

const hm = (d: Date | null) => (d ? new Date(d.getTime() + 7 * 3600_000).toISOString().slice(11, 16) : "—");
/** Ảnh và vị trí của một lần chụp chấm công (vào ca hoặc kết thúc ca). */
function Proof({ photo, lat, lng, acc, address }: { photo: string | null; lat: number | null; lng: number | null; acc: number | null; address: string | null }) {
  if (!photo && (lat === null || lng === null)) return <span className="muted">—</span>;
  return (
    <span style={{ display: "inline-flex", gap: 10, flexWrap: "wrap", maxWidth: 280 }}>
      {address && <span className="small" style={{ flexBasis: "100%" }}>{address}</span>}
      {photo ? <a href={photoHref(photo)} target="_blank" rel="noreferrer">Xem ảnh</a> : <span className="muted">Không ảnh</span>}
      {lat !== null && lng !== null
        ? <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer">Bản đồ{acc ? ` (±${acc} m)` : ""}</a>
        : <span className="muted">Không vị trí</span>}
    </span>
  );
}

const SHIFTS: Shift[] = ["MORNING", "EVENING", "OVERTIME"];
const SHIFT_HINT: Record<Shift, string> = { MORNING: "Tính 1 công sáng", EVENING: "Tính 1 công tối", OVERTIME: "Tính theo lần" };

export default async function Attendance({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!can(user, "clock") && !can(user, "viewAllAttendance")) return <NoAccess />;
  const sp = await searchParams;
  const month = monthParam(sp.month);
  const db = getDb();
  const props = await visibleProperties(db, user);
  const rows = await attendanceForMonth(db, user, month);
  const ids = [...new Set(rows.map((r) => r.userId))];
  const names = Object.fromEntries((ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : []).map((u) => [u.id, u.name]));
  const today = D.todayVN();
  // Buồng phòng vào ca hỗ trợ được ở cơ sở khác đang hoạt động (sang dọn giúp)
  const others = user.role === "HOUSEKEEPER"
    ? await db.select({ id: properties.id, name: properties.name, address: properties.address }).from(properties)
      .where(and(eq(properties.active, true), props.length ? notInArray(properties.id, props.map((p) => p.id)) : undefined)).orderBy(asc(properties.name))
    : [];
  const mineToday = rows.filter((r) => r.userId === user.id && r.date === today).sort((a, b) => a.checkInAt.getTime() - b.checkInAt.getTime());
  // CSKH: ca tối vào từ hôm qua vẫn kết thúc được sau nửa đêm, và phải ghi báo cáo cuối ca
  const cskh = isCskh(user);
  const open = cskh ? await openCskhShift(db, user) : mineToday.find((r) => !r.checkOutAt);
  const draft = cskh && open ? await cskhShiftDraft(db, user, open) : null;
  // Dọn dẹp: ghi báo cáo ngay trong form kết thúc ca, các ô đều không bắt buộc
  const cleaner = isCleaner(user);
  const cleanDraft = cleaner && open ? await cleanerShiftDraft(db, user, open.date) : null;
  const filed = (cskh || cleaner) && !open ? (await myShiftReport(db, user, today)) ?? (await myShiftReport(db, user, D.addDays(today, -1))) : null;
  const freeShifts = SHIFTS.filter((s) => !mineToday.some((r) => r.shift === s));
  const mine = rows.filter((r) => r.userId === user.id);
  const count = (s: Shift) => mine.filter((r) => r.shift === s).length;
  const filterUser = sp.u && ids.includes(sp.u) ? sp.u : null;
  const listed = (filterUser ? rows.filter((r) => r.userId === filterUser) : rows).sort((a, b) => b.date.localeCompare(a.date) || b.checkInAt.getTime() - a.checkInAt.getTime());

  return (
    <>
      <div className="topbar"><h1>Chấm công</h1><MonthNav month={month} path="/attendance" /></div>

      {can(user, "clock") && (
        <section className="panel" style={{ marginBottom: 16 }}>
          <header>
            <div>
              <h2>{user.name}, {D.formatDateVN(today)}</h2>
              <p>{mineToday.length ? mineToday.map((r) => `${SHIFT_LABEL[r.shift]}${r.support ? " (hỗ trợ)" : ""} vào ${hm(r.checkInAt)}${r.checkOutAt ? `, ra ${hm(r.checkOutAt)}` : ""}`).join(". ") : open ? `${SHIFT_LABEL[open.shift]} vào ${hm(open.checkInAt)} ngày ${D.formatDateVN(open.date).slice(0, 5)}` : "Hôm nay chưa vào ca nào."}</p>
            </div>
            {open ? <span className="pill fc">Đang trong {SHIFT_LABEL[open.shift].toLowerCase()}</span> : <span className="pill">Chưa vào ca</span>}
          </header>

          {open ? (
            <ActionForm action={clockAction} submit={`${draft || cleanDraft ? "Nộp báo cáo và kết thúc" : "Kết thúc"} ${SHIFT_LABEL[open.shift].toLowerCase()}`} okText="Đã kết thúc ca">
              <input type="hidden" name="action" value="out" />
              <input type="hidden" name="attendanceId" value={open.id} />
              {draft && (
                <div className="full kc-report">
                  <h3>Báo cáo cuối ca</h3>
                  <p className="small muted">Từ {hm(draft.window.from)} {D.formatDateVN(open.date).slice(0, 5)} đến giờ: {draft.summary.incidents ?? 0} sự cố khách đã ghi, {draft.summary.incidentsResolved ?? 0} đã xử lý xong.{draft.report ? " Ngày này đã có báo cáo của ca trước, viết thêm vào phần dưới." : ""}</p>
                </div>
              )}
              {draft && (
                <ShiftReportFields
                  key={open.id}
                  ask={{ day: open.shift !== "EVENING", night: open.shift !== "MORNING" }}
                  initial={{ msgDay: String(draft.report?.msgResponseDayMin ?? ""), msgNight: String(draft.report?.msgResponseNightMin ?? ""), unfinished: draft.report?.unfinished ?? "", handover: draft.report?.handover ?? "" }}
                />
              )}
              {cleanDraft && (
                <div className="full kc-report">
                  <h3>Báo cáo cuối ca</h3>
                  <p className="small muted">Hôm nay bạn đã dọn xong {cleanDraft.summary.roomsDone ?? 0} phòng (app tự đếm). Ô nào không có gì thì để trống.{cleanDraft.report ? " Hôm nay đã có báo cáo của ca trước, viết thêm vào phần dưới." : ""}</p>
                </div>
              )}
              {cleanDraft && (
                <CleanerReportFields
                  key={open.id}
                  initial={{ unfinished: cleanDraft.report?.unfinished ?? "", supplies: cleanDraft.report?.supplies ?? "", lostItems: cleanDraft.report?.lostItems ?? "", handover: cleanDraft.report?.handover ?? "" }}
                />
              )}
              {(draft || cleanDraft) && <h3 className="full">Ảnh kết thúc ca</h3>}
              <CameraStamp
                mode="out"
                userName={user.name}
                properties={[...props, ...others].filter((p) => p.id === open.propertyId).map((p) => ({ id: p.id, name: open.support ? `${p.name} (hỗ trợ)` : p.name, address: p.address }))}
                shifts={[{ value: open.shift, label: SHIFT_LABEL[open.shift] }]}
              />
            </ActionForm>
          ) : !props.length && !others.length ? (
            <p className="small muted">Bạn chưa được giao cơ sở nào. Nhờ admin giao cơ sở ở trang Tài khoản.</p>
          ) : freeShifts.length ? (
            <ActionForm action={clockAction} submit="Vào ca" okText="Đã vào ca">
              <input type="hidden" name="action" value="in" />
              {user.role === "HOUSEKEEPER" && (
                <fieldset className="full clean-cats">
                  <legend>Loại ca</legend>
                  <label className="chip"><input type="radio" name="kind" value="MAIN" defaultChecked className="sr-only" />Ca chính: cơ sở mình phụ trách</label>
                  <label className="chip"><input type="radio" name="kind" value="SUPPORT" className="sr-only" />Ca hỗ trợ: sang dọn giúp</label>
                </fieldset>
              )}
              <CameraStamp
                userName={user.name}
                properties={[
                  ...props.map((p) => ({ id: p.id, name: p.name, address: p.address })),
                  ...others.map((p) => ({ id: p.id, name: `${p.name} (hỗ trợ)`, address: p.address })),
                ]}
                shifts={freeShifts.map((s) => ({ value: s, label: SHIFT_LABEL[s], hint: SHIFT_HINT[s] }))}
              />
            </ActionForm>
          ) : <p className="small">Hôm nay đã chấm đủ các ca.</p>}
          {filed && (
            <details className="ck-more">
              <summary>Báo cáo cuối ca {D.formatDateVN(filed.date).slice(0, 5)}, nộp lúc {hm(filed.submittedAt)}</summary>
              <dl className="kc-filed">
                <dt>Bàn giao cho ca sau</dt><dd>{filed.handover ?? "Không ghi"}</dd>
                <dt>Việc chưa xong</dt><dd>{filed.unfinished ?? "Không ghi"}</dd>
                {cleaner && <><dt>Vật tư, đồ dùng sắp hết</dt><dd>{filed.supplies ?? "Không ghi"}</dd><dt>Đồ khách để quên</dt><dd>{filed.lostItems ?? "Không ghi"}</dd></>}
              </dl>
            </details>
          )}
        </section>
      )}

      {can(user, "clock") && !can(user, "viewAllAttendance") && (
        <div className="cards">
          <div className="stat"><span className="lbl">Ca sáng</span><span className="v">{count("MORNING")}</span><span className="s">{D.formatMonthVN(month)}</span></div>
          <div className="stat"><span className="lbl">Ca tối</span><span className="v">{count("EVENING")}</span><span className="s">{D.formatMonthVN(month)}</span></div>
          <div className="stat"><span className="lbl">Tăng ca</span><span className="v">{count("OVERTIME")}</span><span className="s">lần</span></div>
        </div>
      )}

      {cleaner && <div style={{ marginBottom: 16 }}><InspectionPanel db={db} user={user} /></div>}

      <section className="panel">
        <header>
          <h2>Ngày công {D.formatMonthVN(month).toLowerCase()}</h2>
          {can(user, "viewAllAttendance") && ids.length > 1 && (
            <div className="chips">
              <a className="chip" aria-pressed={!filterUser} href={`/attendance?month=${month}`}>Tất cả</a>
              {ids.map((id) => <a key={id} className="chip" aria-pressed={filterUser === id} href={`/attendance?month=${month}&u=${id}`}>{names[id]}</a>)}
            </div>
          )}
        </header>
        <div className="tbl-wrap"><table>
          <thead><tr><th>Ngày</th><th>Nhân viên</th><th>Cơ sở</th><th>Ca</th><th>Vào</th><th>Ảnh / vị trí vào</th><th>Kết thúc</th><th>Ảnh / vị trí kết thúc</th></tr></thead>
          <tbody>
            {listed.map((r) => (
              <tr key={r.id}>
                <td className="num">{D.formatDateVN(r.date)}</td>
                <td>{names[r.userId] ?? "—"}</td>
                <td>{props.find((p) => p.id === r.propertyId)?.name ?? others.find((p) => p.id === r.propertyId)?.name}</td>
                <td>{SHIFT_LABEL[r.shift]}{r.support ? <span className="pill warn" style={{ marginLeft: 6 }}>Hỗ trợ</span> : null}</td>
                <td className="num">{hm(r.checkInAt)}</td>
                <td><Proof photo={r.photoUrl} lat={r.lat} lng={r.lng} acc={r.accuracyM} address={r.checkInAddress} /></td>
                <td className="num">{r.checkOutAt ? hm(r.checkOutAt) : <span className="pill warn">Chưa kết thúc</span>}</td>
                <td>{r.checkOutAt ? <Proof photo={r.checkOutPhotoUrl} lat={r.checkOutLat} lng={r.checkOutLng} acc={r.checkOutAccuracyM} address={r.checkOutAddress} /> : <span className="muted">—</span>}</td>
              </tr>
            ))}
            {!listed.length && <tr><td colSpan={8} className="muted">Chưa có ngày công nào trong tháng.</td></tr>}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
