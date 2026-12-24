// Báo cáo công việc: dọn dẹp, giám sát buồng phòng, CSKH, kỹ thuật cập nhật việc hằng ngày; quản lý xem tổng quan.
// Vị trí đi cùng vai trò đăng nhập (lib/auth/kinds.ts): vai trò quyết định quyền xem, vị trí quyết định màn hình làm việc.
// Mọi truy vấn theo cơ sở đều lọc qua allowedPropertyIds. Admin làm được mọi vị trí (để thử và làm thay).
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne } from "drizzle-orm";
import type { DB } from "../db";
import {
  attendance, bookings, cancelTags, expenseCategories, expenses, guestIncidents, maintenanceTickets, properties, roomInspections, rooms,
  shiftReports, tasks, users,
} from "../db/schema";
import { allowedPropertyIds, badRequest, can, forbidden, notFound, type SessionUser } from "../auth/access";
import * as D from "../domain";
import { REPAIR_COST_RE } from "./kpi-matrix";
import { POSITION_LABEL, workPosition, type Position } from "../auth/kinds";

export type { Position } from "../auth/kinds";
export const POSITIONS = POSITION_LABEL;
export const isPosition = (v: unknown): v is Position => typeof v === "string" && v in POSITIONS;

/** Ngân sách sửa chữa mỗi cơ sở mỗi tháng (anh Long chốt 12/12/2026: khoảng 1 triệu/cơ sở). */
export const REPAIR_BUDGET_PER_PROPERTY = 1_000_000;

/** Ca CSKH: sáng 8:00–17:00, tối 17:00–8:00 hôm sau (giờ VN). */
export const CSKH_DAY_START_H = 8;
export const CSKH_DAY_END_H = 17;
export const isCskhDayShift = (d: Date) => {
  const h = new Date(d.getTime() + 7 * 3600_000).getUTCHours();
  return h >= CSKH_DAY_START_H && h < CSKH_DAY_END_H;
};

/** Giờ bắt đầu ca CSKH đang diễn ra. */
export function cskhShiftStart(now: Date): Date {
  const h = new Date(now.getTime() + 7 * 3600_000).getUTCHours();
  const day = h < CSKH_DAY_START_H ? D.addDays(D.todayVN(now), -1) : D.todayVN(now);
  return new Date(`${day}T${isCskhDayShift(now) ? "08" : "17"}:00:00+07:00`);
}

// ---------- Phiếu kiểm phòng 100 điểm (tài liệu đào tạo buồng phòng) ----------
export const INSPECTION_ITEMS = [
  { key: "bed", label: "Giường", max: 20 },
  { key: "bath", label: "Phòng tắm", max: 30 },
  { key: "dust", label: "Bụi và bề mặt", max: 15 },
  { key: "floor", label: "Sàn", max: 10 },
  { key: "amenity", label: "Amenities và setup", max: 15 },
  { key: "device", label: "Thiết bị", max: 10 },
] as const;
export type InspectionKey = (typeof INSPECTION_ITEMS)[number]["key"];
export const FATAL_ERRORS: Record<string, string> = {
  HAIR: "Tóc hoặc vết bẩn trên ga gối",
  TOILET: "Bồn cầu bẩn",
  INSECT: "Côn trùng",
  OLD_GUEST: "Còn đồ của khách cũ",
  CLOTH: "Dùng sai màu giẻ",
};
export const PASS_SCORE = 90;

