// Dọn phòng: bảng phòng cho buồng phòng, checklist có ảnh bắt buộc, lịch tuần, sự cố cơ sở vật chất,
// Daily report cho quản lý và cảnh báo (phòng sắp có khách mà chưa dọn, hết ca còn phòng, thiếu ảnh, sự cố để lâu).
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import * as D from "../domain";
import type { DB } from "../db";
import { alerts, attendance, bookings, checklistResults, facilityIssues, properties, rooms, tasks, users } from "../db/schema";
import { allowedPropertyIds, assertPropertyAccess, badRequest, can, forbidden, notFound, requirePermission, type SessionUser } from "../auth/access";
import { getSetting, notifyLark } from "./settings";
import { completionBlocker, loadTaskForWork, setTaskStatus, type ChecklistItem } from "./tasks";
import { isVideo } from "../video";
import { defaultSender, mainHousekeepers, notifyUsers, type PushSender } from "./notify";

const VN = 7 * 3600_000;
/** Giờ:phút theo giờ Việt Nam. */
export const hmVN = (d: Date) => new Date(d.getTime() + VN).toISOString().slice(11, 16);
/** Ngày (YYYY-MM-DD) theo giờ Việt Nam của một thời điểm. */
export const dayVN = (d: Date) => new Date(d.getTime() + VN).toISOString().slice(0, 10);
const at = (date: string, hm: string) => new Date(`${date}T${hm}:00+07:00`);

/** Giờ nhận / trả phòng chuẩn, chỉ dùng khi đơn không có giờ thật (đơn nhập tay, dữ liệu cũ). */
export async function stayHours(db: DB) {
  const [inH, outH] = await Promise.all([getSetting(db, "checkInHour"), getSetting(db, "checkOutHour")]);
  return { inH: inH || "14:00", outH: outH || "12:00" };
}
type Hours = Awaited<ReturnType<typeof stayHours>>;
/** Lúc khách đến: giờ thật từ Dayladau, không có thì ngày nhận phòng + giờ chuẩn. */
export const arrivalOf = (b: { checkIn: string; checkInAt: Date | null }, h: Hours) => b.checkInAt ?? at(b.checkIn, h.inH);
/** Lúc khách trả phòng: giờ thật, không có thì ngày trả phòng + giờ chuẩn. */
export const departureOf = (b: { checkOut: string; checkOutAt: Date | null }, h: Hours) => b.checkOutAt ?? at(b.checkOut, h.outH);

type Arrival = { id: string; roomId: string; at: Date; guestName: string | null; hourly: boolean };

