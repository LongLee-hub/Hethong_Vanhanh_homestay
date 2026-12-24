// Trang chính CSKH: khách nhận và trả phòng sắp tới kèm tình trạng phòng, và đánh giá thấp chờ xử lý.
import { and, desc, eq, inArray } from "drizzle-orm";
import * as D from "../domain";
import type { DB } from "../db";
import { properties, rooms, tasks } from "../db/schema";
import { allowedPropertyIds, badRequest, forbidden, type SessionUser } from "../auth/access";
import { isCskh } from "../auth/kinds";
import { boardFor, dayVN, hmVN, roomGrid, type CleanState, type RoomSchedule, type ScheduleStay } from "./cleaning";
import { loadTaskForWork, setTaskStatus } from "./tasks";
import { CSKH_DAY_END_H, CSKH_DAY_START_H, isCskhDayShift } from "./work-reports";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Khách vào trong chừng này phút mà phòng chưa xong thì tính là gấp. */
export const SOON_MIN = 120;
/** Khách đã tới giờ vào mà phòng chưa xong vẫn giữ ở đầu danh sách thêm chừng này phút. */
export const LATE_KEEP_MIN = 60;

export const canViewCskhHome = (u: SessionUser) => u.role === "ADMIN" || isCskh(u);

/** Xử lý đánh giá thấp: CSKH, và quản lý / giám sát ở tab Sự cố. */
const canHandleReviews = (u: SessionUser) => canViewCskhHome(u) || u.role === "MANAGER";

export interface RoomReadiness { ready: boolean; label: string; tone: "ok" | "fc" | "warn" | "bad" | "" }

export interface FlowRow {
  bookingId: string;
  propertyId: string;
  roomName: string;
  guestName: string | null;
  hourly: boolean;
  at: Date;
  /** Phút tới giờ vào / ra; âm là đã qua. */
  inMin: number;
}
export interface ArrivalRow extends FlowRow { room: RoomReadiness; urgent: boolean }
export interface DepartureRow extends FlowRow { nextAt: Date | null }

/** Phòng đã sẵn sàng cho lượt khách này chưa, xét theo lượt khách ngay trước đó trong cùng phòng. */
export function readiness(r: RoomSchedule, s: ScheduleStay, now: Date): RoomReadiness {
  const before = r.stays.filter((x) => x.bookingId !== s.bookingId && x.start < s.start);
  // Đơn gia hạn: cùng tên khách, cùng phòng, nối tiếp dưới 2 giờ thì không cần dọn
  if (s.guestName && before.some((x) => x.guestName === s.guestName && Math.abs(s.start.getTime() - x.end.getTime()) < 2 * HOUR)) {
    return { ready: true, label: "Khách ở tiếp", tone: "" };
  }
  const clash = before.find((x) => x.end > s.start);
  if (clash) return { ready: false, label: `Trùng khách trước, ra ${hmVN(clash.end)}`, tone: "bad" };
  const t = r.turns.filter((x) => x.bookingId !== s.bookingId && x.outAt <= s.start).sort((a, b) => b.outAt.getTime() - a.outAt.getTime())[0];
  if (!t) return { ready: true, label: "Phòng trống", tone: "" };
  if (t.state === "done") return { ready: true, label: "Đã dọn", tone: "ok" };
  if (t.outAt > now) return { ready: false, label: `Khách trước ra ${hmVN(t.outAt)}`, tone: "" };
  if (t.state === "doing") return { ready: false, label: "Đang dọn", tone: "fc" };
  if (t.state === "none" || t.state === "unreported" || t.state === "missed") return { ready: false, label: "Chưa xác nhận dọn", tone: "warn" };
  return { ready: false, label: "Chưa dọn", tone: "warn" };
}

