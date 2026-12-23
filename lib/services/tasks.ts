// Công việc, checklist, chấm công (Đặc tả 7.5, 7.6).
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import * as D from "../domain";
import type { DB } from "../db";
import { attendance, bookings, checklistResults, properties, rooms, shiftReports, tasks, userPropertyAccess, users } from "../db/schema";
import { cleaningChecklistFor } from "./checklists";
import { allowedPropertyIds, assertPropertyAccess, badRequest, can, forbidden, notFound, requirePermission, type SessionUser } from "../auth/access";
import { isCskh } from "../auth/kinds";
import { getSetting } from "./settings";

export const DEFAULT_CHECKLIST = [
  "Thay ga, vỏ gối, khăn tắm",
  "Hút bụi, lau sàn",
  "Vệ sinh nhà tắm, bồn cầu",
  "Bổ sung nước, trà, đồ vệ sinh cá nhân",
  "Kiểm tra điều hòa, đèn, remote",
  "Đổ rác, thay túi rác",
  "Chụp ảnh phòng sau khi dọn",
];

/** Một mục checklist. needPhoto: mục bắt buộc có ảnh; photo: ảnh đã chụp cho mục đó (dạng "bucket/đường-dẫn"). */
export interface ChecklistItem {
  item: string;
  done: boolean;
  note?: string;
  needPhoto?: boolean;
  /** Mục cho phép quay video thay ảnh (ví dụ thử Netflix). photo khi đó là đường dẫn video (.mp4/.mov…). */
  allowVideo?: boolean;
  photo?: string | null;
  /** Hướng dẫn ngắn và ảnh mẫu, chép từ mẫu checklist lúc tạo việc (lib/services/checklists.ts). */
  hint?: string;
  sample?: string;
}

/**
 * Checklist dọn phòng 10 phút (Unixstay, Tờ A) — làm mỗi lần dọn sau khi khách trả phòng.
 * Mục có máy ảnh bắt buộc chụp theo "Mẫu chụp ảnh & video báo cáo", thiếu ảnh thì không hoàn thành được.
 * Quy tắc dừng: mọi mục không đạt phải xử lý xong trước khi giao phòng.
 */
export const CLEANING_CHECKLIST: ChecklistItem[] = [
  // A. Phòng ngủ
  { item: "Vỏ chăn-ga-gối thay mới: không vết bẩn, không tóc, không hôi, nhăn dưới 40%", done: false, needPhoto: true,
    hint: "Ảnh cận cảnh giường: đứng cuối giường, chụp chéo 30–45° dọc mặt giường lên đến gối, thấy rõ ga và gối." },
  { item: "Điều hòa: bật, mát rõ sau 5 phút · điều khiển có pin", done: false, needPhoto: true,
    hint: "Chụp cận remote hoặc cục lạnh đang hiện đèn báo bật và nhiệt độ cài đặt." },
  { item: "Wifi vào được, máy chiếu/TV mở Netflix xem thử 1 phim", done: false, needPhoto: true, allowVideo: true,
    hint: "Bật máy → mở Netflix → chọn phim bấm play. Bấm \"Quay video\" quay 10–15 giây màn hình đang phát (không quay được thì chụp ảnh)." },
  // B. Bếp
  { item: "Bếp từ, ấm siêu tốc, máy hút mùi: bật thử, có hoạt động", done: false, needPhoto: true,
    hint: "Ảnh toàn cảnh khu bếp: đứng đối diện, chụp ngang tầm mắt lấy đủ 3 thiết bị và mặt bếp trong một khung." },
  { item: "Tủ lạnh: làm lạnh, sạch, không còn đồ thừa", done: false, needPhoto: true,
    hint: "Mở hết cửa tủ lạnh, đứng thẳng phía trước chụp toàn bộ khoang bên trong." },
  // C. Nhà tắm
  { item: "Giấy vệ sinh: 01 cuộn (cuộn đang dùng dưới ½ thì thêm 1 cuộn mới)", done: false },
  { item: "Dầu gội & sữa tắm: còn trên ⅓ bình (dưới ⅓ thì đổ đầy)", done: false },
  { item: "Bàn chải 2 cái còn nguyên túi · kem đánh răng", done: false },
  { item: "Khăn tắm 2 cái sạch, không ẩm ướt, không hôi", done: false, needPhoto: true,
    hint: "Một ảnh chung đồ dùng nhà tắm: giấy vệ sinh, dầu gội & sữa tắm, bàn chải + kem, khăn tắm — đếm được rõ số lượng." },
  { item: "Bồn rửa, bồn cầu, sàn: sạch, khô, không tóc, không mùi hôi", done: false, needPhoto: true,
    hint: "Ảnh toàn cảnh nhà tắm: đứng tại cửa, lấy đủ bồn cầu, bồn rửa và sàn trong một khung." },
  { item: "Lòng bồn cầu: sạch, không ố vàng", done: false, needPhoto: true,
    hint: "Mở nắp, chụp từ trên xuống nhìn thẳng vào lòng bồn, đủ sáng. Đây là chỗ khách hay khiếu nại nhất." },
  { item: "Nước nóng vòi sen: mở thử, có nước nóng", done: false, needPhoto: true,
    hint: "Mở vòi sen hết cỡ nóng, chụp thấy rõ hơi nước. Theo mẫu cần quay video 10 giây (hứng tay, nói \"nước đã nóng\"), gửi qua kênh của cơ sở." },
  // D. Khoá an toàn và báo cáo
  { item: "Khoá cửa dễ khoá, không kẹt, không hỏng · khoá lại, cất chìa vào hộp khoá", done: false, needPhoto: true,
    hint: "Mở nắp hộp khoá, chụp rõ số phòng trên hộp và trên chìa, lấy được cửa phòng đã đóng kín phía sau." },
  { item: "Báo cáo: ảnh toàn cảnh phòng lúc rời đi · ghi vấn đề phát hiện vào ghi chú (nếu có)", done: false, needPhoto: true,
    hint: "Đứng tại cửa ra vào, bật đủ đèn, chụp thẳng vào trong lấy đủ giường và phần lớn phòng. Mục nào không đạt phải xử lý xong trước khi giao phòng." },
];