/** Đơn có khách đến trong khoảng ngày [from, to] (giờ VN), kèm giờ đến thật. */
async function arrivalsBetween(db: DB, propertyIds: string[], from: string, to: string, h: Hours): Promise<Arrival[]> {
  if (!propertyIds.length) return [];
  const rows = await db.select({ id: bookings.id, roomId: bookings.roomId, checkIn: bookings.checkIn, checkInAt: bookings.checkInAt, guestName: bookings.guestName, rentalType: bookings.rentalType })
    .from(bookings)
    .where(and(inArray(bookings.propertyId, propertyIds), eq(bookings.status, "CONFIRMED"), or(
      and(gte(bookings.checkInAt, at(from, "00:00")), lt(bookings.checkInAt, at(D.addDays(to, 1), "00:00"))),
      and(isNull(bookings.checkInAt), gte(bookings.checkIn, from), lte(bookings.checkIn, to)),
    )));
  return rows.map((b) => ({ id: b.id, roomId: b.roomId, at: arrivalOf(b, h), guestName: b.guestName, hourly: D.isHourlyRental(b.rentalType) })).sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Khách kế tiếp vào phòng sau thời điểm `after`, trong cùng ngày (giờ VN) với `after`. */
function nextArrival(list: Arrival[], roomId: string | null, after: Date, excludeBookingId?: string | null) {
  if (!roomId) return null;
  const end = at(D.addDays(dayVN(after), 1), "00:00");
  return list.find((a) => a.roomId === roomId && a.id !== excludeBookingId && a.at >= after && a.at < end) ?? null;
}

/** Việc dọn còn dở được mang sang bảng phòng tối đa chừng này ngày. */
export const BACKLOG_DAYS = 1;
/** Khách đã đến quá chừng này phút mà việc vẫn mở thì không đẩy thông báo nữa (đã muộn, quản lý xem ở Daily report). */
export const NOTIFY_LATE_LIMIT_MIN = 120;
/** Mỗi lần chạy gửi Lark tối đa chừng này dòng; nhiều hơn thì tóm tắt. */
const LARK_MAX_LINES = 10;

/** Phút trước giờ khách đến thì phòng chưa dọn xong bị báo "Dọn ngay". */
export async function urgentMinutes(db: DB) {
  const n = Number(await getSetting(db, "cleaning.urgentMinutes"));
  return Number.isFinite(n) && n > 0 ? n : 30;
}

/** missed: khách mới đã vào phòng quá 2 giờ mà việc dọn vẫn chưa xong (lượt dọn đã qua, chỉ còn để quản lý xem). */
export type CleanState = "done" | "urgent" | "doing" | "todo" | "missed";
export const STATE_LABEL: Record<CleanState, string> = { done: "Đã xong", urgent: "Dọn ngay", doing: "Đang dọn", todo: "Chưa dọn", missed: "Quá giờ, chưa có checklist" };

/**
 * Số phòng ngắn để hiện trên ô nhỏ và thẻ cảnh báo: "LOCI-Trường Chinh. 302" → "302", "Unix PKB101" → "101".
 * Tên cơ sở đã có ở đầu trang nên không cần lặp lại trên từng ô. Tên không có số ở cuối thì giữ nguyên.
 */
export const roomShort = (name: string) => name.trim().match(/(\d+[A-Za-z]?)$/)?.[1] ?? name.trim();

export interface BoardRoom {
  taskId: string;
  roomId: string | null;
  roomName: string;
  title: string;
  state: CleanState;
  checkoutOn: string; // ngày hạn dọn (theo giờ VN)
  dueAt: Date;
  /** Giờ khách cũ trả phòng (giờ thật từ Dayladau nếu có). */
  checkoutAt: Date | null;
  /** Giờ khách kế tiếp đến phòng này trong ngày; null = hôm nay chưa có khách mới. */
  nextCheckInAt: Date | null;
  nextGuest: string | null;
  /** Khách kế tiếp thuê theo giờ. */
  nextHourly: boolean;
  startedAt: Date | null;
  minutesToCheckIn: number | null;
  ticks: number;
  total: number;
  photos: number;
  photoNeed: number;
  assigneeId: string | null;
  completedById: string | null;
  completedAt: Date | null;
  /** Hoàn thành nhưng thiếu ảnh bắt buộc (việc cũ trước khi có checklist ảnh, hoặc hoàn thành qua đường khác). */
  missingPhotos: boolean;
  /** Ảnh toàn cảnh khi phòng hoàn thành bằng "Báo cáo nhanh" (không làm checklist đầy đủ). */
  quickPhoto: string | null;
  checklist: ChecklistItem[];
  bookingId: string | null;
}

const checklistStats = (list: ChecklistItem[], photoUrls: string[]) => {
  const need = list.filter((r) => r.needPhoto);
  return {
    ticks: list.filter((r) => r.done).length,
    total: list.length,
    photoNeed: need.length,
    photos: need.length ? need.filter((r) => r.photo).length : photoUrls.length,
  };
};

/**
 * Các cơ sở người dùng làm được việc dọn phòng hôm nay: cơ sở được giao, cộng cơ sở đang có ca (kể cả ca hỗ trợ).
 */
export async function workablePropertyIds(db: DB, user: SessionUser, today = D.todayVN()) {
  const own = await allowedPropertyIds(db, user);
  const shifts = await db.select({ p: attendance.propertyId }).from(attendance).where(and(eq(attendance.userId, user.id), eq(attendance.date, today)));
  return [...new Set([...own, ...shifts.map((s) => s.p)])];
}

async function assertWorkable(db: DB, user: SessionUser, propertyId: string, today = D.todayVN()) {
  if (!(await workablePropertyIds(db, user, today)).includes(propertyId)) throw notFound("Không tìm thấy cơ sở");
}

/** Ca hôm nay của người dùng, ca đang mở (chưa ra ca) đứng trước. */
export async function myShiftsToday(db: DB, user: SessionUser, today = D.todayVN()) {
  const rows = await db.select().from(attendance).where(and(eq(attendance.userId, user.id), eq(attendance.date, today)));
  return rows.sort((a, b) => Number(!!a.checkOutAt) - Number(!!b.checkOutAt) || b.checkInAt.getTime() - a.checkInAt.getTime());
}

/**
 * Bảng phòng cần dọn của một cơ sở trong ngày: việc dọn có hạn trong ngày, cộng việc ngày trước còn dang dở.
 * Trạng thái "Dọn ngay" khi phòng chưa xong mà khách kế tiếp đến trong vòng `urgentMinutes` phút (hoặc đã quá giờ).
 */
export async function cleaningBoard(db: DB, user: SessionUser, propertyId: string, date = D.todayVN(), now = new Date()): Promise<BoardRoom[]> {
  requirePermission(user, "workTask");
  await assertWorkable(db, user, propertyId, D.todayVN(now));
  return boardFor(db, [propertyId], date, now).then((m) => m.get(propertyId) ?? []);
}

/** Bảng phòng của nhiều cơ sở. Không tự kiểm tra quyền: nơi gọi phải lọc propertyIds theo người dùng trước. */
export async function boardFor(db: DB, propertyIds: string[], date: string, now: Date): Promise<Map<string, BoardRoom[]>> {
  const out = new Map<string, BoardRoom[]>();
  if (!propertyIds.length) return out;
  const dayStart = at(date, "00:00");
  const dayEnd = at(D.addDays(date, 1), "00:00");
  // Việc dở dang chỉ mang sang từ hôm trước (BACKLOG_DAYS). Việc tồn lâu hơn là dữ liệu cũ chưa ai đóng
  // (trước khi dùng app dọn phòng), không phải phòng đang chờ dọn: không hiện, không cảnh báo.
  const backlogDay = D.addDays(date, -BACKLOG_DAYS);
  const backlogFrom = at(backlogDay, "00:00");
  // Lấy rộng thêm một ngày phía sau: hạn dọn có thể sang ngày hôm sau (khách trả khuya), việc vẫn thuộc ngày trả phòng
  // Việc hệ thống tự đóng (lượt dọn đã qua) vẫn lấy để Daily report ngày cũ hiện "Quá giờ" như trước
  const rows = (await db.select().from(tasks).where(and(
    inArray(tasks.propertyId, propertyIds), eq(tasks.type, "CLEANING"),
    gte(tasks.dueAt, backlogFrom), lt(tasks.dueAt, at(D.addDays(date, 2), "00:00")),
  ))).filter((t) => t.status !== "CANCELLED" || isAutoClosed(t));
  if (!rows.length) return out;
  const h = await stayHours(db);
  const bookingIds = [...new Set(rows.map((t) => t.bookingId).filter(Boolean) as string[])];
  const [cls, rs, arrivals, outs, urgent] = await Promise.all([
    db.select().from(checklistResults).where(inArray(checklistResults.taskId, rows.map((t) => t.id))),
    db.select({ id: rooms.id, name: rooms.name }).from(rooms).where(inArray(rooms.propertyId, propertyIds)),
    arrivalsBetween(db, propertyIds, backlogDay, date, h),
    bookingIds.length ? db.select({ id: bookings.id, checkOut: bookings.checkOut, checkOutAt: bookings.checkOutAt, status: bookings.status }).from(bookings).where(inArray(bookings.id, bookingIds)) : Promise.resolve([]),
    urgentMinutes(db),
  ]);
  const cancelled = new Set(outs.filter((b) => b.status === "CANCELLED").map((b) => b.id));
  const roomName = new Map(rs.map((r) => [r.id, r.name]));
  const leave = new Map(outs.map((b) => [b.id, departureOf(b, h)]));
  for (const t of rows) {
    const done = t.status === "DONE";
    const checkoutAt = t.bookingId ? leave.get(t.bookingId) ?? null : null;
    // Mỗi việc dọn gắn với một lượt khách trả phòng: ngày của việc là ngày khách trả (không có đơn thì theo hạn dọn)
    const taskDay = checkoutAt ? dayVN(checkoutAt) : dayVN(t.dueAt);
    if (taskDay > date || taskDay < backlogDay) continue;
    // Đơn đã hủy: không còn lượt dọn (việc chưa xong sẽ được đóng ở lần đồng bộ sau)
    if (!done && t.bookingId && cancelled.has(t.bookingId)) continue;
    // Việc hôm trước nhưng dọn xong trong ngày đang xem (vd khách trả khuya, sáng nay mới dọn): vẫn hiện là đã xong hôm nay
    const doneThisDay = done && !!t.completedAt && dayVN(t.completedAt) === date;
    if (taskDay < date && done && !doneThisDay) continue; // việc hôm trước đã xong: không mang sang
    const autoClosed = t.status === "CANCELLED";
    if (taskDay < date && autoClosed) continue; // lượt dọn đã qua, hệ thống đã đóng: không mang sang
    // Khách kế tiếp vào CHÍNH phòng đó SAU lượt trả phòng này (không lấy khách của lượt dọn khác trong ngày)
    const from = checkoutAt ?? at(taskDay, "00:00");
    const next = t.roomId ? arrivals.find((x) => x.roomId === t.roomId && x.id !== t.bookingId && x.at >= from && x.at < dayEnd) ?? null : null;
    // Việc của hôm trước mà khách mới đã vào phòng từ hôm trước: lượt dọn đó đã qua, không còn là việc phải làm hôm nay
    if (taskDay < date && !doneThisDay && next && next.at < dayStart) continue;
    const cl = (cls.find((c) => c.taskId === t.id)?.results ?? []) as ChecklistItem[];
    const st = checklistStats(cl, t.photoUrls);
    const nextIn = next?.at ?? null;
    const mins = nextIn ? Math.round((nextIn.getTime() - now.getTime()) / 60_000) : null;
    const state: CleanState = done ? "done"
      : autoClosed ? "missed"
      : mins !== null && mins < -NOTIFY_LATE_LIMIT_MIN ? "missed"
      : mins !== null && mins <= urgent ? "urgent"
      : t.status === "IN_PROGRESS" || st.ticks || (st.photoNeed && st.photos) ? "doing" : "todo";
    const room: BoardRoom = {
      taskId: t.id, roomId: t.roomId, roomName: (t.roomId && roomName.get(t.roomId)) || t.title, title: t.title, state,
      checkoutOn: taskDay, dueAt: t.dueAt, checkoutAt, nextCheckInAt: nextIn, nextGuest: next?.guestName ?? null, nextHourly: next?.hourly ?? false, startedAt: t.startedAt, minutesToCheckIn: mins, ...st,
      assigneeId: t.assigneeId, completedById: t.completedById, completedAt: t.completedAt,
      missingPhotos: done && !t.quickPhotoUrl && (st.photoNeed ? st.photos < st.photoNeed : st.photos === 0),
      quickPhoto: t.quickPhotoUrl, checklist: cl, bookingId: t.bookingId,
    };
    out.set(t.propertyId, [...(out.get(t.propertyId) ?? []), room]);
  }
  const rank: Record<CleanState, number> = { urgent: 0, doing: 1, todo: 2, missed: 3, done: 4 };
  for (const [k, v] of out) {
    out.set(k, v.sort((a, b) => rank[a.state] - rank[b.state]
      || (a.nextCheckInAt?.getTime() ?? Infinity) - (b.nextCheckInAt?.getTime() ?? Infinity)
      || (a.checkoutAt?.getTime() ?? 0) - (b.checkoutAt?.getTime() ?? 0)
      || a.roomName.localeCompare(b.roomName, "vi")));
  }
  return out;
}

// ---------- Tự đóng việc dọn đã qua ----------
/** Ghi chú gắn vào mô tả việc khi hệ thống tự đóng; dùng để nhận ra việc tự đóng (khác việc quản lý huỷ). */
export const AUTO_CLOSE_NOTE = "[Tự đóng] Lượt dọn đã qua: khách mới đã vào phòng hoặc việc tồn quá hạn, không còn phải làm.";
export const isAutoClosed = (t: { status: string; description: string | null }) => t.status === "CANCELLED" && !!t.description?.includes(AUTO_CLOSE_NOTE);

/**
 * Đóng các việc dọn còn mở của những ngày trước mà không còn phải làm nữa, để chúng không nằm "Quá hạn" trong danh sách
 * của nhân viên: khách mới đã vào phòng trước hôm nay, hoặc việc tồn lâu hơn BACKLOG_DAYS ngày.
 * Đúng những việc mà bảng phòng hôm nay đã bỏ qua; việc hôm qua mà khách mới chưa đến thì vẫn giữ để dọn.
 */
export async function closePassedCleaningTasks(db: DB, today = D.todayVN()) {
  const dayStart = at(today, "00:00");
  const open = await db.select().from(tasks).where(and(
    eq(tasks.type, "CLEANING"), inArray(tasks.status, ["TODO", "IN_PROGRESS"]), lt(tasks.dueAt, at(D.addDays(today, 1), "00:00")),
  ));
  if (!open.length) return 0;
  const h = await stayHours(db);
  const bookingIds = [...new Set(open.map((t) => t.bookingId).filter(Boolean) as string[])];
  const outs = bookingIds.length ? await db.select({ id: bookings.id, checkOut: bookings.checkOut, checkOutAt: bookings.checkOutAt }).from(bookings).where(inArray(bookings.id, bookingIds)) : [];
  const leave = new Map(outs.map((b) => [b.id, departureOf(b, h)]));
  const backlogDay = D.addDays(today, -BACKLOG_DAYS);
  const arrivals = await arrivalsBetween(db, [...new Set(open.map((t) => t.propertyId))], backlogDay, D.addDays(today, -1), h);
  const stale = open.filter((t) => {
    const checkoutAt = t.bookingId ? leave.get(t.bookingId) ?? null : null;
    const taskDay = checkoutAt ? dayVN(checkoutAt) : dayVN(t.dueAt);
    if (taskDay >= today) return false;
    if (taskDay < backlogDay) return true;
    const from = checkoutAt ?? at(taskDay, "00:00");
    return !!t.roomId && arrivals.some((a) => a.roomId === t.roomId && a.id !== t.bookingId && a.at >= from && a.at < dayStart);
  });
  for (const t of stale) {
    await db.update(tasks).set({ status: "CANCELLED", description: t.description ? `${t.description}\n${AUTO_CLOSE_NOTE}` : AUTO_CLOSE_NOTE }).where(eq(tasks.id, t.id));
  }
  return stale.length;
}

/** Chi tiết một việc dọn để mở checklist. */
export async function cleaningTask(db: DB, user: SessionUser, taskId: string, now = new Date()) {
  requirePermission(user, "workTask");
  const t = await loadTaskForWork(db, user, taskId);
  if (t.type !== "CLEANING") throw notFound("Không tìm thấy việc dọn phòng");
  const board = (await boardFor(db, [t.propertyId], dayVN(t.dueAt) < D.todayVN(now) ? D.todayVN(now) : dayVN(t.dueAt), now)).get(t.propertyId) ?? [];
  const room = board.find((r) => r.taskId === t.id);
  const [p] = await db.select({ name: properties.name }).from(properties).where(eq(properties.id, t.propertyId)).limit(1);
  const [rm] = t.roomId ? await db.select({ name: rooms.name }).from(rooms).where(eq(rooms.id, t.roomId)).limit(1) : [];
  const cl = (await db.select().from(checklistResults).where(eq(checklistResults.taskId, t.id)).limit(1))[0]?.results as ChecklistItem[] | undefined;
  const checklist = cl ?? [];
  return {
    task: t, propertyName: p?.name ?? "", roomName: room?.roomName ?? rm?.name ?? null, room, checklist,
    blocker: t.status === "DONE" ? null : completionBlocker(t.type, t.photoUrls, checklist),
  };
}

async function writeChecklist(db: DB, taskId: string, list: ChecklistItem[]) {
  await db.insert(checklistResults).values({ taskId, results: list }).onConflictDoUpdate({ target: checklistResults.taskId, set: { results: list } });
}

/** Tick / bỏ tick một mục checklist. */
export async function toggleChecklistItem(db: DB, user: SessionUser, taskId: string, index: number, done: boolean) {
  const t = await loadTaskForWork(db, user, taskId);
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Việc đã đóng");
  const [cl] = await db.select().from(checklistResults).where(eq(checklistResults.taskId, taskId)).limit(1);
  const list = [...((cl?.results ?? []) as ChecklistItem[])];
  if (!list[index]) throw badRequest("Không có mục này");
  list[index] = { ...list[index], done };
  await writeChecklist(db, taskId, list);
  if (t.status === "TODO") await db.update(tasks).set({ status: "IN_PROGRESS", startedAt: sql`coalesce(${tasks.startedAt}, now())` }).where(eq(tasks.id, taskId));
}

/** Gắn ảnh cho một mục checklist (chụp lại thì thay ảnh cũ). Ảnh cũng vào danh sách ảnh nghiệm thu của việc. */
export async function setChecklistPhoto(db: DB, user: SessionUser, taskId: string, index: number, url: string) {
  await setChecklistPhotos(db, user, taskId, [{ index, url }]);
}

/**
 * Gắn nhiều ảnh một lần (luồng "Chụp liền": lưu cả lượt sau khi xem lại). Đọc và ghi checklist một lần
 * nên không bị mất ảnh khi gắn nhiều mục cùng lúc. Một mục sai thì không gắn ảnh nào.
 */
export async function setChecklistPhotos(db: DB, user: SessionUser, taskId: string, photos: { index: number; url: string }[]) {
  if (!photos.length) throw badRequest("Chưa có ảnh");
  const t = await loadTaskForWork(db, user, taskId);
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Việc đã đóng");
  const [cl] = await db.select().from(checklistResults).where(eq(checklistResults.taskId, taskId)).limit(1);
  const list = [...((cl?.results ?? []) as ChecklistItem[])];
  for (const { index, url } of photos) {
    if (!Number.isInteger(index) || !list[index]) throw badRequest("Không có mục này");
    if (isVideo(url) && !list[index].allowVideo) throw badRequest("Mục này chỉ nhận ảnh, không nhận video");
    // Có ảnh tức là đã làm mục đó: tick luôn cho nhân viên đỡ một thao tác
    list[index] = { ...list[index], photo: url, done: true };
  }
  await writeChecklist(db, taskId, list);
  await db.update(tasks).set({ photoUrls: [...t.photoUrls, ...photos.map((p) => p.url)], status: t.status === "TODO" ? "IN_PROGRESS" : t.status, startedAt: sql`coalesce(${tasks.startedAt}, now())` }).where(eq(tasks.id, taskId));
}

/**
 * Kiểm tra trước khi cấp link tải ảnh thẳng lên kho: việc còn mở, người dọn được làm việc này, mục có tồn tại.
 * Trả tên mục và thứ tự của mục trong các mục cần ảnh (để đặt tên tệp theo mục).
 */
export async function assertCanAttachPhoto(db: DB, user: SessionUser, taskId: string, index: number): Promise<{ item: string; order: number }> {
  const t = await loadTaskForWork(db, user, taskId);
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Việc đã đóng");
  const [cl] = await db.select().from(checklistResults).where(eq(checklistResults.taskId, taskId)).limit(1);
  const list = (cl?.results ?? []) as ChecklistItem[];
  const it = list[index];
  if (!it) throw badRequest("Không có mục này");
  return { item: it.item, order: list.slice(0, index + 1).filter((c) => c.needPhoto).length || index + 1 };
}

/** Kiểm tra trước khi cấp link tải video: việc còn mở, người dọn được làm việc này và mục cho phép video. */
export async function assertCanAttachVideo(db: DB, user: SessionUser, taskId: string, index: number) {
  const t = await loadTaskForWork(db, user, taskId);
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Việc đã đóng");
  const [cl] = await db.select().from(checklistResults).where(eq(checklistResults.taskId, taskId)).limit(1);
  const it = ((cl?.results ?? []) as ChecklistItem[])[index];
  if (!it) throw badRequest("Không có mục này");
  if (!it.allowVideo) throw badRequest("Mục này chỉ nhận ảnh, không nhận video");
}

/** Bắt đầu dọn phòng: ghi giờ bắt đầu (bấm lại không đổi giờ đã ghi) và chuyển việc sang "Đang dọn". */
export async function startCleaning(db: DB, user: SessionUser, taskId: string) {
  const t = await loadTaskForWork(db, user, taskId);
  if (t.type !== "CLEANING") throw notFound("Không tìm thấy việc dọn phòng");
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Việc đã đóng");
  await db.update(tasks).set({ status: "IN_PROGRESS", startedAt: sql`coalesce(${tasks.startedAt}, now())` }).where(eq(tasks.id, taskId));
}

/**
 * Báo cáo nhanh (sau khi đã bấm "Bắt đầu dọn phòng"): hoàn thành phòng bằng MỘT ảnh toàn cảnh, không cần tick đủ checklist và đủ ảnh từng mục.
 * Ảnh vào danh sách ảnh nghiệm thu của việc (để kiểm tra quyền xem ảnh) và cột quick_photo_url
 * để Daily report biết phòng này xong theo cách báo cáo nhanh.
 */
export async function quickCompleteCleaning(db: DB, user: SessionUser, taskId: string, url: string) {
  if (!url) throw badRequest("Chưa có ảnh toàn cảnh");
  if (isVideo(url)) throw badRequest("Báo cáo nhanh cần một ảnh, không nhận video");
  const t = await loadTaskForWork(db, user, taskId);
  if (t.type !== "CLEANING") throw notFound("Không tìm thấy việc dọn phòng");
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Việc đã đóng");
  if (t.status === "TODO") throw badRequest("Bấm \"Bắt đầu dọn phòng\" trước khi báo cáo nhanh");
  await db.update(tasks).set({
    status: "DONE", completedAt: new Date(), completedById: user.id, quickPhotoUrl: url,
    photoUrls: [...t.photoUrls, url], startedAt: sql`coalesce(${tasks.startedAt}, now())`,
  }).where(eq(tasks.id, taskId));
}

/** Kiểm tra trước khi cấp link tải ảnh toàn cảnh cho báo cáo nhanh. */
export async function assertCanQuickReport(db: DB, user: SessionUser, taskId: string) {
  const t = await loadTaskForWork(db, user, taskId);
  if (t.type !== "CLEANING") throw notFound("Không tìm thấy việc dọn phòng");
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Việc đã đóng");
  if (t.status === "TODO") throw badRequest("Bấm \"Bắt đầu dọn phòng\" trước khi báo cáo nhanh");
}

/** Kết thúc (hoàn thành) phòng: đủ tick và đủ ảnh bắt buộc (kiểm tra trong setTaskStatus). */
export async function completeCleaning(db: DB, user: SessionUser, taskId: string) {
  await setTaskStatus(db, user, taskId, "DONE");
}

// ---------- Lịch tuần ----------
export interface CalendarEvent {
  date: string;
  time: string;
  roomName: string;
  kind: "OUT" | "IN";
  guestName: string | null;
  state: CleanState | "upcoming" | "none";
  taskId: string | null;
}

/** Lịch trả phòng (cần dọn) và khách đến trong 7 ngày bắt đầu từ `from`, giờ thật từ Dayladau, kèm trạng thái việc dọn. */
export async function cleaningCalendar(db: DB, user: SessionUser, propertyId: string, from: string, now = new Date()): Promise<CalendarEvent[]> {
  requirePermission(user, "workTask");
  await assertWorkable(db, user, propertyId, D.todayVN(now));
  const to = D.addDays(from, 6);
  const h = await stayHours(db);
  // Lấy rộng hơn một ngày mỗi đầu: ngày theo giờ thật có thể khác cột ngày (thuê giờ trả phòng trong ngày)
  const [bs, rs, ts] = await Promise.all([
    db.select().from(bookings).where(and(eq(bookings.propertyId, propertyId), eq(bookings.status, "CONFIRMED"),
      or(and(gte(bookings.checkIn, D.addDays(from, -1)), lte(bookings.checkIn, D.addDays(to, 1))), and(gte(bookings.checkOut, D.addDays(from, -1)), lte(bookings.checkOut, D.addDays(to, 1)))))),
    db.select({ id: rooms.id, name: rooms.name }).from(rooms).where(eq(rooms.propertyId, propertyId)),
    db.select().from(tasks).where(and(eq(tasks.propertyId, propertyId), eq(tasks.type, "CLEANING"), ne(tasks.status, "CANCELLED"),
      gte(tasks.dueAt, at(D.addDays(from, -1), "00:00")), lt(tasks.dueAt, at(D.addDays(to, 2), "00:00")))),
  ]);
  const name = new Map(rs.map((r) => [r.id, r.name]));
  const today = D.todayVN(now);
  const board = new Map(((await boardFor(db, [propertyId], today, now)).get(propertyId) ?? []).map((r) => [r.taskId, r.state]));
  const taskState = (taskId: string | null, date: string): CalendarEvent["state"] => {
    if (!taskId) return date > today ? "upcoming" : "none";
    const t = ts.find((x) => x.id === taskId)!;
    if (t.status === "DONE") return "done";
    return board.get(taskId) ?? (date > today ? "upcoming" : "todo");
  };
  const inRange = (d: string) => d >= from && d <= to;
  const ev: CalendarEvent[] = [];
  for (const b of bs) {
    const room = name.get(b.roomId) ?? "Phòng";
    const out = departureOf(b, h);
    const outDay = dayVN(out);
    if (inRange(outDay)) {
      const t = ts.find((x) => x.bookingId === b.id) ?? null;
      ev.push({ date: outDay, time: hmVN(out), roomName: room, kind: "OUT", guestName: b.guestName, state: taskState(t?.id ?? null, outDay), taskId: t?.id ?? null });
    }
    const inn = arrivalOf(b, h);
    const inDay = dayVN(inn);
    if (inRange(inDay)) {
      // Khách đến: trạng thái là của việc dọn phòng đó còn mở (nếu có)
      const open = ts.find((x) => x.roomId === b.roomId && x.bookingId !== b.id && x.dueAt <= new Date(inn.getTime() + 86400_000) && dayVN(x.dueAt) <= inDay && x.status !== "DONE") ?? null;
      ev.push({ date: inDay, time: hmVN(inn), roomName: room, kind: "IN", guestName: b.guestName, state: open ? taskState(open.id, inDay) : inDay > today ? "upcoming" : "done", taskId: open?.id ?? null });
    }
  }
  return ev.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.roomName.localeCompare(b.roomName, "vi"));
}