/** Hết phạm vi đang xem: nửa đêm; trong ca tối thì tới 8:00 sáng, để người trực thấy cả khách rạng sáng. */
export function flowEnd(now: Date): Date {
  const today = D.todayVN(now);
  const night = !isCskhDayShift(now) && Number(hmVN(now).slice(0, 2)) >= CSKH_DAY_END_H;
  return new Date(`${D.addDays(today, 1)}T${night ? `0${CSKH_DAY_START_H}` : "00"}:00:00+07:00`);
}

export async function guestFlow(db: DB, user: SessionUser, propertyIds: string[], now = new Date()) {
  if (!canViewCskhHome(user)) throw forbidden();
  const today = D.todayVN(now);
  const start = new Date(`${today}T00:00:00+07:00`);
  const end = flowEnd(now);
  // Lùi 2 ngày để biết lượt dọn trước đó của phòng đang trống
  const { byProperty } = await roomGrid(db, user, propertyIds, D.addDays(today, -2), D.addDays(today, 1), now);
  const arrivals: ArrivalRow[] = [];
  const departures: DepartureRow[] = [];
  for (const [propertyId, list] of byProperty) for (const r of list) for (const s of r.stays) {
    const base = { bookingId: s.bookingId, propertyId, roomName: r.roomName, guestName: s.guestName, hourly: s.hourly };
    if (s.start >= start && s.start < end) {
      const room = readiness(r, s, now);
      const inMin = Math.round((s.start.getTime() - now.getTime()) / MIN);
      arrivals.push({ ...base, at: s.start, inMin, room, urgent: !room.ready && inMin <= SOON_MIN && inMin >= -LATE_KEEP_MIN });
    }
    if (s.end >= start && s.end < end) {
      const t = r.turns.find((x) => x.bookingId === s.bookingId);
      departures.push({ ...base, at: s.end, inMin: Math.round((s.end.getTime() - now.getTime()) / MIN), nextAt: t?.nextAt ?? null });
    }
  }
  const byTime = (a: FlowRow, b: FlowRow) => a.at.getTime() - b.at.getTime() || a.roomName.localeCompare(b.roomName, "vi");
  arrivals.sort(byTime);
  departures.sort(byTime);
  return {
    end,
    arrivals: { next: arrivals.filter((a) => a.inMin >= 0 || a.urgent), past: arrivals.filter((a) => a.inMin < 0 && !a.urgent) },
    departures: { next: departures.filter((d) => d.inMin >= 0), past: departures.filter((d) => d.inMin < 0) },
    urgent: arrivals.filter((a) => a.urgent).length,
  };
}

export interface OpenReview {
  id: string; propertyId: string; propertyName: string; roomName: string | null; title: string; stars: string | null; guest: string | null;
  comment: string | null; scores: string | null; dueAt: Date; overdue: boolean;
}

/** Việc "Xử lý đánh giá" chưa xong ở các cơ sở được xem, mới nhất trước. */
export async function openReviews(db: DB, user: SessionUser, propertyIds: string[], now = new Date()): Promise<OpenReview[]> {
  if (!canHandleReviews(user)) throw forbidden();
  const allowed = await allowedPropertyIds(db, user);
  const ids = propertyIds.filter((id) => allowed.includes(id));
  if (!ids.length) return [];
  const rows = await db
    .select({ id: tasks.id, propertyId: tasks.propertyId, propertyName: properties.name, roomName: rooms.name, title: tasks.title, description: tasks.description, dueAt: tasks.dueAt })
    .from(tasks)
    .innerJoin(properties, eq(properties.id, tasks.propertyId))
    .leftJoin(rooms, eq(rooms.id, tasks.roomId))
    .where(and(eq(tasks.type, "BAD_REVIEW"), inArray(tasks.status, ["TODO", "IN_PROGRESS"]), inArray(tasks.propertyId, ids)))
    .orderBy(desc(tasks.dueAt));
  return rows.map(({ description, ...r }) => ({
    ...r,
    // Tiêu đề và mô tả do createBadReviewTask ghi (lib/dayladau/reviews.ts); việc tạo tay không khớp mẫu thì hiện nguyên tiêu đề
    stars: r.title.match(/([\d.]+)★/)?.[1] ?? null,
    guest: r.title.match(/★ – (.+?)(?: \(phòng .*\))?$/)?.[1] ?? null,
    comment: description?.match(/Nhận xét: "([\s\S]*?)"(?:\n|$)/)?.[1] ?? null,
    scores: description?.match(/Điểm: (.+)/)?.[1] ?? null,
    overdue: r.dueAt < now,
  }));
}