/** Checklist mới cho việc vừa tạo: dọn phòng dùng checklist có ảnh, loại khác dùng danh sách cũ. */
export const newChecklist = (type: string): ChecklistItem[] =>
  type === "CLEANING" ? CLEANING_CHECKLIST.map((c) => ({ ...c })) : DEFAULT_CHECKLIST.map((item) => ({ item, done: false }));

/**
 * Lý do chưa hoàn thành được (null = đủ điều kiện). Checklist có mục bắt buộc ảnh thì mỗi mục đó phải có ảnh riêng;
 * checklist cũ (không đánh dấu mục ảnh) giữ quy tắc cũ: dọn phòng/bảo trì cần ít nhất một ảnh nghiệm thu.
 */
export function completionBlocker(type: string, photoUrls: string[], results: ChecklistItem[] | null | undefined): string | null {
  const list = results ?? [];
  const missingTicks = list.filter((r) => !r.done).length;
  const photoItems = list.filter((r) => r.needPhoto);
  if (photoItems.length) {
    const missingPhotos = photoItems.filter((r) => !r.photo).length;
    if (!missingTicks && !missingPhotos) return null;
    return `Còn thiếu ${[missingTicks ? `${missingTicks} việc chưa tick` : "", missingPhotos ? `${missingPhotos} ảnh bắt buộc` : ""].filter(Boolean).join(", ")}`;
  }
  if (["CLEANING", "MAINTENANCE"].includes(type) && !photoUrls.length) return "Cần ít nhất một ảnh nghiệm thu trước khi hoàn thành";
  if (missingTicks) return "Tick đủ các mục checklist trước khi hoàn thành";
  return null;
}

type TaskInsert = typeof tasks.$inferInsert;

export async function listTasks(db: DB, user: SessionUser, opts: { from?: Date; to?: Date } = {}) {
  requirePermission(user, "workTask");
  const pids = await allowedPropertyIds(db, user);
  if (!pids.length) return [];
  const conds = [inArray(tasks.propertyId, pids)];
  if (user.role === "HOUSEKEEPER") conds.push(eq(tasks.assigneeId, user.id));
  if (opts.from) conds.push(gte(tasks.dueAt, opts.from));
  if (opts.to) conds.push(lte(tasks.dueAt, opts.to));
  return db.select().from(tasks).where(and(...conds)).orderBy(asc(tasks.dueAt));
}