// ---------- Lịch ra vào theo giờ (từng phòng) ----------
/** Một lượt khách ở trong phòng, giờ thật từ Dayladau (không có thì giờ chuẩn). */
export interface ScheduleStay {
  bookingId: string;
  guestName: string | null;
  channel: string;
  start: Date;
  end: Date;
  /** Khách thuê theo giờ (type_rental của Dayladau). */
  hourly: boolean;
}

/** Một lượt dọn: từ lúc khách trả phòng đến hạn xong (giờ khách kế tiếp vào − số phút đệm). */
export interface CleanTurn {
  roomId: string;
  roomName: string;
  bookingId: string;
  outAt: Date;
  outGuest: string | null;
  outHourly: boolean;
  nextAt: Date | null;
  nextGuest: string | null;
  nextHourly: boolean;
  /** Hạn dọn xong = giờ khách kế tiếp vào − `urgentMinutes`; null = chưa có khách kế tiếp. */
  deadline: Date | null;
  /** Số phút từ lúc khách trả phòng tới hạn xong. */
  minutes: number | null;
  taskId: string | null;
  /** "unreported": lượt của ngày đã qua mà không ai báo xong (việc bị tự đóng, hoặc hồi đó chưa có việc dọn). */
  state: CleanState | "upcoming" | "none" | "unreported";
}