export const INCIDENT_CATEGORY: Record<string, string> = {
  ACCESS: "Không vào được phòng, mã khoá",
  WIFI: "Wifi",
  AC: "Điều hoà",
  POWER_WATER: "Điện, nước",
  CLEAN: "Vệ sinh",
  OTHER: "Ồn, khác",
};
export const TICKET_CATEGORY: Record<string, string> = {
  AC: "Điều hoà",
  POWER: "Điện",
  WATER: "Nước, rò rỉ",
  DEVICE: "Thiết bị, máy chiếu, TV",
  LOCK: "Khoá, thẻ từ",
  FURNITURE: "Đồ gỗ, nội thất",
  OTHER: "Khác",
};
export const TICKET_CAUSE: Record<string, string> = {
  WEAR: "Hao mòn, hỏng linh kiện",
  GAS: "Thiếu gas",
  MISUSE: "Do khách dùng sai",
  INSTALL: "Lắp đặt chưa chuẩn",
  OTHER: "Khác",
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Mốc KPI: sự cố khách xử lý trong 15', quá 30' thì đổi phòng; phiếu khẩn có mặt trong 2h; tái phát trong 30 ngày. */
export const INCIDENT_TARGET_MIN = 15;
export const ROOM_CHANGE_MIN = 30;
export const URGENT_ARRIVE_HOURS = 2;
export const RECUR_DAYS = 30;

// ---------- Vị trí và quyền ----------

export async function positionOf(db: DB, userId: string): Promise<Position | null> {
  const [u] = await db.select({ role: users.role, position: users.position }).from(users).where(eq(users.id, userId)).limit(1);
  return u ? workPosition(u.role, u.position) : null;
}

/** Admin làm được mọi vị trí; còn lại phải đúng vị trí được đặt ở trang Tài khoản. */
async function assertPosition(db: DB, user: SessionUser, ...allowed: Position[]) {
  if (user.role === "ADMIN") return;
  const p = await positionOf(db, user.id);
  if (!p || !allowed.includes(p)) throw forbidden("Vị trí công việc của bạn không làm được việc này");
}

async function assertProperty(db: DB, user: SessionUser, propertyId: string) {
  if (!(await allowedPropertyIds(db, user)).includes(propertyId)) throw notFound("Không tìm thấy cơ sở");
}

async function assertRoom(db: DB, propertyId: string, roomId: string | null | undefined) {
  if (!roomId) return;
  const [r] = await db.select({ id: rooms.id }).from(rooms).where(and(eq(rooms.id, roomId), eq(rooms.propertyId, propertyId))).limit(1);
  if (!r) throw badRequest("Phòng không thuộc cơ sở này");
}

export async function setUserPosition(db: DB, user: SessionUser, userId: string, position: string | null) {
  if (!can(user, "admin")) throw forbidden();
  if (position !== null && !isPosition(position)) throw badRequest("Vị trí không hợp lệ");
  const [row] = await db.update(users).set({ position }).where(eq(users.id, userId)).returning({ id: users.id });
  if (!row) throw notFound("Không tìm thấy tài khoản");
}

const vnDayRange = (date: string) => ({ from: new Date(`${date}T00:00:00+07:00`), to: new Date(`${D.addDays(date, 1)}T00:00:00+07:00`) });

// ---------- Báo cáo cuối ca ----------

export interface ShiftSummary {
  /** Dọn dẹp: phòng xong / phòng được giao, ảnh đủ, phút dọn TB. */
  roomsDone?: number;
  roomsAssigned?: number;
  /** CSKH: sự cố ghi trong ngày và đã xử lý, đơn hủy đã phân loại. */
  incidents?: number;
  incidentsResolved?: number;
  cancelsTagged?: number;
  /** Giám sát: phiếu kiểm, phiếu đạt. */
  inspections?: number;
  inspectionsPassed?: number;
  /** Kỹ thuật: phiếu đóng trong ngày. */
  ticketsClosed?: number;
}

/** Số liệu app tự điền vào báo cáo cuối ca, gom từ việc người đó đã bấm trong ngày. */
export async function shiftSummary(db: DB, user: SessionUser, position: Position, date = D.todayVN(), window?: { from: Date; to: Date }): Promise<ShiftSummary> {
  const { from, to } = window ?? vnDayRange(date);
  if (position === "CLEANER") {
    const rows = await db.select({ status: tasks.status, by: tasks.completedById, assignee: tasks.assigneeId }).from(tasks)
      .where(and(eq(tasks.type, "CLEANING"), gte(tasks.dueAt, from), lt(tasks.dueAt, to)));
    const mine = rows.filter((r) => r.assignee === user.id || r.by === user.id);
    return { roomsAssigned: mine.filter((r) => r.assignee === user.id).length, roomsDone: mine.filter((r) => r.status === "DONE" && r.by === user.id).length };
  }
  if (position === "SUPERVISOR") {
    const rows = await db.select({ passed: roomInspections.passed }).from(roomInspections)
      .where(and(eq(roomInspections.inspectorId, user.id), gte(roomInspections.createdAt, from), lt(roomInspections.createdAt, to)));
    return { inspections: rows.length, inspectionsPassed: rows.filter((r) => r.passed).length };
  }
  if (position === "CSKH") {
    const [inc, tags] = await Promise.all([
      db.select({ resolvedAt: guestIncidents.resolvedAt }).from(guestIncidents)
        .where(and(eq(guestIncidents.createdById, user.id), gte(guestIncidents.createdAt, from), lt(guestIncidents.createdAt, to))),
      db.select({ id: cancelTags.bookingId }).from(cancelTags)
        .where(and(eq(cancelTags.taggedById, user.id), gte(cancelTags.taggedAt, from), lt(cancelTags.taggedAt, to))),
    ]);
    return { incidents: inc.length, incidentsResolved: inc.filter((r) => r.resolvedAt).length, cancelsTagged: tags.length };
  }
  if (position === "TECH") {
    const rows = await db.select({ id: maintenanceTickets.id }).from(maintenanceTickets)
      .where(and(eq(maintenanceTickets.assigneeId, user.id), gte(maintenanceTickets.completedAt, from), lt(maintenanceTickets.completedAt, to)));
    return { ticketsClosed: rows.length };
  }
  return {};
}

export interface ShiftReportInput {
  propertyId?: string | null;
  unfinished?: string | null;
  supplies?: string | null;
  lostItems?: string | null;
  handover?: string | null;
  msgResponseDayMin?: number | null;
  msgResponseNightMin?: number | null;
}

/** Nộp (hoặc nộp lại) báo cáo cuối ca của hôm nay. Ca tối CSKH qua nửa đêm vẫn nộp vào ngày bắt đầu ca nếu trước 8h sáng. */
export async function submitShiftReport(db: DB, user: SessionUser, input: ShiftReportInput, now = new Date(), shift?: { date: string; window: { from: Date; to: Date }; /** Cơ sở lấy từ ca đã chấm công (có thể là ca hỗ trợ ở cơ sở không được giao). */ propertyId?: string | null }) {
  const position = user.role === "ADMIN" ? ((await positionOf(db, user.id)) ?? "MANAGER") : await positionOf(db, user.id);
  if (!position) throw forbidden("Tài khoản chưa được đặt vị trí công việc, nhờ Admin chọn vai trò ở trang Tài khoản");
  if (input.propertyId) await assertProperty(db, user, input.propertyId);
  const hourVN = new Date(now.getTime() + 7 * HOUR).getUTCHours();
  const date = shift ? shift.date : position === "CSKH" && hourVN < CSKH_DAY_START_H ? D.addDays(D.todayVN(now), -1) : D.todayVN(now);
  const clean = (v?: string | null) => (v?.trim() ? v.trim().slice(0, 2000) : null);
  const mins = (v?: number | null) => (v == null || !Number.isFinite(v) ? null : Math.max(0, Math.min(24 * 60, Math.round(v))));
  const values = {
    userId: user.id, date, position, propertyId: input.propertyId || shift?.propertyId || null,
    summary: await shiftSummary(db, user, position, date, shift?.window),
    unfinished: clean(input.unfinished), supplies: clean(input.supplies), lostItems: clean(input.lostItems), handover: clean(input.handover),
    msgResponseDayMin: mins(input.msgResponseDayMin), msgResponseNightMin: mins(input.msgResponseNightMin), submittedAt: now,
  };
  const [row] = await db.insert(shiftReports).values(values)
    .onConflictDoUpdate({ target: [shiftReports.userId, shiftReports.date], set: { ...values } })
    .returning();
  return row;
}

export async function myShiftReport(db: DB, user: SessionUser, date = D.todayVN()) {
  const [r] = await db.select().from(shiftReports).where(and(eq(shiftReports.userId, user.id), eq(shiftReports.date, date))).limit(1);
  return r ?? null;
}

// ---------- Giám sát: phiếu kiểm phòng ----------

export interface InspectionInput {
  propertyId: string;
  roomId?: string | null;
  taskId?: string | null;
  kind: "ACCEPT" | "SPOT";
  scores: Partial<Record<InspectionKey, number>>;
  fatal?: string[];
  note?: string | null;
  photoUrl?: string | null;
}

export function scoreInspection(scores: Partial<Record<InspectionKey, number>>, fatal: string[] = []) {
  const clean: Record<string, number> = {};
  let total = 0;
  for (const it of INSPECTION_ITEMS) {
    const v = Number(scores[it.key] ?? 0);
    if (!Number.isFinite(v) || v < 0 || v > it.max) throw badRequest(`Điểm "${it.label}" phải từ 0 đến ${it.max}`);
    clean[it.key] = Math.round(v);
    total += clean[it.key];
  }
  const fatals = [...new Set(fatal)].filter((f) => f in FATAL_ERRORS);
  return { scores: clean, total, fatal: fatals, passed: total >= PASS_SCORE && fatals.length === 0 };
}

export async function saveInspection(db: DB, user: SessionUser, input: InspectionInput) {
  await assertPosition(db, user, "SUPERVISOR", "MANAGER");
  if (input.kind !== "ACCEPT" && input.kind !== "SPOT") throw badRequest("Loại phiếu không hợp lệ");
  await assertProperty(db, user, input.propertyId);
  await assertRoom(db, input.propertyId, input.roomId);
  const s = scoreInspection(input.scores, input.fatal);
  let cleanerId: string | null = null;
  let firstAttempt = true;
  if (input.taskId) {
    const [t] = await db.select({ propertyId: tasks.propertyId, by: tasks.completedById, assignee: tasks.assigneeId }).from(tasks).where(eq(tasks.id, input.taskId)).limit(1);
    if (!t || t.propertyId !== input.propertyId) throw badRequest("Lượt dọn không thuộc cơ sở này");
    cleanerId = t.by ?? t.assignee;
    const earlier = await db.select({ id: roomInspections.id }).from(roomInspections)
      .where(and(eq(roomInspections.taskId, input.taskId), eq(roomInspections.kind, "ACCEPT"))).limit(1);
    firstAttempt = input.kind === "ACCEPT" && earlier.length === 0;
  }
  const [row] = await db.insert(roomInspections).values({
    propertyId: input.propertyId, roomId: input.roomId || null, taskId: input.taskId || null, kind: input.kind,
    scores: s.scores, total: s.total, fatal: s.fatal, passed: s.passed, firstAttempt,
    note: input.note?.trim() || null, photoUrl: input.photoUrl || null, inspectorId: user.id, cleanerId,
  }).returning();
  return row;
}

export async function listInspections(db: DB, user: SessionUser, opts: { from: Date; to: Date; propertyIds?: string[] }) {
  const allowed = await allowedPropertyIds(db, user);
  const ids = opts.propertyIds ? opts.propertyIds.filter((p) => allowed.includes(p)) : allowed;
  if (!ids.length) return [];
  return db.select({
    id: roomInspections.id, propertyId: roomInspections.propertyId, propertyName: properties.name, roomName: rooms.name, kind: roomInspections.kind,
    total: roomInspections.total, fatal: roomInspections.fatal, passed: roomInspections.passed, firstAttempt: roomInspections.firstAttempt,
    note: roomInspections.note, photoUrl: roomInspections.photoUrl, createdAt: roomInspections.createdAt, taskId: roomInspections.taskId,
  }).from(roomInspections)
    .innerJoin(properties, eq(properties.id, roomInspections.propertyId))
    .leftJoin(rooms, eq(rooms.id, roomInspections.roomId))
    .where(and(inArray(roomInspections.propertyId, ids), gte(roomInspections.createdAt, opts.from), lt(roomInspections.createdAt, opts.to)))
    .orderBy(desc(roomInspections.createdAt));
}

/** Lượt dọn đã xong hôm nay chưa có phiếu nghiệm thu: giám sát cần kiểm. */
export async function awaitingAcceptance(db: DB, user: SessionUser, date = D.todayVN()) {
  const ids = await allowedPropertyIds(db, user);
  if (!ids.length) return [];
  const { from, to } = vnDayRange(date);
  const done = await db.select({
    id: tasks.id, propertyId: tasks.propertyId, propertyName: properties.name, roomId: tasks.roomId, roomName: rooms.name, completedAt: tasks.completedAt,
  }).from(tasks)
    .innerJoin(properties, eq(properties.id, tasks.propertyId))
    .leftJoin(rooms, eq(rooms.id, tasks.roomId))
    .where(and(eq(tasks.type, "CLEANING"), eq(tasks.status, "DONE"), inArray(tasks.propertyId, ids), gte(tasks.completedAt, from), lt(tasks.completedAt, to)))
    .orderBy(asc(tasks.completedAt));
  if (!done.length) return [];
  const checked = await db.select({ taskId: roomInspections.taskId, passed: roomInspections.passed }).from(roomInspections)
    .where(and(inArray(roomInspections.taskId, done.map((d) => d.id)), eq(roomInspections.kind, "ACCEPT")));
  // Còn chờ: chưa có phiếu nào, hoặc phiếu gần nhất chưa đạt (trả lại để sửa)
  return done.filter((d) => {
    const mine = checked.filter((c) => c.taskId === d.id);
    return !mine.length || !mine.some((c) => c.passed);
  }).map((d) => ({ ...d, returned: checked.some((c) => c.taskId === d.id) }));
}

/** Tuần (thứ Hai) này cơ sở nào đã có phiếu kiểm đột xuất (KPI 9: mỗi cơ sở ít nhất 1 lần/tuần). */
export async function spotCoverage(db: DB, user: SessionUser, date = D.todayVN()) {
  const ids = await allowedPropertyIds(db, user);
  const props = ids.length ? await db.select({ id: properties.id, name: properties.name }).from(properties).where(inArray(properties.id, ids)).orderBy(asc(properties.name)) : [];
  const monday = mondayOf(date);
  const rows = props.length ? await db.select({ propertyId: roomInspections.propertyId }).from(roomInspections)
    .where(and(eq(roomInspections.kind, "SPOT"), inArray(roomInspections.propertyId, ids), gte(roomInspections.createdAt, vnDayRange(monday).from))) : [];
  const done = new Set(rows.map((r) => r.propertyId));
  return props.map((p) => ({ ...p, checked: done.has(p.id) }));
}

export function mondayOf(date: string) {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Chủ nhật
  return D.addDays(date, -((dow + 6) % 7));
}

// ---------- CSKH: sự cố khách ----------

export interface IncidentInput {
  propertyId: string;
  roomId?: string | null;
  category: string;
  description: string;
  guestReportedAt?: Date | null;
  handler?: "SELF" | "TECH" | "SUPERVISOR";
}

export async function createIncident(db: DB, user: SessionUser, i: IncidentInput, now = new Date()) {
  await assertPosition(db, user, "CSKH", "MANAGER", "SUPERVISOR");
  await assertProperty(db, user, i.propertyId);
  await assertRoom(db, i.propertyId, i.roomId);
  if (!(i.category in INCIDENT_CATEGORY)) throw badRequest("Chọn loại sự cố");
  if (!i.description.trim()) throw badRequest("Nhập mô tả ngắn");
  const reported = i.guestReportedAt && !Number.isNaN(i.guestReportedAt.getTime()) ? i.guestReportedAt : now;
  if (reported.getTime() > now.getTime() + 5 * MIN) throw badRequest("Giờ khách báo không được ở tương lai");
  const handler = i.handler ?? "SELF";
  return db.transaction(async (tx) => {
    const [inc] = await tx.insert(guestIncidents).values({
      propertyId: i.propertyId, roomId: i.roomId || null, category: i.category, description: i.description.trim(),
      guestReportedAt: reported, handler, createdById: user.id,
    }).returning();
    if (handler === "TECH") {
      const t = await insertTicket(tx as unknown as DB, user, {
        propertyId: i.propertyId, roomId: i.roomId || null, title: `${INCIDENT_CATEGORY[i.category]}: ${i.description.trim()}`.slice(0, 200),
        category: ticketCategoryFor(i.category), urgent: true, source: "GUEST", incidentId: inc.id, reportedAt: reported,
      }, now);
      await tx.update(guestIncidents).set({ ticketId: t.id }).where(eq(guestIncidents.id, inc.id));
      return { ...inc, ticketId: t.id };
    }
    return inc;
  });
}

const ticketCategoryFor = (c: string) => ({ ACCESS: "LOCK", WIFI: "DEVICE", AC: "AC", POWER_WATER: "WATER" } as Record<string, string>)[c] ?? "OTHER";

export async function resolveIncident(db: DB, user: SessionUser, id: string, opts: { roomChanged?: boolean; note?: string | null; resolvedAt?: Date | null }, now = new Date()) {
  await assertPosition(db, user, "CSKH", "MANAGER", "SUPERVISOR");
  const [inc] = await db.select().from(guestIncidents).where(eq(guestIncidents.id, id)).limit(1);
  if (!inc) throw notFound("Không tìm thấy sự cố");
  await assertProperty(db, user, inc.propertyId);
  const at = opts.resolvedAt && !Number.isNaN(opts.resolvedAt.getTime()) ? opts.resolvedAt : now;
  if (at < inc.guestReportedAt) throw badRequest("Giờ xử lý xong phải sau giờ khách báo");
  await db.update(guestIncidents).set({
    resolvedAt: at, resolvedById: user.id, roomChanged: !!opts.roomChanged, resolutionNote: opts.note?.trim() || null,
  }).where(eq(guestIncidents.id, id));
}

export async function listIncidents(db: DB, user: SessionUser, opts: { openOnly?: boolean; since?: Date } = {}, now = new Date()) {
  const ids = await allowedPropertyIds(db, user);
  if (!ids.length) return [];
  const conds = [inArray(guestIncidents.propertyId, ids)];
  if (opts.openOnly) conds.push(isNull(guestIncidents.resolvedAt));
  if (opts.since) conds.push(gte(guestIncidents.createdAt, opts.since));
  const rows = await db.select({
    id: guestIncidents.id, propertyId: guestIncidents.propertyId, propertyName: properties.name, roomName: rooms.name, category: guestIncidents.category,
    description: guestIncidents.description, guestReportedAt: guestIncidents.guestReportedAt, handler: guestIncidents.handler,
    resolvedAt: guestIncidents.resolvedAt, roomChanged: guestIncidents.roomChanged, resolutionNote: guestIncidents.resolutionNote, ticketId: guestIncidents.ticketId,
  }).from(guestIncidents)
    .innerJoin(properties, eq(properties.id, guestIncidents.propertyId))
    .leftJoin(rooms, eq(rooms.id, guestIncidents.roomId))
    .where(and(...conds))
    .orderBy(desc(guestIncidents.guestReportedAt));
  return rows.map((r) => ({ ...r, minutes: Math.round(((r.resolvedAt ?? now).getTime() - r.guestReportedAt.getTime()) / MIN) }));
}

// ---------- CSKH: phân loại đơn hủy ----------

/** Đơn hủy có ngày nhận phòng từ `days` ngày trước tới 30 ngày tới, kèm phân loại nếu đã có. */
export async function recentCancellations(db: DB, user: SessionUser, days = 7, today = D.todayVN()) {
  if (!can(user, "viewBookings")) return [];
  const ids = await allowedPropertyIds(db, user);
  if (!ids.length) return [];
  const rows = await db.select({
    id: bookings.id, propertyName: properties.name, roomName: rooms.name, channel: bookings.channel, checkIn: bookings.checkIn,
    rentalType: bookings.rentalType, byWhom: cancelTags.byWhom, reason: cancelTags.reason,
  }).from(bookings)
    .innerJoin(properties, eq(properties.id, bookings.propertyId))
    .innerJoin(rooms, eq(rooms.id, bookings.roomId))
    .leftJoin(cancelTags, eq(cancelTags.bookingId, bookings.id))
    .where(and(eq(bookings.status, "CANCELLED"), inArray(bookings.propertyId, ids), gte(bookings.checkIn, D.addDays(today, -days)), lte(bookings.checkIn, D.addDays(today, 30))))
    .orderBy(desc(bookings.checkIn));
  return rows;
}

export async function tagCancellation(db: DB, user: SessionUser, bookingId: string, byWhom: string, reason?: string | null) {
  await assertPosition(db, user, "CSKH", "MANAGER");
  if (byWhom !== "GUEST" && byWhom !== "HOST") throw badRequest("Chọn khách hủy hay chủ nhà hủy");
  const [b] = await db.select({ propertyId: bookings.propertyId, status: bookings.status }).from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!b) throw notFound("Không tìm thấy đơn");
  await assertProperty(db, user, b.propertyId);
  if (b.status !== "CANCELLED") throw badRequest("Đơn này chưa hủy");
  const v = { bookingId, byWhom, reason: reason?.trim() || null, taggedById: user.id, taggedAt: new Date() };
  await db.insert(cancelTags).values(v).onConflictDoUpdate({ target: cancelTags.bookingId, set: v });
}