export async function createTask(db: DB, user: SessionUser, input: Omit<TaskInsert, "id" | "assignedById" | "status">) {
  requirePermission(user, "assignTask");
  await assertPropertyAccess(db, user, input.propertyId);
  if (!input.title?.trim()) throw badRequest("Nhập tên việc");
  if (input.assigneeId) {
    const [a] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .leftJoin(userPropertyAccess, and(eq(userPropertyAccess.userId, users.id), eq(userPropertyAccess.propertyId, input.propertyId)))
      .where(and(eq(users.id, input.assigneeId), or(eq(users.role, "ADMIN"), eq(userPropertyAccess.propertyId, input.propertyId))))
      .limit(1);
    if (!a) throw badRequest("Người làm không được gán cơ sở này");
  }
  const [t] = await db.insert(tasks).values({ ...input, assignedById: user.id, status: "TODO" }).returning();
  if (t.type === "CLEANING") await db.insert(checklistResults).values({ taskId: t.id, results: await cleaningChecklistFor(db, t.propertyId) });
  return t;
}

/**
 * Buồng phòng đang có ca hôm nay tại cơ sở (ca chính hoặc ca hỗ trợ). Người sang hỗ trợ cơ sở khác
 * làm được việc dọn phòng ở đó như nhân viên của cơ sở.
 */
export async function onShiftAt(db: DB, userId: string, propertyId: string, today = D.todayVN()) {
  const [a] = await db.select({ id: attendance.id }).from(attendance)
    .where(and(eq(attendance.userId, userId), eq(attendance.date, today), eq(attendance.propertyId, propertyId))).limit(1);
  return !!a;
}

export async function loadTaskForWork(db: DB, user: SessionUser, id: string) {
  const [t] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  if (!t) throw notFound("Không tìm thấy việc");
  if (can(user, "assignTask")) {
    await assertPropertyAccess(db, user, t.propertyId);
    return t;
  }
  const own = (await allowedPropertyIds(db, user)).includes(t.propertyId);
  // Dọn phòng không phụ thuộc người được giao: mọi nhân viên của cơ sở (hoặc đang có ca hỗ trợ ở đó) đều
  // bắt đầu dọn, tick checklist, chụp ảnh và hoàn thành được. Người được giao việc khác cũng theo quy tắc này.
  if (t.assigneeId === user.id || t.type === "CLEANING") {
    if (!own && !(await onShiftAt(db, user.id, t.propertyId))) throw notFound("Không tìm thấy việc");
    return t;
  }
  if (!own) throw notFound("Không tìm thấy việc");
  throw forbidden("Việc này không giao cho bạn");
}

export async function updateChecklist(db: DB, user: SessionUser, taskId: string, input: { item: string; done: boolean; note?: string }[]) {
  const t = await loadTaskForWork(db, user, taskId);
  if (t.status === "DONE") throw badRequest("Việc đã hoàn thành");
  // Giữ cờ bắt buộc ảnh và ảnh đã chụp của từng mục: form ở trang Công việc chỉ gửi tên mục và trạng thái tick
  const [cur] = await db.select().from(checklistResults).where(eq(checklistResults.taskId, taskId)).limit(1);
  const prev = new Map(((cur?.results ?? []) as ChecklistItem[]).map((r) => [r.item, r]));
  const results = input.map((r) => ({ ...prev.get(r.item), ...r }));
  await db.insert(checklistResults).values({ taskId, results }).onConflictDoUpdate({ target: checklistResults.taskId, set: { results } });
  if (t.status === "TODO") await db.update(tasks).set({ status: "IN_PROGRESS", startedAt: sql`coalesce(${tasks.startedAt}, now())` }).where(eq(tasks.id, taskId));
}

export async function addTaskPhoto(db: DB, user: SessionUser, taskId: string, url: string) {
  const t = await loadTaskForWork(db, user, taskId);
  await db.update(tasks).set({ photoUrls: [...t.photoUrls, url] }).where(eq(tasks.id, taskId));
}