export interface RoomSchedule { roomId: string; roomName: string; stays: ScheduleStay[]; turns: CleanTurn[] }

/**
 * Lịch ra vào chính xác theo giờ của mọi phòng trong cơ sở, các ngày [from, to] (giờ VN).
 * Một phòng có thể có nhiều lượt khách (qua đêm và theo giờ) và nhiều lượt dọn trong cùng một ngày.
 */
export async function roomSchedule(db: DB, user: SessionUser, propertyId: string, from: string, to: string, now = new Date()) {
  requirePermission(user, "workTask");
  await assertWorkable(db, user, propertyId, D.todayVN(now));
  const { byProperty, bufferMinutes } = await schedulesFor(db, [propertyId], from, to, now);
  return { rooms: byProperty.get(propertyId) ?? [], bufferMinutes };
}

/**
 * Lịch ra vào của nhiều cơ sở cùng lúc (màn lịch lưới phòng × ngày). Chỉ trả cơ sở người dùng làm được việc dọn;
 * cơ sở khác trong `propertyIds` bị bỏ qua, không báo lỗi.
 */
export async function roomGrid(db: DB, user: SessionUser, propertyIds: string[], from: string, to: string, now = new Date()) {
  requirePermission(user, "workTask");
  const ok = new Set(await workablePropertyIds(db, user, D.todayVN(now)));
  return schedulesFor(db, propertyIds.filter((id) => ok.has(id)), from, to, now);
}