// ---------- Kỹ thuật: phiếu sửa chữa ----------

export interface TicketInput {
  propertyId: string;
  roomId?: string | null;
  title: string;
  category?: string;
  urgent?: boolean;
  source?: "GUEST" | "STAFF" | "PERIODIC";
  incidentId?: string | null;
  reportedAt?: Date | null;
  assigneeId?: string | null;
}

async function insertTicket(db: DB, user: SessionUser, i: TicketInput, now = new Date()) {
  const category = i.category && i.category in TICKET_CATEGORY ? i.category : "OTHER";
  // Tái phát: cùng phòng (hoặc cùng cơ sở nếu không gắn phòng), cùng loại, phiếu trước đóng trong 30 ngày
  const [prev] = await db.select({ id: maintenanceTickets.id }).from(maintenanceTickets).where(and(
    eq(maintenanceTickets.propertyId, i.propertyId),
    i.roomId ? eq(maintenanceTickets.roomId, i.roomId) : isNull(maintenanceTickets.roomId),
    eq(maintenanceTickets.category, category),
    isNotNull(maintenanceTickets.completedAt),
    gte(maintenanceTickets.completedAt, new Date(now.getTime() - RECUR_DAYS * DAY)),
  )).orderBy(desc(maintenanceTickets.completedAt)).limit(1);
  const [row] = await db.insert(maintenanceTickets).values({
    propertyId: i.propertyId, roomId: i.roomId || null, title: i.title.trim().slice(0, 200), category, urgent: !!i.urgent,
    source: i.source ?? "STAFF", incidentId: i.incidentId ?? null, reportedAt: i.reportedAt ?? now, createdById: user.id,
    assigneeId: i.assigneeId || null, recurredFromId: category === "OTHER" ? null : (prev?.id ?? null),
  }).returning();
  return row;
}