export async function setTaskStatus(db: DB, user: SessionUser, taskId: string, status: "TODO" | "IN_PROGRESS" | "DONE" | "CANCELLED") {
  const t = await loadTaskForWork(db, user, taskId);
  if (status === "CANCELLED" && !can(user, "assignTask")) throw forbidden("Chỉ người giao việc được hủy");
  if (status === "DONE") {
    const [cl] = await db.select().from(checklistResults).where(eq(checklistResults.taskId, taskId)).limit(1);
    const why = completionBlocker(t.type, t.photoUrls, cl?.results as ChecklistItem[] | undefined);
    if (why) throw badRequest(why);
  }
  const done = status === "DONE";
  await db.update(tasks).set({ status, completedAt: done ? new Date() : null, completedById: done ? user.id : null, ...(status === "IN_PROGRESS" ? { startedAt: sql`coalesce(${tasks.startedAt}, now())` } : status === "TODO" ? { startedAt: null } : {}) }).where(eq(tasks.id, taskId));
  // Việc định kỳ: hoàn thành thì sinh lần kế tiếp
  if (status === "DONE" && t.recurrenceRule?.startsWith("monthly:")) {
    const dueVN = new Date(t.dueAt.getTime() + 7 * 3600_000).toISOString();
    const nm = D.nextMonth(dueVN.slice(0, 7));
    const day = Math.min(Number(t.recurrenceRule.split(":")[1]), D.daysInMonth(nm));
    const next = new Date(`${nm}-${String(day).padStart(2, "0")}T${dueVN.slice(11, 19)}+07:00`);
    const { id: _id, completedAt: _c, photoUrls: _p, status: _s, startedAt: _st, ...rest } = t;
    await db.insert(tasks).values({ ...rest, dueAt: next, status: "TODO", photoUrls: [] });
  }
}

/**
 * Sinh việc dọn phòng cho các đơn trả phòng trong khoảng ngày (job hằng ngày).
 * Ngày trả phòng theo giờ thật từ Dayladau (thuê giờ trả trong ngày), không có giờ thì theo cột ngày.
 * Hạn dọn: giờ khách kế tiếp vào phòng đó trong ngày nếu sớm hơn giờ dọn chuẩn (cleaningDueHour);
 * khách trả phòng muộn hơn giờ chuẩn mà không có khách mới thì hạn là 2 giờ sau khi trả.
 */
type CleaningCfg = { hour: string; inH: string; outH: string };
async function cleaningCfg(db: DB): Promise<CleaningCfg> {
  const [hour, inH, outH] = await Promise.all([getSetting(db, "cleaningDueHour"), getSetting(db, "checkInHour"), getSetting(db, "checkOutHour")]);
  return { hour: hour || "14:00", inH: inH || "14:00", outH: outH || "12:00" };
}
const atVN = (d: string, hm: string) => new Date(`${d}T${hm}:00+07:00`);
const vnDay = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

/** Giờ khách trả phòng và hạn dọn: giờ khách kế tiếp vào cùng phòng trong ngày nếu sớm hơn giờ dọn chuẩn. */
async function cleaningDueOf(db: DB, b: { id: string; roomId: string; checkOut: string; checkOutAt: Date | null }, cfg: CleaningCfg) {
  const leaveAt = b.checkOutAt ?? atVN(b.checkOut, cfg.outH);
  const day = vnDay(leaveAt);
  const dayEnd = atVN(D.addDays(day, 1), "00:00");
  const nexts = await db.select({ checkIn: bookings.checkIn, checkInAt: bookings.checkInAt }).from(bookings).where(and(
    eq(bookings.roomId, b.roomId), eq(bookings.status, "CONFIRMED"), ne(bookings.id, b.id),
    or(and(gte(bookings.checkInAt, leaveAt), lt(bookings.checkInAt, dayEnd)), and(isNull(bookings.checkInAt), eq(bookings.checkIn, day))),
  ));
  const nextIn = nexts.map((x) => x.checkInAt ?? atVN(x.checkIn, cfg.inH)).filter((t) => t >= leaveAt).sort((x, y) => x.getTime() - y.getTime())[0];
  const standard = atVN(day, cfg.hour);
  let dueAt = nextIn && nextIn < standard ? nextIn : standard;
  if (dueAt < leaveAt) dueAt = nextIn ?? new Date(leaveAt.getTime() + 2 * 3600_000);
  return { leaveAt, dueAt };
}
const cleaningTitle = (roomName: string | undefined, guest: string | null) => `Dọn ${roomName ?? "phòng"} sau check-out – ${guest ?? "khách"}`;