async function schedulesFor(db: DB, propertyIds: string[], from: string, to: string, now: Date) {
  const byProperty = new Map<string, RoomSchedule[]>();
  if (!propertyIds.length) return { byProperty, bufferMinutes: await urgentMinutes(db) };
  const h = await stayHours(db);
  const today = D.todayVN(now);
  // Lấy rộng: khách đang ở từ trước `from`, và khách kế tiếp sau `to` (để biết hạn dọn của lượt trả phòng cuối)
  const [bs, rs, ts, buffer, boards] = await Promise.all([
    db.select().from(bookings).where(and(inArray(bookings.propertyId, propertyIds), eq(bookings.status, "CONFIRMED"),
      lte(bookings.checkIn, D.addDays(to, 14)), gte(bookings.checkOut, D.addDays(from, -1)))),
    db.select({ id: rooms.id, propertyId: rooms.propertyId, name: rooms.name, closedOn: rooms.closedOn }).from(rooms).where(inArray(rooms.propertyId, propertyIds)).orderBy(asc(rooms.name)),
    db.select().from(tasks).where(and(inArray(tasks.propertyId, propertyIds), eq(tasks.type, "CLEANING"),
      gte(tasks.dueAt, at(D.addDays(from, -2), "00:00")), lt(tasks.dueAt, at(D.addDays(to, 15), "00:00")))),
    urgentMinutes(db),
    boardFor(db, propertyIds, today, now),
  ]);
  const board = new Map([...boards.values()].flat().map((r) => [r.taskId, r.state]));
  const rangeStart = at(from, "00:00");
  const rangeEnd = at(D.addDays(to, 1), "00:00");
  for (const r of rs) {
    const all: ScheduleStay[] = bs.filter((b) => b.roomId === r.id)
      .map((b) => ({ bookingId: b.id, guestName: b.guestName, channel: b.channel, start: arrivalOf(b, h), end: departureOf(b, h), hourly: D.isHourlyRental(b.rentalType) }))
      .filter((s) => s.end > s.start)
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    const stays = all.filter((s) => s.end > rangeStart && s.start < rangeEnd);
    if (r.closedOn && r.closedOn < from && !stays.length) continue; // phòng đã đóng, không còn khách
    const turns: CleanTurn[] = [];
    for (const s of all) {
      if (s.end < rangeStart || s.end >= rangeEnd) continue;
      const next = all.find((x) => x.bookingId !== s.bookingId && x.start >= s.end) ?? null;
      const deadline = next ? new Date(next.start.getTime() - buffer * 60_000) : null;
      const outDay = dayVN(s.end);
      // Ngày đã qua: việc bị tự đóng vẫn mở xem lại được (checklist, ảnh đã chụp dở)
      const t = ts.find((x) => x.bookingId === s.bookingId && x.status !== "CANCELLED")
        ?? (outDay < today ? ts.find((x) => x.bookingId === s.bookingId && isAutoClosed(x)) : undefined) ?? null;
      const state: CleanTurn["state"] = !t || t.status === "CANCELLED" ? (outDay > today ? "upcoming" : outDay < today ? "unreported" : "none")
        : t.status === "DONE" ? "done"
        : board.get(t.id) ?? (outDay > today ? "upcoming" : "todo");
      turns.push({
        roomId: r.id, roomName: r.name, bookingId: s.bookingId, outAt: s.end, outGuest: s.guestName, outHourly: s.hourly,
        nextAt: next?.start ?? null, nextGuest: next?.guestName ?? null, nextHourly: next?.hourly ?? false,
        deadline, minutes: deadline ? Math.round((deadline.getTime() - s.end.getTime()) / 60_000) : null,
        taskId: t?.id ?? null, state,
      });
    }
    byProperty.set(r.propertyId, [...(byProperty.get(r.propertyId) ?? []), { roomId: r.id, roomName: r.name, stays, turns }]);
  }
  return { byProperty, bufferMinutes: buffer };
}

// ---------- Sự cố cơ sở vật chất ----------
export const ISSUE_CATEGORY: Record<string, string> = { KEY: "Chìa khoá / thẻ từ", SUPPLY: "Thiếu đồ dùng", BROKEN: "Thiết bị hỏng", OTHER: "Khác" };

export async function reportIssue(db: DB, user: SessionUser, i: { propertyId: string; roomId?: string | null; category: string; description: string; photoUrl?: string | null }) {
  requirePermission(user, "workTask");
  await assertWorkable(db, user, i.propertyId);
  if (!ISSUE_CATEGORY[i.category]) throw badRequest("Chọn loại sự cố");
  const description = i.description.trim();
  if (!description) throw badRequest("Mô tả ngắn sự cố");
  if (i.roomId) {
    const [r] = await db.select({ id: rooms.id }).from(rooms).where(and(eq(rooms.id, i.roomId), eq(rooms.propertyId, i.propertyId))).limit(1);
    if (!r) throw badRequest("Phòng không thuộc cơ sở này");
  }
  const [row] = await db.insert(facilityIssues).values({
    propertyId: i.propertyId, roomId: i.roomId || null, category: i.category, description, photoUrl: i.photoUrl ?? null, reportedById: user.id,
  }).returning();
  const [p] = await db.select({ name: properties.name }).from(properties).where(eq(properties.id, i.propertyId)).limit(1);
  await notifyLark(db, `LOCI – sự cố mới tại ${p?.name ?? "cơ sở"}: ${ISSUE_CATEGORY[i.category]}. ${description} (${user.name} báo)`).catch(() => {});
  return row;
}

export interface IssueRow {
  id: string;
  propertyId: string;
  propertyName: string;
  roomName: string | null;
  category: string;
  description: string;
  photoUrl: string | null;
  reportedBy: string;
  reportedAt: Date;
  assigneeId: string | null;
  assignee: string | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  /** Số ngày đã mở (tính tới lúc đóng nếu đã đóng). */
  ageDays: number;
}

/** Sự cố của các cơ sở người dùng xem được. Buồng phòng: cơ sở mình làm hôm nay. */
export async function listIssues(db: DB, user: SessionUser, opts: { propertyIds?: string[]; openOnly?: boolean; since?: Date } = {}, now = new Date()): Promise<IssueRow[]> {
  requirePermission(user, "workTask");
  const allowed = await workablePropertyIds(db, user, D.todayVN(now));
  const pids = opts.propertyIds ? opts.propertyIds.filter((p) => allowed.includes(p)) : allowed;
  if (!pids.length) return [];
  const conds = [inArray(facilityIssues.propertyId, pids)];
  if (opts.openOnly) conds.push(isNull(facilityIssues.resolvedAt));
  if (opts.since) conds.push(or(isNull(facilityIssues.resolvedAt), gte(facilityIssues.reportedAt, opts.since))!);
  const rows = await db.select().from(facilityIssues).where(and(...conds)).orderBy(asc(facilityIssues.reportedAt));
  if (!rows.length) return [];
  const uids = [...new Set(rows.flatMap((r) => [r.reportedById, r.assigneeId]).filter(Boolean) as string[])];
  const [us, ps, rs] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uids)),
    db.select({ id: properties.id, name: properties.name }).from(properties).where(inArray(properties.id, pids)),
    db.select({ id: rooms.id, name: rooms.name }).from(rooms).where(inArray(rooms.propertyId, pids)),
  ]);
  const n = (list: { id: string; name: string }[], id: string | null) => (id ? list.find((x) => x.id === id)?.name ?? null : null);
  return rows.map((r) => ({
    id: r.id, propertyId: r.propertyId, propertyName: n(ps, r.propertyId) ?? "", roomName: n(rs, r.roomId), category: r.category,
    description: r.description, photoUrl: r.photoUrl, reportedBy: n(us, r.reportedById) ?? "", reportedAt: r.reportedAt,
    assigneeId: r.assigneeId, assignee: n(us, r.assigneeId), resolvedAt: r.resolvedAt, resolutionNote: r.resolutionNote,
    ageDays: Math.floor(((r.resolvedAt ?? now).getTime() - r.reportedAt.getTime()) / 86400_000),
  }));
}