export async function createTicket(db: DB, user: SessionUser, i: TicketInput, now = new Date()) {
  await assertPosition(db, user, "TECH", "CSKH", "SUPERVISOR", "MANAGER", "CLEANER");
  await assertProperty(db, user, i.propertyId);
  await assertRoom(db, i.propertyId, i.roomId);
  if (!i.title.trim()) throw badRequest("Nhập việc cần sửa");
  if (i.assigneeId && (await positionOf(db, i.assigneeId)) !== "TECH") throw badRequest("Chỉ giao phiếu cho người ở vị trí Kỹ thuật");
  return insertTicket(db, user, i, now);
}

async function myTicket(db: DB, user: SessionUser, id: string) {
  await assertPosition(db, user, "TECH", "MANAGER");
  const [t] = await db.select().from(maintenanceTickets).where(eq(maintenanceTickets.id, id)).limit(1);
  if (!t) throw notFound("Không tìm thấy phiếu");
  await assertProperty(db, user, t.propertyId);
  // Thợ (kể cả thợ ngoài có tài khoản) chỉ làm phiếu giao cho mình hoặc phiếu chưa ai nhận
  const pos = await positionOf(db, user.id);
  if (user.role !== "ADMIN" && pos === "TECH" && t.assigneeId && t.assigneeId !== user.id) throw notFound("Không tìm thấy phiếu");
  if (t.completedAt) throw badRequest("Phiếu đã đóng");
  return t;
}