/** Ghi vào việc dọn khi hệ thống đóng vì đơn đã hủy (không phải lượt dọn bị bỏ lỡ: không hiện ở bảng phòng, không tính trễ). */
export const BOOKING_CANCELLED_NOTE = "[Tự đóng] Đơn đã hủy, không còn lượt dọn này.";

/**
 * Giữ việc dọn khớp với đơn: đơn hủy thì đóng việc còn mở; đơn đổi phòng hoặc đổi giờ trả thì chuyển việc sang phòng mới
 * và tính lại hạn dọn. Việc đã xong không đụng tới. Phạm vi: các đơn cho trước, hoặc việc có hạn trong khoảng ngày.
 */
export async function reconcileCleaningTasks(db: DB, scope: { bookingIds: string[] } | { from: string; to: string }) {
  if ("bookingIds" in scope && !scope.bookingIds.length) return 0;
  const open = await db.select().from(tasks).where(and(
    eq(tasks.type, "CLEANING"), inArray(tasks.status, ["TODO", "IN_PROGRESS"]),
    "bookingIds" in scope ? inArray(tasks.bookingId, scope.bookingIds)
      : and(gte(tasks.dueAt, atVN(scope.from, "00:00")), lt(tasks.dueAt, atVN(D.addDays(scope.to, 1), "00:00"))),
  ));
  const ids = [...new Set(open.map((t) => t.bookingId).filter(Boolean) as string[])];
  if (!ids.length) return 0;
  const bs = new Map((await db.select().from(bookings).where(inArray(bookings.id, ids))).map((b) => [b.id, b]));
  const cfg = await cleaningCfg(db);
  let n = 0;
  for (const t of open) {
    const b = t.bookingId ? bs.get(t.bookingId) : undefined;
    if (!b) continue;
    if (b.status === "CANCELLED") {
      await db.update(tasks).set({ status: "CANCELLED", description: t.description ? `${t.description}\n${BOOKING_CANCELLED_NOTE}` : BOOKING_CANCELLED_NOTE }).where(eq(tasks.id, t.id));
      n++;
      continue;
    }
    const { dueAt } = await cleaningDueOf(db, b, cfg);
    if (t.roomId === b.roomId && t.propertyId === b.propertyId && t.dueAt.getTime() === dueAt.getTime()) continue;
    const [room] = await db.select({ name: rooms.name }).from(rooms).where(eq(rooms.id, b.roomId)).limit(1);
    await db.update(tasks).set({ roomId: b.roomId, propertyId: b.propertyId, dueAt, title: cleaningTitle(room?.name, b.guestName) }).where(eq(tasks.id, t.id));
    n++;
  }
  return n;
}

export async function generateCleaningTasks(db: DB, fromDate: string, toDate: string, createdBy = "SYSTEM") {
  // Trước khi tạo việc mới: đóng việc của đơn đã hủy, chuyển việc của đơn đổi phòng / đổi giờ
  await reconcileCleaningTasks(db, { from: D.addDays(fromDate, -1), to: D.addDays(toDate, 1) });
  const cfg = await cleaningCfg(db);
  const outs = await db.select().from(bookings).where(and(eq(bookings.status, "CONFIRMED"), or(
    and(gte(bookings.checkOutAt, atVN(fromDate, "00:00")), lt(bookings.checkOutAt, atVN(D.addDays(toDate, 1), "00:00"))),
    and(isNull(bookings.checkOutAt), gte(bookings.checkOut, fromDate), lte(bookings.checkOut, toDate)),
  )));
  if (!outs.length) return 0;
  const existing = new Set(
    (await db.select({ b: tasks.bookingId }).from(tasks).where(and(eq(tasks.type, "CLEANING"), inArray(tasks.bookingId, outs.map((b) => b.id))))).map((r) => r.b),
  );
  let n = 0;
  for (const b of outs) {
    if (existing.has(b.id)) continue;
    const { dueAt } = await cleaningDueOf(db, b, cfg);
    const [room] = await db.select().from(rooms).where(eq(rooms.id, b.roomId)).limit(1);
    const [hk] = await db
      .select({ id: users.id })
      .from(users)
      .innerJoin(userPropertyAccess, eq(userPropertyAccess.userId, users.id))
      .where(and(eq(users.role, "HOUSEKEEPER"), eq(users.active, true), eq(userPropertyAccess.propertyId, b.propertyId)))
      .limit(1);
    const [t] = await db
      .insert(tasks)
      .values({
        propertyId: b.propertyId, roomId: b.roomId, bookingId: b.id, type: "CLEANING", title: cleaningTitle(room?.name, b.guestName),
        assignedById: createdBy, assigneeId: hk?.id ?? null, dueAt, status: "TODO",
      })
      .returning();
    await db.insert(checklistResults).values({ taskId: t.id, results: await cleaningChecklistFor(db, t.propertyId) });
    n++;
  }
  return n;
}