async function loadIssue(db: DB, user: SessionUser, id: string) {
  const [r] = await db.select().from(facilityIssues).where(eq(facilityIssues.id, id)).limit(1);
  if (!r) throw notFound("Không tìm thấy sự cố");
  await assertPropertyAccess(db, user, r.propertyId);
  return r;
}

/** Quản lý giao người xử lý sự cố. */
export async function assignIssue(db: DB, user: SessionUser, id: string, assigneeId: string | null, sender: PushSender | null = defaultSender()) {
  requirePermission(user, "assignTask");
  const r = await loadIssue(db, user, id);
  await db.update(facilityIssues).set({ assigneeId }).where(eq(facilityIssues.id, id));
  if (assigneeId && assigneeId !== r.assigneeId) {
    const [p] = await db.select({ name: properties.name }).from(properties).where(eq(properties.id, r.propertyId)).limit(1);
    await notifyUsers(db, [assigneeId], {
      key: `ISSUE_ASSIGNED:${id}:${assigneeId}`, propertyId: r.propertyId, url: `/don-dep/su-co?p=${r.propertyId}`,
      title: `Bạn được giao xử lý sự cố · ${p?.name ?? ""}`, body: `${ISSUE_CATEGORY[r.category] ?? r.category}: ${r.description}`,
    }, sender);
  }
}

/** Đóng sự cố: quản lý, hoặc người được giao xử lý. */
export async function resolveIssue(db: DB, user: SessionUser, id: string, note: string) {
  const [r] = await db.select().from(facilityIssues).where(eq(facilityIssues.id, id)).limit(1);
  if (!r) throw notFound("Không tìm thấy sự cố");
  if (can(user, "assignTask")) await assertPropertyAccess(db, user, r.propertyId);
  else if (r.assigneeId !== user.id) throw forbidden("Chỉ quản lý hoặc người được giao mới đóng được sự cố");
  if (r.resolvedAt) throw badRequest("Sự cố đã đóng");
  await db.update(facilityIssues).set({ resolvedAt: new Date(), resolvedById: user.id, resolutionNote: note.trim() || null }).where(eq(facilityIssues.id, id));
}

// ---------- Daily report ----------
export type Tone = "bad" | "warn" | "info";
export interface ReportAlert { tone: Tone; kind: "urgent" | "missing" | "unfinished" | "missed" | "support" | "issue"; title: string; detail: string; propertyId: string; href?: string }

export interface PropertyDay {
  propertyId: string;
  name: string;
  main: string[];
  support: string[];
  total: number;
  done: number;
  missingPhotos: number;
  urgent: number;
  status: { tone: Tone | "ok" | "doing"; label: string };
}

export interface StaffShift { userId: string; name: string; propertyId: string; support: boolean; checkInAt: Date; checkOutAt: Date | null }

/** Quyền xem Daily report dọn phòng: quản lý và admin. */
export const canViewCleaningReport = (user: SessionUser) => can(user, "assignTask");

/** Daily report một ngày: tiến độ từng cơ sở, cảnh báo, ảnh kiểm tra, sự cố đang mở. */
export async function cleaningDailyReport(db: DB, user: SessionUser, date = D.todayVN(), opts: { propertyId?: string } = {}, now = new Date()) {
  if (!canViewCleaningReport(user)) throw forbidden();
  const allowed = await allowedPropertyIds(db, user);
  const pids = opts.propertyId ? allowed.filter((p) => p === opts.propertyId) : allowed;
  const props = pids.length ? await db.select({ id: properties.id, name: properties.name }).from(properties)
    .where(and(inArray(properties.id, pids), eq(properties.active, true))).orderBy(asc(properties.name)) : [];
  const ids = props.map((p) => p.id);
  const [board, shiftsRaw, issues] = await Promise.all([
    boardFor(db, ids, date, now),
    ids.length ? db.select().from(attendance).where(and(inArray(attendance.propertyId, ids), eq(attendance.date, date))) : Promise.resolve([]),
    listIssues(db, user, { propertyIds: ids, openOnly: true }, now),
  ]);
  const staffIds = [...new Set([...shiftsRaw.map((s) => s.userId), ...[...board.values()].flat().flatMap((r) => [r.assigneeId, r.completedById]).filter(Boolean) as string[]])];
  const names = new Map((staffIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, staffIds)) : []).map((u) => [u.id, u.name]));
  const nm = (id: string | null) => (id ? names.get(id) ?? "—" : "Chưa giao");
  const shifts: StaffShift[] = shiftsRaw.map((s) => ({ userId: s.userId, name: nm(s.userId), propertyId: s.propertyId, support: s.support, checkInAt: s.checkInAt, checkOutAt: s.checkOutAt }));
  const isToday = date === D.todayVN(now);

  const alertsOut: ReportAlert[] = [];
  const rows: PropertyDay[] = props.map((p) => {
    const list = board.get(p.id) ?? [];
    const sh = shifts.filter((s) => s.propertyId === p.id);
    const done = list.filter((r) => r.state === "done");
    const open = list.filter((r) => r.state !== "done");
    const urgent = list.filter((r) => r.state === "urgent");
    const missing = done.filter((r) => r.missingPhotos);
    for (const r of urgent) {
      const m = r.minutesToCheckIn ?? 0;
      alertsOut.push({
        tone: "bad", kind: "urgent", propertyId: p.id, href: `/don-dep/${r.taskId}`,
        title: `${r.roomName} · ${p.name}: khách đến ${r.nextCheckInAt ? hmVN(r.nextCheckInAt) : ""}, phòng chưa dọn xong`,
        detail: `${m >= 0 ? `Còn ${m} phút` : `Đã quá giờ khách đến ${-m} phút`}. Phụ trách: ${nm(r.assigneeId)}. Đã làm ${r.ticks}/${r.total} việc, ${r.photos}/${r.photoNeed} ảnh.`,
      });
    }
    const missedRooms = list.filter((r) => r.state === "missed");
    if (missedRooms.length) {
      alertsOut.push({
        tone: "warn", kind: "missed", propertyId: p.id,
        title: `${p.name}: ${missedRooms.length} lượt dọn đã qua giờ khách vào mà chưa có checklist`,
        detail: missedRooms.map((r) => `${r.roomName} (trả ${r.checkoutAt ? hmVN(r.checkoutAt) : "?"}, khách vào ${r.nextCheckInAt ? hmVN(r.nextCheckInAt) : "?"})`).join(", "),
      });
    }
    for (const r of missing) {
      alertsOut.push({
        tone: "bad", kind: "missing", propertyId: p.id, href: `/don-dep/${r.taskId}`,
        title: `${nm(r.completedById)} báo xong ${r.roomName} · ${p.name} nhưng thiếu ảnh`,
        detail: `Có ${r.photos}/${r.photoNeed || 1} ảnh bắt buộc${r.completedAt ? `, bấm xong lúc ${hmVN(r.completedAt)}` : ""}.`,
      });
    }
    // Hết ca mà còn phòng chưa xong: người đã ra ca và không còn ca nào khác đang mở ở cơ sở
    const stillOn = sh.some((s) => !s.checkOutAt);
    const ended = sh.filter((s) => s.checkOutAt);
    if (open.length && ended.length && !stillOn) {
      const who = [...new Set(ended.map((s) => s.name))].join(", ");
      alertsOut.push({
        tone: "warn", kind: "unfinished", propertyId: p.id,
        title: `${who} đã ra ca, ${p.name} còn ${open.length} phòng chưa xong`,
        detail: `${open.map((r) => r.roomName).join(", ")}. Ra ca lúc ${hmVN(ended.sort((a, b) => b.checkOutAt!.getTime() - a.checkOutAt!.getTime())[0].checkOutAt!)}.`,
      });
    } else if (isToday && open.length && !sh.length) {
      alertsOut.push({ tone: "warn", kind: "unfinished", propertyId: p.id, title: `${p.name}: còn ${open.length} phòng cần dọn nhưng chưa ai vào ca`, detail: open.map((r) => r.roomName).join(", ") });
    } else if (!isToday && open.length) {
      alertsOut.push({ tone: "warn", kind: "unfinished", propertyId: p.id, title: `${p.name}: ${open.length} phòng không hoàn thành trong ngày`, detail: open.map((r) => `${r.roomName} (${nm(r.assigneeId)})`).join(", ") });
    }
    for (const s of sh.filter((x) => x.support)) {
      alertsOut.push({ tone: "info", kind: "support", propertyId: p.id, title: `${s.name} làm ca hỗ trợ tại ${p.name}`, detail: `Vào ca ${hmVN(s.checkInAt)}${s.checkOutAt ? `, ra ca ${hmVN(s.checkOutAt)}` : ""}.` });
    }
    const status: PropertyDay["status"] = urgent.length ? { tone: "bad", label: "Phòng sắp có khách" }
      : open.length && ended.length && !stillOn ? { tone: "bad", label: "Hết ca, chưa xong" }
      : missing.length ? { tone: "warn", label: "Thiếu ảnh" }
      : !list.length ? { tone: "info", label: "Không có phòng cần dọn" }
      : !open.length ? { tone: "ok", label: "Hoàn thành" }
      : { tone: "doing", label: "Đang dọn" };
    return {
      propertyId: p.id, name: p.name,
      main: [...new Set(sh.filter((s) => !s.support).map((s) => s.name))], support: [...new Set(sh.filter((s) => s.support).map((s) => s.name))],
      total: list.length, done: done.length, missingPhotos: missing.length, urgent: urgent.length, status,
    };
  });
  for (const i of issues.filter((x) => x.ageDays >= 1)) {
    alertsOut.push({
      tone: i.ageDays >= 3 ? "bad" : "warn", kind: "issue", propertyId: i.propertyId,
      title: `Sự cố mở ${i.ageDays} ngày: ${ISSUE_CATEGORY[i.category] ?? i.category}${i.roomName ? ` ${i.roomName}` : ""} · ${i.propertyName}`,
      detail: `${i.description}. ${i.assignee ? `Đang giao ${i.assignee}.` : "Chưa giao ai xử lý."}`,
    });
  }
  const rank: Record<Tone, number> = { bad: 0, warn: 1, info: 2 };
  alertsOut.sort((a, b) => rank[a.tone] - rank[b.tone]);

  const photoCards = props.flatMap((p) => (board.get(p.id) ?? []).filter((r) => r.state === "done" || r.photos > 0).map((r) => ({
    taskId: r.taskId, roomName: r.roomName, propertyName: p.name, by: nm(r.completedById ?? r.assigneeId),
    completedAt: r.completedAt, done: r.state === "done", missing: r.missingPhotos, quickPhoto: r.quickPhoto,
    photos: r.checklist.filter((c) => c.needPhoto).map((c) => ({ item: c.item, url: c.photo ?? null })),
  })));

  const all = [...board.values()].flat();
  return {
    date, rows, alerts: alertsOut, photoCards, issues, shifts,
    totals: {
      total: all.length,
      done: all.filter((r) => r.state === "done").length,
      doneWithPhotos: all.filter((r) => r.state === "done" && !r.missingPhotos).length,
      missingPhotos: all.filter((r) => r.missingPhotos).length,
      open: all.filter((r) => r.state !== "done").length,
      urgent: all.filter((r) => r.state === "urgent").length,
      issuesOpen: issues.length,
      issuesStale: issues.filter((i) => i.ageDays >= 1).length,
      notFinished: alertsOut.filter((a) => a.kind === "unfinished").length,
    },
  };
}

