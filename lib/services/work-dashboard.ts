// Bảng KPI theo vị trí cho quản lý (trang Báo cáo công việc > Tổng quan): mỗi vị trí (dọn dẹp, giám sát, CSKH, kỹ thuật)
// có các ô KPI theo ma trận KPI bản chốt 12/2026 và bảng từng người. Chỉ đọc; lọc theo cơ sở người xem được giao.
import { and, eq, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import type { DB } from "../db";
import {
  attendance, bookings, cancelTags, guestIncidents, maintenanceTickets, roomInspections, shiftReports, userPropertyAccess, users,
} from "../db/schema";
import { allowedPropertyIds, can, forbidden, type SessionUser } from "../auth/access";
import { workPosition, type Position } from "../auth/kinds";
import * as D from "../domain";
import { cleaningOutcomes } from "./cleaning";
import {
  awaitingAcceptance, fmtM, INCIDENT_TARGET_MIN, REPAIR_BUDGET_PER_PROPERTY, ROOM_CHANGE_MIN, URGENT_ARRIVE_HOURS, type KpiTone,
} from "./work-reports";

export type WorkPos = Exclude<Position, "MANAGER">;
export const DASH_POSITIONS: WorkPos[] = ["CLEANER", "SUPERVISOR", "CSKH", "TECH"];

export interface Tile { kpi?: number; name: string; value: string; target?: string; tone: KpiTone; note?: string }
export interface Cell { v: string; tone?: KpiTone }
export interface PersonRow { id: string; name: string; cells: Cell[] }
export interface PositionSection { tiles: Tile[]; columns: string[]; rows: PersonRow[]; alerts: string[] }

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
/** Đạt / sát / chưa đạt theo ngưỡng; null = chưa có số liệu. */
const tone = (ok: boolean | null, warn = false): KpiTone => (ok === null ? "none" : ok ? "ok" : warn ? "warn" : "bad");
const rate = (p: number | null, okAt: number, warnAt: number): KpiTone => (p === null ? "none" : p >= okAt ? "ok" : p >= warnAt ? "warn" : "bad");
const cellPct = (a: number, b: number, okAt = 95, warnAt = 90): Cell => {
  const p = pct(a, b);
  return p === null ? { v: "–" } : { v: `${p}% (${a}/${b})`, tone: rate(p, okAt, warnAt) };
};
/** KPI 12: 30–45 phút/phòng là đạt; nhanh hơn 30 hoặc tới 55 phút là sát. */
const cleanTone = (m: number | null): KpiTone => (m === null ? "none" : m >= 30 && m <= 45 ? "ok" : m >= 20 && m <= 55 ? "warn" : "bad");

/**
 * Bảng KPI theo vị trí trong kỳ [from, to] (ngày VN, gồm cả hai đầu). Ngày sau hôm nay không tính.
 * Người: tài khoản đang hoạt động có vị trí đó và được giao ít nhất một cơ sở người xem thấy.
 */
export async function positionDashboard(db: DB, user: SessionUser, from: string, to: string, now = new Date()) {
  if (!can(user, "assignTask") && !can(user, "admin")) throw forbidden();
  const today = D.todayVN(now);
  const end = to > today ? today : to;
  const ids = await allowedPropertyIds(db, user);
  const empty = (columns: string[]): PositionSection => ({ tiles: [], columns, rows: [], alerts: [] });
  const sections = {} as Record<WorkPos, PositionSection>;
  const start = new Date(`${from}T00:00:00+07:00`);
  const stop = new Date(`${D.addDays(end, 1)}T00:00:00+07:00`);
  if (!ids.length || end < from) {
    for (const p of DASH_POSITIONS) sections[p] = empty([]);
    return { from, to: end, sections, people: 0 };
  }

  const [access, outcomes, insp, incs, tix, cancels, reports, shifts, awaiting] = await Promise.all([
    db.selectDistinct({ id: users.id, name: users.name, role: users.role, position: users.position }).from(users)
      .innerJoin(userPropertyAccess, eq(userPropertyAccess.userId, users.id))
      .where(and(eq(users.active, true), inArray(userPropertyAccess.propertyId, ids))),
    cleaningOutcomes(db, ids, from, end, now),
    db.select({
      kind: roomInspections.kind, passed: roomInspections.passed, firstAttempt: roomInspections.firstAttempt, total: roomInspections.total,
      propertyId: roomInspections.propertyId, inspectorId: roomInspections.inspectorId, cleanerId: roomInspections.cleanerId,
    }).from(roomInspections).where(and(inArray(roomInspections.propertyId, ids), gte(roomInspections.createdAt, start), lt(roomInspections.createdAt, stop))),
    db.select({
      category: guestIncidents.category, guestReportedAt: guestIncidents.guestReportedAt, resolvedAt: guestIncidents.resolvedAt,
      roomChanged: guestIncidents.roomChanged, createdById: guestIncidents.createdById, resolvedById: guestIncidents.resolvedById,
    }).from(guestIncidents).where(and(inArray(guestIncidents.propertyId, ids), gte(guestIncidents.guestReportedAt, start), lt(guestIncidents.guestReportedAt, stop))),
    // Phiếu báo trong kỳ, hoặc còn mở, hoặc đóng trong kỳ
    db.select({
      urgent: maintenanceTickets.urgent, reportedAt: maintenanceTickets.reportedAt, arrivedAt: maintenanceTickets.arrivedAt,
      completedAt: maintenanceTickets.completedAt, cost: maintenanceTickets.cost, recurredFromId: maintenanceTickets.recurredFromId,
      assigneeId: maintenanceTickets.assigneeId,
    }).from(maintenanceTickets).where(and(inArray(maintenanceTickets.propertyId, ids), lt(maintenanceTickets.reportedAt, stop),
      or(gte(maintenanceTickets.reportedAt, start), gte(maintenanceTickets.completedAt, start), isNull(maintenanceTickets.completedAt)))),
    db.select({ byWhom: cancelTags.byWhom }).from(cancelTags).innerJoin(bookings, eq(bookings.id, cancelTags.bookingId))
      .where(and(inArray(bookings.propertyId, ids), gte(bookings.checkIn, from), lte(bookings.checkIn, end))),
    db.select({ userId: shiftReports.userId, date: shiftReports.date, day: shiftReports.msgResponseDayMin, night: shiftReports.msgResponseNightMin })
      .from(shiftReports).where(and(gte(shiftReports.date, from), lte(shiftReports.date, end))),
    db.select({ userId: attendance.userId, date: attendance.date }).from(attendance)
      .where(and(inArray(attendance.propertyId, ids), gte(attendance.date, from), lte(attendance.date, end))),
    end === today ? awaitingAcceptance(db, user, today) : Promise.resolve([]),
  ]);

  const staff = access.map((u) => ({ ...u, pos: workPosition(u.role, u.position) }))
    .filter((u): u is typeof u & { pos: WorkPos } => !!u.pos && u.pos !== "MANAGER")
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const days = D.eachDay(from, end);
  /** Báo cáo cuối ca: nộp / ngày có làm (chấm công hoặc đã nộp). CSKH làm theo ca, tính mỗi ngày trong kỳ. */
  const reportCell = (id: string, pos: WorkPos): Cell => {
    const mine = reports.filter((r) => r.userId === id);
    const worked = new Set([...shifts.filter((s) => s.userId === id).map((s) => s.date), ...mine.map((r) => r.date)]);
    const due = pos === "CSKH" ? days.length : worked.size;
    if (!due) return { v: "–" };
    return { v: `${mine.length}/${due}`, tone: mine.length >= due ? "ok" : mine.length >= due - 1 ? "warn" : "bad" };
  };
  const who = (pos: WorkPos) => staff.filter((s) => s.pos === pos);
  const missingReports = (pos: WorkPos) => who(pos).map((s) => ({ s, c: reportCell(s.id, pos) })).filter((x) => x.c.tone === "bad" || x.c.tone === "warn")
    .map((x) => `${x.s.name} thiếu báo cáo cuối ca (${x.c.v})`);

  // ---------- Nhân viên dọn dẹp: KPI 11, 12, 13 ----------
  const done = outcomes.filter((o) => o.done);
  const cleanerOf = (o: (typeof outcomes)[number]) => o.t.completedById ?? o.t.assigneeId;
  const accept1 = insp.filter((i) => i.kind === "ACCEPT" && i.firstAttempt);
  const mins = done.map((o) => o.minutes).filter((m): m is number => m !== null);
  const m12 = median(mins);
  const photoOk = done.filter((o) => !o.missing).length;
  const p11 = pct(accept1.filter((a) => a.passed).length, accept1.length);
  const p13 = pct(photoOk, done.length);
  sections.CLEANER = {
    tiles: [
      { name: "Phòng dọn xong", value: `${done.length}/${outcomes.length}`, target: "lượt dọn trong kỳ", tone: outcomes.length ? (done.length === outcomes.length ? "ok" : "warn") : "none" },
      { kpi: 11, name: "Đạt ngay lần nghiệm thu đầu", value: p11 === null ? "Chưa có phiếu" : `${p11}%`, target: "≥95%", tone: rate(p11, 95, 90), note: accept1.length ? `${accept1.length} phòng được nghiệm thu` : undefined },
      { kpi: 12, name: "Thời gian dọn 1 phòng", value: m12 === null ? "Chưa ghi giờ" : `${m12} phút`, target: "30–45 phút", tone: cleanTone(m12), note: mins.length ? `trung vị ${mins.length} lượt có giờ bắt đầu` : undefined },
      { kpi: 13, name: "Lượt dọn đủ ảnh", value: p13 === null ? "Chưa có lượt xong" : `${p13}%`, target: "100%", tone: p13 === null ? "none" : p13 === 100 ? "ok" : p13 >= 90 ? "warn" : "bad" },
    ],
    columns: ["Phòng xong", "Đạt lần đầu", "Điểm TB", "Phút/phòng", "Đủ ảnh", "Báo cáo ca"],
    rows: who("CLEANER").map((s) => {
      const mine = done.filter((o) => cleanerOf(o) === s.id);
      const a = accept1.filter((i) => i.cleanerId === s.id);
      const scored = insp.filter((i) => i.kind === "ACCEPT" && i.cleanerId === s.id).map((i) => i.total);
      const m = median(mine.map((o) => o.minutes).filter((x): x is number => x !== null));
      const sc = avg(scored);
      return {
        id: s.id, name: s.name, cells: [
          { v: String(mine.length) },
          cellPct(a.filter((i) => i.passed).length, a.length),
          sc === null ? { v: "–" } : { v: `${sc}/100`, tone: sc >= 90 ? "ok" : sc >= 85 ? "warn" : "bad" },
          m === null ? { v: "–" } : { v: `${m}`, tone: cleanTone(m) },
          cellPct(mine.filter((o) => !o.missing).length, mine.length, 100, 90),
          reportCell(s.id, "CLEANER"),
        ],
      };
    }),
    alerts: [
      ...(done.length - photoOk ? [`${done.length - photoOk} lượt dọn thiếu ảnh báo cáo`] : []),
      ...missingReports("CLEANER"),
    ],
  };

  // ---------- Giám sát buồng phòng: KPI 7, 9, nghiệm thu ----------
  const late = outcomes.filter((o) => o.late).length;
  const spot = insp.filter((i) => i.kind === "SPOT");
  const spotProps = new Set(spot.map((i) => i.propertyId)).size;
  const p9 = pct(spot.filter((i) => i.passed).length, spot.length);
  const weeks = Math.max(1, Math.ceil(days.length / 7));
  const acceptAll = insp.filter((i) => i.kind === "ACCEPT");
  sections.SUPERVISOR = {
    tiles: [
      { kpi: 7, name: "Phòng chưa sẵn sàng khi khách đến", value: `${late} phòng`, target: "0", tone: outcomes.length ? tone(late === 0, late <= 1) : "none", note: "App tính theo giờ khách đến, chưa trừ 30 phút" },
      { kpi: 9, name: "Phòng đạt khi kiểm đột xuất", value: p9 === null ? "Chưa có phiếu" : `${p9}%`, target: "≥95%", tone: rate(p9, 95, 90), note: `${spotProps}/${ids.length} cơ sở đã được kiểm` },
      { name: "Phòng đã nghiệm thu", value: `${acceptAll.length}`, target: `${done.length} lượt dọn xong`, tone: done.length ? rate(pct(acceptAll.length, done.length), 90, 70) : "none" },
      { name: "Phòng chờ nghiệm thu", value: end === today ? `${awaiting.length}` : "–", target: "hôm nay", tone: end === today ? (awaiting.length ? "warn" : "ok") : "none" },
    ],
    columns: ["Nghiệm thu", "Trả về dọn lại", "Kiểm đột xuất", "Cơ sở đã kiểm", "Báo cáo ca"],
    rows: who("SUPERVISOR").map((s) => {
      const a = acceptAll.filter((i) => i.inspectorId === s.id);
      const sp = spot.filter((i) => i.inspectorId === s.id);
      const props = new Set(sp.map((i) => i.propertyId)).size;
      return {
        id: s.id, name: s.name, cells: [
          { v: String(a.length) },
          { v: String(a.filter((i) => !i.passed).length) },
          { v: String(sp.length), tone: sp.length >= weeks ? "ok" : sp.length ? "warn" : "bad" },
          { v: `${props}/${ids.length}`, tone: tone(props >= ids.length, props > 0) },
          reportCell(s.id, "SUPERVISOR"),
        ],
      };
    }),
    alerts: [
      ...(days.length >= 7 && spotProps < ids.length ? [`${ids.length - spotProps} cơ sở chưa được kiểm đột xuất trong kỳ`] : []),
      ...(late ? [`${late} phòng dọn xong sau giờ khách đến`] : []),
      ...missingReports("SUPERVISOR"),
    ],
  };

  // ---------- CSKH: KPI 14, 15, 16 ----------
  const mOf = (i: (typeof incs)[number]) => Math.round(((i.resolvedAt ?? now).getTime() - i.guestReportedAt.getTime()) / MIN);
  const access14 = incs.filter((i) => i.category === "ACCESS" && i.resolvedAt);
  const p14 = pct(access14.filter((i) => mOf(i) <= INCIDENT_TARGET_MIN).length, access14.length);
  const lateNoChange = incs.filter((i) => mOf(i) > ROOM_CHANGE_MIN && !i.roomChanged).length;
  const dayMin = avg(reports.map((r) => r.day).filter((x): x is number => x !== null));
  const nightMin = avg(reports.map((r) => r.night).filter((x): x is number => x !== null));
  const hostCancels = cancels.filter((c) => c.byWhom === "HOST").length;
  const openInc = incs.filter((i) => !i.resolvedAt).length;
  sections.CSKH = {
    tiles: [
      { kpi: 14, name: "Sự cố nhận phòng xử lý dưới 15 phút", value: p14 === null ? "Chưa có sự cố" : `${p14}%`, target: "<15 phút", tone: rate(p14, 95, 80), note: access14.length ? `trung vị ${median(access14.map(mOf))} phút, ${access14.length} sự cố` : undefined },
      { kpi: 15, name: "Phản hồi tin nhắn khách", value: dayMin === null && nightMin === null ? "Chưa nhập" : `ngày ${dayMin ?? "–"} · đêm ${nightMin ?? "–"} phút`, target: "≤5 phút ngày, ≤15 phút đêm",
        tone: dayMin === null && nightMin === null ? "none" : tone((dayMin ?? 0) <= 5 && (nightMin ?? 0) <= 15, (dayMin ?? 0) <= 8 && (nightMin ?? 0) <= 20), note: "CSKH nhập ở báo cáo cuối ca" },
      { kpi: 16, name: "Đơn chủ nhà hủy", value: `${hostCancels} đơn`, target: "0", tone: tone(hostCancels === 0), note: `${cancels.length} đơn hủy đã phân loại` },
      { name: "Sự cố khách trong kỳ", value: `${incs.length}`, target: openInc ? `${openInc} đang mở` : "đã xử lý hết", tone: incs.length ? (openInc ? "warn" : "ok") : "none", note: lateNoChange ? `${lateNoChange} sự cố quá 30 phút chưa đổi phòng` : undefined },
    ],
    columns: ["Sự cố đã ghi", "Đã xử lý", "Trung vị phút", "Tin nhắn ngày/đêm", "Báo cáo ca"],
    rows: who("CSKH").map((s) => {
      const mine = incs.filter((i) => i.createdById === s.id);
      const solved = incs.filter((i) => i.resolvedById === s.id && i.resolvedAt);
      const m = median(solved.map(mOf));
      const rs = reports.filter((r) => r.userId === s.id);
      const d = avg(rs.map((r) => r.day).filter((x): x is number => x !== null));
      const n = avg(rs.map((r) => r.night).filter((x): x is number => x !== null));
      return {
        id: s.id, name: s.name, cells: [
          { v: String(mine.length) },
          { v: String(solved.length) },
          m === null ? { v: "–" } : { v: `${m}`, tone: m <= INCIDENT_TARGET_MIN ? "ok" : m <= ROOM_CHANGE_MIN ? "warn" : "bad" },
          d === null && n === null ? { v: "–" } : { v: `${d ?? "–"} / ${n ?? "–"}`, tone: tone((d ?? 0) <= 5 && (n ?? 0) <= 15, (d ?? 0) <= 8 && (n ?? 0) <= 20) },
          reportCell(s.id, "CSKH"),
        ],
      };
    }),
    alerts: [
      ...(lateNoChange ? [`${lateNoChange} sự cố khách quá 30 phút mà chưa đổi phòng`] : []),
      ...(hostCancels ? [`${hostCancels} đơn bị hủy từ phía chủ nhà`] : []),
      ...missingReports("CSKH"),
    ],
  };

  // ---------- Kỹ thuật và bảo trì: KPI 19, 20, 21 ----------
  const inP = (d: Date | null) => !!d && d >= start && d < stop;
  const reported = tix.filter((t) => t.reportedAt >= start);
  const urgent = reported.filter((t) => t.urgent);
  const onTime = (t: (typeof tix)[number]) => !!t.arrivedAt && t.arrivedAt.getTime() - t.reportedAt.getTime() <= URGENT_ARRIVE_HOURS * HOUR;
  const recurred = reported.filter((t) => t.recurredFromId).length;
  const closed = tix.filter((t) => inP(t.completedAt));
  const cost = closed.reduce((s, t) => s + t.cost, 0);
  const months = Math.max(1, days.length / 30);
  const budget = Math.round(REPAIR_BUDGET_PER_PROPERTY * ids.length * months);
  const open = tix.filter((t) => !t.completedAt);
  const old = open.filter((t) => now.getTime() - t.reportedAt.getTime() > DAY).length;
  const p19 = pct(urgent.filter(onTime).length, urgent.length);
  // Giám sát, CSKH không xem số tiền: bỏ ô KPI 21 và cột chi phí
  const money = can(user, "viewFinance");
  sections.TECH = {
    tiles: [
      { kpi: 19, name: "Sự cố khẩn có mặt trong 2 giờ", value: p19 === null ? "Chưa có phiếu khẩn" : `${urgent.filter(onTime).length}/${urgent.length}`, target: "100%", tone: p19 === null ? "none" : p19 === 100 ? "ok" : p19 >= 80 ? "warn" : "bad" },
      { kpi: 20, name: "Lỗi tái phát trong 30 ngày", value: `${recurred} phiếu`, target: "0", tone: reported.length ? tone(recurred === 0) : "none" },
      ...(money ? [{ kpi: 21, name: "Chi phí sửa chữa", value: `${fmtM(cost)} / ${fmtM(budget)}`, target: `≤ ${fmtM(budget)} cho ${ids.length} cơ sở`, tone: tone(cost <= budget, cost <= budget * 1.1) }] : []),
      { name: "Phiếu đang mở", value: `${open.length}`, target: old ? `${old} phiếu quá 24 giờ` : "không phiếu nào quá 24 giờ", tone: open.length ? (old ? "bad" : "warn") : "ok" },
    ],
    columns: ["Đã đóng", "Đang mở", "Khẩn đúng 2 giờ", "Giờ xử lý TB", ...(money ? ["Chi phí"] : []), "Báo cáo ca"],
    rows: who("TECH").map((s) => {
      const c = closed.filter((t) => t.assigneeId === s.id);
      const u = urgent.filter((t) => t.assigneeId === s.id);
      const h = median(c.map((t) => Math.round((t.completedAt!.getTime() - t.reportedAt.getTime()) / HOUR)));
      return {
        id: s.id, name: s.name, cells: [
          { v: String(c.length) },
          { v: String(open.filter((t) => t.assigneeId === s.id).length) },
          u.length ? { v: `${u.filter(onTime).length}/${u.length}`, tone: u.every(onTime) ? "ok" : "bad" } : { v: "–" },
          h === null ? { v: "–" } : { v: `${h} giờ`, tone: h <= 24 ? "ok" : h <= 72 ? "warn" : "bad" },
          ...(money ? [{ v: fmtM(c.reduce((sum, t) => sum + t.cost, 0)) }] : []),
          reportCell(s.id, "TECH"),
        ],
      };
    }),
    alerts: [
      ...(open.some((t) => t.urgent && !t.arrivedAt && now.getTime() - t.reportedAt.getTime() > URGENT_ARRIVE_HOURS * HOUR) ? ["Có phiếu sửa chữa khẩn quá 2 giờ chưa có thợ đến"] : []),
      ...(open.filter((t) => !t.assigneeId).length ? [`${open.filter((t) => !t.assigneeId).length} phiếu sửa chữa chưa ai nhận`] : []),
      ...(money && cost > budget ? [`Chi phí sửa chữa vượt ngân sách ${fmtM(cost - budget)}`] : []),
      ...missingReports("TECH"),
    ],
  };

  return { from, to: end, sections, people: staff.length };
}

/** Tóm tắt một vị trí cho thẻ ở màn Tất cả: số KPI đạt trên số KPI có số liệu, và ô tệ nhất. */
export function sectionScore(s: PositionSection) {
  const rated = s.tiles.filter((t) => t.kpi && t.tone !== "none");
  const ok = rated.filter((t) => t.tone === "ok").length;
  const worst: KpiTone = rated.some((t) => t.tone === "bad") ? "bad" : rated.some((t) => t.tone === "warn") ? "warn" : rated.length ? "ok" : "none";
  return { ok, rated: rated.length, total: s.tiles.filter((t) => t.kpi).length, worst };
}