export async function acceptTicket(db: DB, user: SessionUser, id: string, now = new Date()) {
  const t = await myTicket(db, user, id);
  await db.update(maintenanceTickets).set({ assigneeId: t.assigneeId ?? user.id, acceptedAt: t.acceptedAt ?? now }).where(eq(maintenanceTickets.id, id));
}

/** Đã có mặt tại phòng: bắt buộc một ảnh chụp tại chỗ, app ghi giờ (KPI 19). */
export async function arriveTicket(db: DB, user: SessionUser, id: string, photoUrl: string, now = new Date()) {
  const t = await myTicket(db, user, id);
  if (!photoUrl) throw badRequest("Chụp một ảnh tại phòng");
  await db.update(maintenanceTickets).set({
    assigneeId: t.assigneeId ?? user.id, acceptedAt: t.acceptedAt ?? now, arrivedAt: t.arrivedAt ?? now, arrivedPhotoUrl: photoUrl,
  }).where(eq(maintenanceTickets.id, id));
}

export interface CloseTicketInput {
  cause: string;
  fixNote: string;
  cost?: number;
  invoicePhotoUrl?: string | null;
  beforePhotoUrl?: string | null;
  afterPhotoUrl?: string | null;
  needRevisit?: boolean;
}

/** Đóng phiếu. Có chi phí thì tạo một khoản chi chờ duyệt ở mục Chi phí (loại sửa chữa của cơ sở). */
export async function closeTicket(db: DB, user: SessionUser, id: string, i: CloseTicketInput, now = new Date()) {
  const t = await myTicket(db, user, id);
  if (!(i.cause in TICKET_CAUSE)) throw badRequest("Chọn nguyên nhân");
  if (!i.fixNote.trim()) throw badRequest("Ghi đã làm gì");
  if (!i.afterPhotoUrl) throw badRequest("Chụp ảnh sau khi sửa");
  const cost = Math.max(0, Math.round(i.cost ?? 0));
  if (cost > 0 && !i.invoicePhotoUrl) throw badRequest("Có chi phí thì chụp hoá đơn");
  return db.transaction(async (tx) => {
    let expenseId: string | null = null;
    if (cost > 0) {
      const cats = await tx.select({ id: expenseCategories.id, name: expenseCategories.name }).from(expenseCategories)
        .where(and(eq(expenseCategories.scope, "DIRECT"), eq(expenseCategories.active, true)));
      const cat = cats.find((c) => REPAIR_COST_RE.test(c.name));
      if (!cat) throw badRequest("Chưa có loại chi phí sửa chữa: nhờ Admin tạo loại chi phí có chữ \"sửa chữa\"");
      const [room] = t.roomId ? await tx.select({ name: rooms.name }).from(rooms).where(eq(rooms.id, t.roomId)).limit(1) : [];
      const day = D.todayVN(now);
      const [e] = await tx.insert(expenses).values({
        propertyId: t.propertyId, categoryId: cat.id, month: D.monthOf(day), incurredOn: day, amount: cost,
        description: `Sửa chữa${room ? ` phòng ${room.name}` : ""}: ${t.title}`.slice(0, 300),
        receiptUrls: i.invoicePhotoUrl ? [i.invoicePhotoUrl] : [], createdById: user.id,
      }).returning({ id: expenses.id });
      expenseId = e.id;
    }
    await tx.update(maintenanceTickets).set({
      assigneeId: t.assigneeId ?? user.id, acceptedAt: t.acceptedAt ?? now, arrivedAt: t.arrivedAt ?? now, completedAt: now,
      cause: i.cause, fixNote: i.fixNote.trim(), cost, invoicePhotoUrl: i.invoicePhotoUrl || null,
      beforePhotoUrl: i.beforePhotoUrl || null, afterPhotoUrl: i.afterPhotoUrl, needRevisit: !!i.needRevisit, expenseId,
    }).where(eq(maintenanceTickets.id, id));
    // Phiếu từ sự cố khách: đóng phiếu thì sự cố cũng xong nếu CSKH chưa đóng
    if (t.incidentId) {
      await tx.update(guestIncidents).set({ resolvedAt: now, resolvedById: user.id, resolutionNote: `Kỹ thuật: ${i.fixNote.trim()}`.slice(0, 500) })
        .where(and(eq(guestIncidents.id, t.incidentId), isNull(guestIncidents.resolvedAt)));
    }
    return { expenseId };
  });
}