/** Thứ Hai đầu tuần của một ngày. */
export function weekStart(date: string) {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = CN
  return D.addDays(date, dow === 0 ? -6 : 1 - dow);
}

/** Kết quả một lượt dọn: trễ = xong sau giờ khách kế tiếp đến (hoặc chưa xong khi khách đã đến / ngày đã qua), thiếu ảnh nghiệm thu, số phút dọn. */
export interface CleaningOutcome {
  t: typeof tasks.$inferSelect;
  date: string;
  done: boolean;
  late: boolean;
  missing: boolean;
  /** Phút từ lúc bắt đầu (mục checklist đầu tiên) đến lúc bấm xong; null = chưa xong hoặc chưa ghi giờ bắt đầu. */
  minutes: number | null;
}

/** Mọi lượt dọn (trừ việc đã hủy) có hạn trong khoảng ngày [from, to] giờ VN của các cơ sở, kèm đánh giá trễ / thiếu ảnh. Dùng cho báo cáo tuần và Bảng KPI. */
export async function cleaningOutcomes(db: DB, ids: string[], from: string, to: string, now = new Date()): Promise<CleaningOutcome[]> {
  if (!ids.length) return [];
  const today = D.todayVN(now);
  const h = await stayHours(db);
  const [ts, arrivals] = await Promise.all([
    db.select().from(tasks).where(and(inArray(tasks.propertyId, ids), eq(tasks.type, "CLEANING"), ne(tasks.status, "CANCELLED"),
      gte(tasks.dueAt, at(from, "00:00")), lt(tasks.dueAt, at(D.addDays(to, 1), "00:00")))),
    arrivalsBetween(db, ids, from, to, h),
  ]);
  const cls = ts.length ? await db.select().from(checklistResults).where(inArray(checklistResults.taskId, ts.map((t) => t.id))) : [];
  const tb = ts.map((t) => t.bookingId).filter(Boolean) as string[];
  const outs = tb.length ? await db.select({ id: bookings.id, checkOut: bookings.checkOut, checkOutAt: bookings.checkOutAt }).from(bookings).where(inArray(bookings.id, tb)) : [];
  const leave = new Map(outs.map((b) => [b.id, departureOf(b, h)]));
  return ts.map((t) => {
    const cl = (cls.find((c) => c.taskId === t.id)?.results ?? []) as ChecklistItem[];
    const st = checklistStats(cl, t.photoUrls);
    const date = dayVN(t.dueAt);
    const out = t.bookingId ? leave.get(t.bookingId) : undefined;
    const guestAt = nextArrival(arrivals, t.roomId, out && dayVN(out) === date ? out : at(date, "00:00"), t.bookingId)?.at ?? null;
    const done = t.status === "DONE";
    const late = guestAt ? (done ? t.completedAt! > guestAt : now > guestAt) : !done && date < today;
    const minutes = done && t.startedAt && t.completedAt ? Math.max(0, Math.round((t.completedAt.getTime() - t.startedAt.getTime()) / 60_000)) : null;
    return { t, date, done, late, missing: done && !t.quickPhotoUrl && (st.photoNeed ? st.photos < st.photoNeed : st.photos === 0), minutes };
  });
}