// ---- Chấm công ----
export interface ClockInInput {
  propertyId: string;
  /** Ca hỗ trợ: sang dọn cơ sở khác. Vào ca ở cơ sở không được giao thì luôn tính là ca hỗ trợ. */
  support?: boolean;
  /** Chỉ "OVERTIME" (tăng ca) có tác dụng. Ca sáng hay ca tối luôn xếp theo giờ vào ca thật, không theo người bấm chọn. */
  shift?: "MORNING" | "EVENING" | "OVERTIME";
  photoUrl?: string;
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
  /** Địa chỉ in trên ảnh (tra từ GPS ở trình duyệt). */
  address?: string | null;
}

/** Vào ca. Buồng phòng bắt buộc có ảnh chụp tại chỗ (đã in ngày giờ, cơ sở, tọa độ). Mỗi người mỗi ngày mỗi ca một lần. */
export async function clockIn(db: DB, user: SessionUser, i: ClockInInput, now = new Date()) {
  requirePermission(user, "clock");
  const shift = i.shift === "OVERTIME" ? "OVERTIME" : D.shiftAt(now);
  let support = !!i.support;
  if (!(await allowedPropertyIds(db, user)).includes(i.propertyId)) {
    // Buồng phòng được vào ca hỗ trợ ở cơ sở đang hoạt động bất kỳ; vai trò khác chỉ chấm ở cơ sở được giao
    const [p] = user.role === "HOUSEKEEPER" ? await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, i.propertyId), eq(properties.active, true))).limit(1) : [];
    if (!p) throw notFound("Không tìm thấy cơ sở");
    support = true;
  }
  if (user.role === "HOUSEKEEPER" && !i.photoUrl) throw badRequest("Chụp ảnh tại cơ sở để vào ca");
  const today = D.todayVN(now);
  const [ex] = await db.select().from(attendance).where(and(eq(attendance.userId, user.id), eq(attendance.date, today), eq(attendance.shift, shift))).limit(1);
  if (ex) throw badRequest(`Hôm nay đã vào ca ${{ MORNING: "sáng", EVENING: "tối", OVERTIME: "tăng ca" }[shift]} rồi`);
  const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const [row] = await db
    .insert(attendance)
    .values({
      userId: user.id, propertyId: i.propertyId, date: today, shift, support, checkInAt: now, photoUrl: i.photoUrl,
      lat: num(i.lat), lng: num(i.lng), accuracyM: num(i.accuracyM) === null ? null : Math.round(i.accuracyM!),
      checkInAddress: i.address?.trim().slice(0, 300) || null,
    })
    .returning();
  return row;
}

export interface ClockOutInput { attendanceId?: string; photoUrl?: string; lat?: number | null; lng?: number | null; accuracyM?: number | null; address?: string | null }

/**
 * Ra ca: ca đang mở gần nhất hôm nay (hoặc đúng ca được chỉ định).
 * CSKH phải có báo cáo cuối ca của ca đó trước (lib/services/cskh-shift.ts), và kết thúc được ca tối vào từ hôm qua.
 * Buồng phòng phải chụp ảnh kết thúc ca tại cơ sở (in giờ, vị trí như ảnh vào ca).
 */