export async function listTickets(db: DB, user: SessionUser, opts: { openOnly?: boolean; since?: Date; mineOnly?: boolean } = {}, now = new Date()) {
  const ids = await allowedPropertyIds(db, user);
  if (!ids.length) return [];
  const conds = [inArray(maintenanceTickets.propertyId, ids)];
  if (opts.openOnly) conds.push(isNull(maintenanceTickets.completedAt));
  if (opts.since) conds.push(gte(maintenanceTickets.reportedAt, opts.since));
  const rows = await db.select({
    id: maintenanceTickets.id, propertyId: maintenanceTickets.propertyId, propertyName: properties.name, roomName: rooms.name, title: maintenanceTickets.title,
    category: maintenanceTickets.category, urgent: maintenanceTickets.urgent, source: maintenanceTickets.source, reportedAt: maintenanceTickets.reportedAt,
    assigneeId: maintenanceTickets.assigneeId, assigneeName: users.name, acceptedAt: maintenanceTickets.acceptedAt, arrivedAt: maintenanceTickets.arrivedAt,
    completedAt: maintenanceTickets.completedAt, cost: maintenanceTickets.cost, recurredFromId: maintenanceTickets.recurredFromId,
    fixNote: maintenanceTickets.fixNote, incidentId: maintenanceTickets.incidentId,
  }).from(maintenanceTickets)
    .innerJoin(properties, eq(properties.id, maintenanceTickets.propertyId))
    .leftJoin(rooms, eq(rooms.id, maintenanceTickets.roomId))
    .leftJoin(users, eq(users.id, maintenanceTickets.assigneeId))
    .where(and(...conds))
    .orderBy(desc(maintenanceTickets.urgent), asc(maintenanceTickets.reportedAt));
  const pos = await positionOf(db, user.id);
  const visible = opts.mineOnly || (pos === "TECH" && user.role !== "ADMIN") ? rows.filter((r) => !r.assigneeId || r.assigneeId === user.id) : rows;
  return visible.map((r) => ({
    ...r,
    ageDays: Math.floor((now.getTime() - r.reportedAt.getTime()) / DAY),
    /** Phút còn lại tới mốc có mặt 2h (âm = đã quá). Chỉ phiếu khẩn chưa có mặt. */
    arriveLeftMin: r.urgent && !r.arrivedAt ? Math.round((r.reportedAt.getTime() + URGENT_ARRIVE_HOURS * HOUR - now.getTime()) / MIN) : null,
  }));
}