/** Báo cáo tuần (thứ Hai – Chủ nhật): ô từng cơ sở × ngày, và tổng hợp theo nhân viên. */
export async function cleaningWeeklyReport(db: DB, user: SessionUser, anyDay = D.todayVN(), now = new Date()) {
  if (!canViewCleaningReport(user)) throw forbidden();
  const from = weekStart(anyDay);
  const days = D.eachDay(from, D.addDays(from, 6));
  const today = D.todayVN(now);
  const allowed = await allowedPropertyIds(db, user);
  const props = allowed.length ? await db.select({ id: properties.id, name: properties.name }).from(properties)
    .where(and(inArray(properties.id, allowed), eq(properties.active, true))).orderBy(asc(properties.name)) : [];
  const ids = props.map((p) => p.id);
  if (!ids.length) return { from, days, grid: [], staff: [], totals: { total: 0, done: 0, onTime: 0, missingPhotos: 0, supportShifts: 0, issuesNew: 0, issuesClosed: 0 } };
  const [info, shifts, issues] = await Promise.all([
    cleaningOutcomes(db, ids, from, D.addDays(from, 6), now),
    db.select().from(attendance).where(and(inArray(attendance.propertyId, ids), gte(attendance.date, from), lte(attendance.date, D.addDays(from, 6)))),
    db.select().from(facilityIssues).where(and(inArray(facilityIssues.propertyId, ids), or(
      and(gte(facilityIssues.reportedAt, at(from, "00:00")), lt(facilityIssues.reportedAt, at(D.addDays(from, 7), "00:00"))),
      and(gte(facilityIssues.resolvedAt, at(from, "00:00")), lt(facilityIssues.resolvedAt, at(D.addDays(from, 7), "00:00"))),
    ))),
  ]);
  const grid = props.map((p) => ({
    propertyId: p.id, name: p.name,
    cells: days.map((d) => {
      const list = info.filter((x) => x.t.propertyId === p.id && x.date === d);
      const done = list.filter((x) => x.done).length;
      const flag: Tone | "ok" | "none" | "future" = !list.length ? "none" : list.some((x) => x.late) ? "bad" : list.some((x) => x.missing) ? "warn" : d > today ? "future" : done === list.length ? "ok" : d < today ? "bad" : "info";
      return { date: d, total: list.length, done, flag };
    }),
  }));
  const uids = [...new Set([...shifts.map((s) => s.userId), ...info.flatMap((x) => [x.t.completedById, x.t.assigneeId]).filter(Boolean) as string[]])];
  const us = uids.length ? await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(inArray(users.id, uids)) : [];
  const pname = new Map(props.map((p) => [p.id, p.name]));
  const staff = us.filter((u) => u.role === "HOUSEKEEPER" || shifts.some((s) => s.userId === u.id)).map((u) => {
    const mine = shifts.filter((s) => s.userId === u.id);
    const mainP = [...new Set(mine.filter((s) => !s.support).map((s) => pname.get(s.propertyId) ?? ""))];
    const supportCount = new Map<string, number>();
    for (const s of mine.filter((x) => x.support)) supportCount.set(s.propertyId, (supportCount.get(s.propertyId) ?? 0) + 1);
    const doneBy = info.filter((x) => x.done && x.t.completedById === u.id);
    const withPhotos = doneBy.filter((x) => !x.missing).length;
    const warnings = info.filter((x) => (x.t.completedById === u.id || (!x.done && x.t.assigneeId === u.id)) && (x.late || x.missing)).length;
    return {
      userId: u.id, name: u.name, main: mainP.join(", ") || "—",
      support: [...supportCount].map(([p, n]) => `${pname.get(p)} ×${n}`).join(", ") || "—",
      shifts: mine.length, rooms: doneBy.length, photoPct: doneBy.length ? Math.round((withPhotos / doneBy.length) * 100) : null, warnings,
    };
  }).sort((a, b) => b.warnings - a.warnings || a.name.localeCompare(b.name, "vi"));
  const doneAll = info.filter((x) => x.done);
  return {
    from, days, grid, staff,
    totals: {
      total: info.length, done: doneAll.length, onTime: doneAll.filter((x) => !x.late).length, missingPhotos: info.filter((x) => x.missing).length,
      supportShifts: shifts.filter((s) => s.support).length,
      issuesNew: issues.filter((i) => i.reportedAt >= at(from, "00:00") && i.reportedAt < at(D.addDays(from, 7), "00:00")).length,
      issuesClosed: issues.filter((i) => i.resolvedAt).length,
    },
  };
}

// ---------- Cảnh báo tự động ----------
const CLEANING_ALERT_TYPES = ["CLEANING_URGENT", "ISSUE_STALE"];

/**
 * Cảnh báo dọn phòng, chạy định kỳ (job hằng ngày, hẹn giờ trong app, hoặc /api/cron/cleaning):
 * phòng sắp có khách mà chưa dọn xong, và sự cố cơ sở vật chất mở quá 24 giờ. Cảnh báo mới gửi Lark.
 */
export async function computeCleaningAlerts(db: DB, now = new Date(), sender: PushSender | null = defaultSender()) {
  const today = D.todayVN(now);
  let pushed = 0;
  let notified = 0;
  const active = new Set<string>();
  const fresh: string[] = [];
  const open = async (type: string, key: string, message: string, propertyId: string) => {
    active.add(key);
    const [ex] = await db.select().from(alerts).where(eq(alerts.key, key)).limit(1);
    if (!ex) {
      await db.insert(alerts).values({ type, key, message, propertyId, month: D.monthOf(today) });
      fresh.push(message);
    } else if (ex.resolvedAt) {
      await db.update(alerts).set({ resolvedAt: null, message }).where(eq(alerts.id, ex.id));
      fresh.push(message);
    }
  };
  const props = await db.select({ id: properties.id, name: properties.name }).from(properties).where(eq(properties.active, true));
  const board = await boardFor(db, props.map((p) => p.id), today, now);
  for (const p of props) {
    // Chỉ cảnh báo phòng còn kịp xử lý: khách sắp đến, hoặc mới đến chưa quá NOTIFY_LATE_LIMIT_MIN phút
    const urgentRooms = (board.get(p.id) ?? []).filter((x) => x.state === "urgent" && (x.minutesToCheckIn ?? 0) >= -NOTIFY_LATE_LIMIT_MIN);
    const main = urgentRooms.length ? await mainHousekeepers(db, p.id) : [];
    for (const r of urgentRooms) {
      const key = `CLEANING_URGENT:${r.taskId}:${today}`;
      const when = r.nextCheckInAt ? hmVN(r.nextCheckInAt) : "";
      await open("CLEANING_URGENT", key, `${p.name} ${r.roomName}: khách đến ${when}, phòng chưa dọn xong – dọn ngay`, p.id);
      // Đẩy thẳng tới điện thoại nhân viên dọn dẹp chính của cơ sở (và người được giao phòng này). Khóa theo việc + ngày nên không gửi lặp.
      const m = r.minutesToCheckIn ?? 0;
      const res = await notifyUsers(db, [...main, r.assigneeId ?? ""], {
        key, urgent: true, propertyId: p.id, url: `/don-dep/${r.taskId}`,
        title: `Dọn ngay ${r.roomName} · ${p.name}`,
        body: `${m >= 0 ? `Khách đến ${when}, còn ${m} phút.` : `Khách đến ${when}, đã quá ${-m} phút.`} Phòng mới làm ${r.ticks}/${r.total} việc, ${r.photos}/${r.photoNeed} ảnh.`,
      }, sender);
      notified += res.notified;
      pushed += res.pushed;
    }
  }
  const stale = await db.select().from(facilityIssues).where(and(isNull(facilityIssues.resolvedAt), lt(facilityIssues.reportedAt, new Date(now.getTime() - 86400_000))));
  for (const i of stale) {
    const p = props.find((x) => x.id === i.propertyId);
    const days = Math.floor((now.getTime() - i.reportedAt.getTime()) / 86400_000);
    // Khóa theo ngày: sự cố còn mở thì mỗi ngày nhắc lại một lần
    await open("ISSUE_STALE", `ISSUE_STALE:${i.id}:${today}`, `${p?.name ?? "Cơ sở"}: sự cố "${ISSUE_CATEGORY[i.category] ?? i.category}" mở ${days} ngày chưa xử lý – ${i.description}`, i.propertyId);
  }
  await db.update(alerts).set({ resolvedAt: new Date() }).where(and(
    inArray(alerts.type, CLEANING_ALERT_TYPES), isNull(alerts.resolvedAt), active.size ? notInArray(alerts.key, [...active]) : undefined,
  ));
  if (fresh.length) {
    const lines = fresh.slice(0, LARK_MAX_LINES);
    const more = fresh.length > LARK_MAX_LINES ? `\n… và ${fresh.length - LARK_MAX_LINES} cảnh báo khác, xem Daily report` : "";
    await notifyLark(db, `LOCI – cảnh báo dọn phòng:\n• ${lines.join("\n• ")}${more}`).catch(() => {});
  }
  return { opened: fresh.length, active: active.size, notified, pushed };
}