export async function clockOut(
  db: DB, user: SessionUser, opts: ClockOutInput = {}, now = new Date(),
) {
  requirePermission(user, "clock");
  if (user.role === "HOUSEKEEPER" && !opts.photoUrl) throw badRequest("Chụp ảnh tại cơ sở để kết thúc ca");
  const today = D.todayVN(now);
  const cskh = isCskh(user);
  const open = (await db.select().from(attendance).where(and(eq(attendance.userId, user.id), cskh && opts.attendanceId ? gte(attendance.date, D.addDays(today, -1)) : eq(attendance.date, today))))
    .filter((r) => !r.checkOutAt && (!opts.attendanceId || r.id === opts.attendanceId))
    .sort((a, b) => b.checkInAt.getTime() - a.checkInAt.getTime());
  if (!open.length) throw badRequest("Không có ca nào đang mở hôm nay");
  if (cskh) {
    const [rep] = await db.select({ at: shiftReports.submittedAt }).from(shiftReports).where(and(eq(shiftReports.userId, user.id), eq(shiftReports.date, open[0].date))).limit(1);
    if (!rep || rep.at < open[0].checkInAt) throw badRequest("Ghi báo cáo cuối ca trước khi kết thúc ca");
  }
  const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const acc = num(opts.accuracyM);
  const [row] = await db.update(attendance).set({
    checkOutAt: now, checkOutPhotoUrl: opts.photoUrl ?? null,
    checkOutLat: num(opts.lat), checkOutLng: num(opts.lng), checkOutAccuracyM: acc === null ? null : Math.round(acc),
    checkOutAddress: opts.address?.trim().slice(0, 300) || null,
  }).where(eq(attendance.id, open[0].id)).returning();
  return row;
}
export async function attendanceForMonth(db: DB, user: SessionUser, month: string) {
  const conds = [gte(attendance.date, D.firstDay(month)), lte(attendance.date, D.lastDay(month))];
  if (!can(user, "viewAllAttendance")) conds.push(eq(attendance.userId, user.id));
  else conds.push(inArray(attendance.propertyId, (await allowedPropertyIds(db, user)).concat("__none")));
  return db.select().from(attendance).where(and(...conds));
}

// ---- Xử lý đánh giá xấu ----
/** Hạn xử lý đánh giá xấu: trả lời khách và tìm nguyên nhân trong chừng này ngày. */
export const BAD_REVIEW_DUE_DAYS = 2;

/**
 * Việc "Xử lý đánh giá" cho đánh giá thấp mới về (gọi từ đồng bộ review, mỗi review một lần).
 * Giao cho quản lý cơ sở đang hoạt động; chưa có quản lý thì để trống người làm cho Admin giao.
 * Gắn với đơn đặt phòng nếu tìm được đúng một đơn cùng phòng (hoặc cơ sở) và ngày trả phòng.
 */
export async function createBadReviewTask(
  db: DB,
  r: { propertyId: string; roomId: string | null; checkOut: string | null; title: string; description: string },
  today = D.todayVN(),
  createdBy = "SYSTEM",
) {
  const [mgr] = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(userPropertyAccess, eq(userPropertyAccess.userId, users.id))
    .where(and(eq(users.role, "MANAGER"), eq(users.active, true), eq(userPropertyAccess.propertyId, r.propertyId)))
    .orderBy(asc(users.name))
    .limit(1);
  let bookingId: string | null = null;
  if (r.checkOut) {
    const cands = await db
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(eq(bookings.propertyId, r.propertyId), eq(bookings.checkOut, r.checkOut), eq(bookings.status, "CONFIRMED"), r.roomId ? eq(bookings.roomId, r.roomId) : undefined));
    if (cands.length === 1) bookingId = cands[0].id;
  }
  const [t] = await db
    .insert(tasks)
    .values({
      propertyId: r.propertyId, roomId: r.roomId, bookingId, type: "BAD_REVIEW", title: r.title, description: r.description,
      assignedById: createdBy, assigneeId: mgr?.id ?? null, dueAt: new Date(`${D.addDays(today, BAD_REVIEW_DUE_DAYS)}T18:00:00+07:00`),
      priority: "HIGH", status: "TODO",
    })
    .returning({ id: tasks.id });
  return t.id;
}