export async function techUsers(db: DB) {
  return db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.position, "TECH"), eq(users.active, true))).orderBy(asc(users.name));
}

// ---------- Tổng quan cho quản lý ----------

export type KpiTone = "ok" | "warn" | "bad" | "none";
export interface WorkKpi { n: number; name: string; value: string; target: string; tone: KpiTone; note?: string }

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/**
 * Tổng quan Báo cáo công việc trong kỳ [from, to] (ngày VN, gồm cả hai đầu): chỉ số tính từ dữ liệu mới
 * (phiếu kiểm, sự cố khách, phiếu sửa chữa, phân loại hủy, báo cáo cuối ca). KPI tài chính, đánh giá, thời gian dọn
 * vẫn ở Bảng KPI.
 */
export async function workOverview(db: DB, user: SessionUser, from: string, to: string, now = new Date()) {
  if (!can(user, "assignTask") && !can(user, "admin")) throw forbidden();
  const ids = await allowedPropertyIds(db, user);
  const start = vnDayRange(from).from;
  const end = vnDayRange(to).to;
  const none = { kpis: [] as WorkKpi[], people: [], alerts: [], tiles: { reportsIn: 0, reportsDue: 0, openIncidents: 0, openTickets: 0, oldTickets: 0, awaiting: 0 } };
  if (!ids.length) return none;

  const [insp, incs, tix, cancels, reports, staff, shifts, propCount] = await Promise.all([
    db.select({ kind: roomInspections.kind, passed: roomInspections.passed, firstAttempt: roomInspections.firstAttempt, propertyId: roomInspections.propertyId })
      .from(roomInspections).where(and(inArray(roomInspections.propertyId, ids), gte(roomInspections.createdAt, start), lt(roomInspections.createdAt, end))),
    db.select({ category: guestIncidents.category, guestReportedAt: guestIncidents.guestReportedAt, resolvedAt: guestIncidents.resolvedAt, roomChanged: guestIncidents.roomChanged })
      .from(guestIncidents).where(and(inArray(guestIncidents.propertyId, ids), gte(guestIncidents.guestReportedAt, start), lt(guestIncidents.guestReportedAt, end))),
    db.select({
      urgent: maintenanceTickets.urgent, reportedAt: maintenanceTickets.reportedAt, arrivedAt: maintenanceTickets.arrivedAt, completedAt: maintenanceTickets.completedAt,
      cost: maintenanceTickets.cost, recurredFromId: maintenanceTickets.recurredFromId, propertyId: maintenanceTickets.propertyId, incidentId: maintenanceTickets.incidentId,
    }).from(maintenanceTickets).where(and(inArray(maintenanceTickets.propertyId, ids), lt(maintenanceTickets.reportedAt, end))),
    db.select({ byWhom: cancelTags.byWhom }).from(cancelTags).innerJoin(bookings, eq(bookings.id, cancelTags.bookingId))
      .where(and(inArray(bookings.propertyId, ids), gte(bookings.checkIn, from), lte(bookings.checkIn, to))),
    db.select({ userId: shiftReports.userId, date: shiftReports.date, submittedAt: shiftReports.submittedAt, summary: shiftReports.summary, unfinished: shiftReports.unfinished, handover: shiftReports.handover })
      .from(shiftReports).where(and(gte(shiftReports.date, from), lte(shiftReports.date, to))),
    db.select({ id: users.id, name: users.name, position: users.position }).from(users).where(and(eq(users.active, true), isNotNull(users.position), ne(users.position, "MANAGER"))),
    db.select({ userId: attendance.userId, date: attendance.date, propertyId: attendance.propertyId }).from(attendance)
      .where(and(inArray(attendance.propertyId, ids), gte(attendance.date, from), lte(attendance.date, to))),
    Promise.resolve(ids.length),
  ]);

  const accept = insp.filter((i) => i.kind === "ACCEPT" && i.firstAttempt);
  const spot = insp.filter((i) => i.kind === "SPOT");
  const spotProps = new Set(spot.map((s) => s.propertyId)).size;
  const accessInc = incs.filter((i) => i.category === "ACCESS" && i.resolvedAt);
  const accessMin = accessInc.map((i) => Math.round((i.resolvedAt!.getTime() - i.guestReportedAt.getTime()) / MIN));
  const lateNoChange = incs.filter((i) => {
    const mins = ((i.resolvedAt ?? now).getTime() - i.guestReportedAt.getTime()) / MIN;
    return mins > ROOM_CHANGE_MIN && !i.roomChanged;
  }).length;
  const inPeriod = (d: Date | null) => !!d && d >= start && d < end;
  const urgentT = tix.filter((t) => t.urgent && t.reportedAt >= start);
  const urgentOk = urgentT.filter((t) => t.arrivedAt && t.arrivedAt.getTime() - t.reportedAt.getTime() <= URGENT_ARRIVE_HOURS * HOUR).length;
  const recurred = tix.filter((t) => t.reportedAt >= start && t.recurredFromId).length;
  const cost = tix.filter((t) => inPeriod(t.completedAt)).reduce((s, t) => s + t.cost, 0);
  const months = Math.max(1, (D.diffDays(to, from) + 1) / 30);
  const budget = Math.round(REPAIR_BUDGET_PER_PROPERTY * propCount * months);
  const hostCancels = cancels.filter((c) => c.byWhom === "HOST").length;

  const tone = (ok: boolean | null, warn = false): KpiTone => (ok === null ? "none" : ok ? "ok" : warn ? "warn" : "bad");
  const p11 = pct(accept.filter((a) => a.passed).length, accept.length);
  const p9 = pct(spot.filter((s) => s.passed).length, spot.length);
  const p14 = pct(accessMin.filter((m) => m <= INCIDENT_TARGET_MIN).length, accessMin.length);
  const p19 = pct(urgentOk, urgentT.length);
  const kpis: WorkKpi[] = [
    { n: 9, name: "Phòng đạt khi kiểm đột xuất", target: "≥95%, mỗi cơ sở ≥1 lần/tuần", value: p9 === null ? "Chưa có phiếu" : `${p9}% · ${spotProps}/${propCount} cơ sở`, tone: tone(p9 === null ? null : p9 >= 95 && spotProps >= propCount, p9 !== null && p9 >= 90) },
    { n: 11, name: "Đạt ngay lần nghiệm thu đầu", target: "≥95%", value: p11 === null ? "Chưa có phiếu" : `${p11}% (${accept.length} phòng)`, tone: tone(p11 === null ? null : p11 >= 95, p11 !== null && p11 >= 90) },
    { n: 14, name: "Sự cố nhận phòng xử lý dưới 15 phút", target: "<15 phút", value: p14 === null ? "Chưa có sự cố" : `${p14}% · trung vị ${median(accessMin)} phút`, tone: tone(p14 === null ? null : p14 >= 95, p14 !== null && p14 >= 80), note: lateNoChange ? `${lateNoChange} sự cố quá 30 phút chưa đổi phòng` : undefined },
    { n: 16, name: "Đơn chủ nhà hủy", target: "0", value: `${hostCancels} đơn`, tone: tone(hostCancels === 0) },
    { n: 19, name: "Sự cố khẩn có mặt trong 2 giờ", target: "100%", value: p19 === null ? "Chưa có phiếu khẩn" : `${urgentOk}/${urgentT.length}`, tone: tone(p19 === null ? null : p19 === 100, p19 !== null && p19 >= 80) },
    { n: 20, name: "Lỗi tái phát trong 30 ngày", target: "0", value: `${recurred} phiếu`, tone: tone(recurred === 0) },
    { n: 21, name: "Chi phí sửa chữa so với ngân sách", target: `≤ ${fmtM(budget)}`, value: `${fmtM(cost)} / ${fmtM(budget)}`, tone: tone(cost <= budget, cost <= budget * 1.1) },
  ];

  // Người theo vị trí: có ca hoặc có báo cáo trong kỳ; thiếu báo cáo cuối ca là cảnh báo
  const days = D.eachDay(from, to > D.todayVN(now) ? D.todayVN(now) : to);
  const people = staff.filter((s) => s.position).map((s) => {
    const worked = new Set(shifts.filter((x) => x.userId === s.id).map((x) => x.date));
    const mine = reports.filter((r) => r.userId === s.id);
    mine.forEach((r) => worked.add(r.date));
    // CSKH và kỹ thuật không chấm công theo cơ sở: tính mỗi ngày trong kỳ là một ngày làm
    const due = s.position === "CSKH" ? days.length : worked.size;
    return { id: s.id, name: s.name, position: s.position as Position, reports: mine.length, due, last: mine.sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime())[0] ?? null };
  }).filter((p) => p.due > 0 || p.reports > 0).sort((a, b) => a.position.localeCompare(b.position) || a.name.localeCompare(b.name));

  const openIncidents = incs.filter((i) => !i.resolvedAt).length;
  const openT = tix.filter((t) => !t.completedAt);
  const awaiting = can(user, "workTask") ? (await awaitingAcceptance(db, user, to > D.todayVN(now) ? D.todayVN(now) : to)).length : 0;
  const alerts: { tone: "bad" | "warn"; text: string }[] = [];
  for (const t of openT) {
    if (t.urgent && !t.arrivedAt && now.getTime() - t.reportedAt.getTime() > URGENT_ARRIVE_HOURS * HOUR) alerts.push({ tone: "bad", text: "Phiếu sửa chữa khẩn quá 2 giờ chưa có mặt" });
  }
  if (lateNoChange) alerts.push({ tone: "bad", text: `${lateNoChange} sự cố khách quá 30 phút mà chưa đổi phòng` });
  const old = openT.filter((t) => now.getTime() - t.reportedAt.getTime() > DAY).length;
  if (old) alerts.push({ tone: "warn", text: `${old} phiếu sửa chữa mở quá 24 giờ` });
  const missing = people.filter((p) => p.reports < p.due);
  for (const p of missing.slice(0, 8)) alerts.push({ tone: "warn", text: `${p.name} (${POSITIONS[p.position]}) thiếu ${p.due - p.reports} báo cáo cuối ca` });
  if (spotProps < propCount && days.length >= 7) alerts.push({ tone: "warn", text: `${propCount - spotProps} cơ sở chưa được kiểm đột xuất trong kỳ` });

  return {
    kpis,
    people,
    alerts,
    tiles: {
      reportsIn: people.reduce((s, p) => s + p.reports, 0), reportsDue: people.reduce((s, p) => s + p.due, 0),
      openIncidents, openTickets: openT.length, oldTickets: old, awaiting,
    },
  };
}

export const fmtM = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tr` : `${Math.round(v / 1000).toLocaleString("vi-VN")}k`);