/** Đóng việc xử lý đánh giá: bắt buộc ghi cách xử lý, lưu vào mô tả việc để quản lý xem lại ở mục Công việc. */
export async function resolveReview(db: DB, user: SessionUser, taskId: string, note: string, now = new Date()) {
  if (!canHandleReviews(user)) throw forbidden();
  const text = note.trim().slice(0, 1000);
  if (!text) throw badRequest("Ghi ngắn gọn đã xử lý thế nào");
  const t = await loadTaskForWork(db, user, taskId);
  if (t.type !== "BAD_REVIEW") throw badRequest("Việc này không phải xử lý đánh giá");
  if (t.status === "DONE" || t.status === "CANCELLED") throw badRequest("Đánh giá này đã được đóng trước đó");
  await setTaskStatus(db, user, taskId, "DONE");
  const line = `Đã xử lý (${user.name}, ${hmVN(now)} ${D.formatDateVN(dayVN(now))}): ${text}`;
  await db.update(tasks).set({ description: [t.description, line].filter(Boolean).join("\n") }).where(eq(tasks.id, taskId));
}

// ---------- Tab Dọn dẹp của CSKH: tình trạng dọn hôm nay của mọi cơ sở ----------

/** done: đã dọn. todo: khách đã trả, chưa dọn xong. staying: khách chưa tới giờ trả. missed: khách mới đã vào mà lượt dọn trước không ai bấm xong. */
export type CleanGroup = "done" | "todo" | "staying" | "missed";
export interface CleanTile { taskId: string; roomName: string; group: CleanGroup; state: CleanState; doneAt: Date | null; outAt: Date | null; nextAt: Date | null }
export interface CleanProperty { id: string; name: string; tiles: CleanTile[]; count: Record<CleanGroup, number> }

export function cleanGroup(r: { state: CleanState; checkoutAt: Date | null }, now: Date): CleanGroup {
  if (r.state === "done" || r.state === "missed") return r.state;
  return r.state !== "doing" && r.checkoutAt && r.checkoutAt > now ? "staying" : "todo";
}

const GROUP_ORDER: Record<CleanGroup, number> = { todo: 0, done: 1, staying: 2, missed: 3 };

export async function cskhCleaning(db: DB, user: SessionUser, props: { id: string; name: string }[], now = new Date()): Promise<CleanProperty[]> {
  if (!canViewCskhHome(user)) throw forbidden();
  const allowed = await allowedPropertyIds(db, user);
  const mine = props.filter((p) => allowed.includes(p.id));
  if (!mine.length) return [];
  const board = await boardFor(db, mine.map((p) => p.id), D.todayVN(now), now);
  return mine.map((p) => {
    const count = { done: 0, todo: 0, staying: 0, missed: 0 };
    const tiles = (board.get(p.id) ?? []).map((r): CleanTile => {
      const group = cleanGroup(r, now);
      count[group]++;
      return { taskId: r.taskId, roomName: r.roomName, group, state: r.state, doneAt: r.completedAt, outAt: r.checkoutAt, nextAt: r.nextCheckInAt };
    });
    // Phòng chưa dọn lên đầu, khách sắp vào trước nhất
    tiles.sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
      || (a.group === "todo" ? (a.nextAt?.getTime() ?? Infinity) - (b.nextAt?.getTime() ?? Infinity) || 0 : 0)
      || a.roomName.localeCompare(b.roomName, "vi", { numeric: true }));
    return { ...p, tiles, count };
  });
}
