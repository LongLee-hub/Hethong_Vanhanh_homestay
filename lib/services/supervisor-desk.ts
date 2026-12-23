// Các việc hằng ngày, hằng tuần khác của giám sát buồng phòng:
// kiểm tra vào ca lúc 9h, theo dõi sự cố từ mọi nguồn (hotline, dọn dẹp, đánh giá), chăm sóc listing.
import { and, asc, desc, eq, gte, inArray, isNull, like, lt, lte, ne, or, gt } from "drizzle-orm";
import * as D from "../domain";
import type { DB } from "../db";
import { attendance, bookings, listingRanks, notifications, properties, reviews, rooms, shiftReports, userPropertyAccess, users } from "../db/schema";
import { allowedPropertyIds, badRequest, forbidden, type SessionUser } from "../auth/access";
import { kindOf } from "../auth/kinds";
import { SCORE_FIELDS, type ScoreField } from "../dayladau/reviews";
import { hmVN, listIssues, roomShort } from "./cleaning";
import { openReviews } from "./cskh-home";
import { defaultSender, notifyUsers, type PushSender } from "./notify";
import { CRITERION_LABEL, WEAK_SCORE } from "./reviews";
import { canSupervise } from "./supervisor";
import { listIncidents, mondayOf } from "./work-reports";

const MIN = 60_000;
/** Giờ giám sát kiểm tra mọi cơ sở đã có người vào ca. */
export const SHIFT_CHECK_HOUR = 9;
export const REMIND_MIN = 15;

async function propsOf(db: DB, user: SessionUser) {
  if (!canSupervise(user)) throw forbidden();
  const ids = await allowedPropertyIds(db, user);
  return ids.length
    ? db.select({ id: properties.id, name: properties.name, address: properties.address }).from(properties)
      .where(and(inArray(properties.id, ids), eq(properties.active, true))).orderBy(asc(properties.name))
    : [];
}
const isCleaner = (u: { position: string | null }) => kindOf("HOUSEKEEPER", u.position) === "CLEANER";

// ---------- Vào ca ----------

export interface ShiftEntry { id: string; name: string; at: Date; outAt: Date | null; support: boolean; photoUrl: string | null; address: string | null; hasGps: boolean; checkedAt: Date | null }
export interface ShiftProperty { id: string; name: string; address: string | null; entries: ShiftEntry[]; absent: { id: string; name: string; remindedAt: Date | null }[] }

export async function shiftCheck(db: DB, user: SessionUser, now = new Date()) {
  const today = D.todayVN(now);
  const props = await propsOf(db, user);
  const ids = props.map((p) => p.id);
  const afterHour = now >= new Date(`${today}T0${SHIFT_CHECK_HOUR}:00:00+07:00`);
  if (!ids.length) return { today, afterHour, properties: [] as ShiftProperty[], covered: 0, empty: [] as ShiftProperty[], unchecked: 0, people: 0 };
  const [rows, owners, reminds] = await Promise.all([
    db.select({
      id: attendance.id, userId: attendance.userId, name: users.name, position: users.position, propertyId: attendance.propertyId, at: attendance.checkInAt, outAt: attendance.checkOutAt,
      support: attendance.support, photoUrl: attendance.photoUrl, address: attendance.checkInAddress, lat: attendance.lat, checkedAt: attendance.checkedAt,
    }).from(attendance).innerJoin(users, eq(users.id, attendance.userId))
      .where(and(eq(attendance.date, today), eq(users.role, "HOUSEKEEPER"))).orderBy(asc(attendance.checkInAt)),
    db.select({ id: users.id, name: users.name, position: users.position, propertyId: userPropertyAccess.propertyId }).from(users)
      .innerJoin(userPropertyAccess, eq(userPropertyAccess.userId, users.id))
      .where(and(eq(users.active, true), eq(users.role, "HOUSEKEEPER"), inArray(userPropertyAccess.propertyId, ids))).orderBy(asc(users.name)),
    db.select({ userId: notifications.userId, at: notifications.createdAt }).from(notifications).where(like(notifications.key, `shift:${today}:%`)).orderBy(desc(notifications.createdAt)),
  ]);
  const cleaners = rows.filter(isCleaner);
  const working = new Set(cleaners.map((r) => r.userId));
  const list: ShiftProperty[] = props.map((p) => ({
    ...p,
    entries: cleaners.filter((r) => r.propertyId === p.id).map((r) => ({ id: r.id, name: r.name, at: r.at, outAt: r.outAt, support: r.support, photoUrl: r.photoUrl, address: r.address, hasGps: r.lat !== null, checkedAt: r.checkedAt })),
    absent: owners.filter((o) => o.propertyId === p.id && isCleaner(o) && !working.has(o.id)).map((o) => ({ id: o.id, name: o.name, remindedAt: reminds.find((n) => n.userId === o.id)?.at ?? null })),
  }));
  // Cơ sở chưa có ai lên đầu, rồi cơ sở còn ảnh chưa kiểm
  const rank = (p: ShiftProperty) => (!p.entries.length ? 0 : p.entries.some((e) => !e.checkedAt) ? 1 : 2);
  list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "vi"));
  const entries = list.flatMap((p) => p.entries);
  return {
    today, afterHour, properties: list, covered: list.filter((p) => p.entries.length).length, empty: list.filter((p) => !p.entries.length),
    unchecked: entries.filter((e) => !e.checkedAt).length, people: entries.length,
  };
}

/** Xác nhận đã xem ảnh vào ca. Chỉ nhận đúng các lượt đang hiện trên màn hình, để người vào ca sau không bị tính là đã kiểm. */
export async function confirmShifts(db: DB, user: SessionUser, ids: string[], now = new Date()) {
  const props = await propsOf(db, user);
  if (!ids.length || !props.length) throw badRequest("Chưa có lượt vào ca nào để xác nhận");
  const done = await db.update(attendance).set({ checkedAt: now, checkedById: user.id })
    .where(and(inArray(attendance.id, ids), eq(attendance.date, D.todayVN(now)), inArray(attendance.propertyId, props.map((p) => p.id)), isNull(attendance.checkedAt)))
    .returning({ id: attendance.id });
  if (!done.length) throw badRequest("Các lượt này đã được xác nhận, tải lại trang");
  return done.length;
}

export async function remindShift(db: DB, user: SessionUser, userId: string, sender: PushSender | null = defaultSender(), now = new Date()) {
  const v = await shiftCheck(db, user, now);
  const p = v.properties.find((x) => x.absent.some((a) => a.id === userId));
  const who = p?.absent.find((a) => a.id === userId);
  if (!p || !who) throw badRequest("Người này đã vào ca, tải lại trang");
  if (who.remindedAt && now.getTime() - who.remindedAt.getTime() < REMIND_MIN * MIN) throw badRequest(`Vừa nhắc ${who.name} lúc ${hmVN(who.remindedAt)}`);
  const r = await notifyUsers(db, [userId], {
    key: `shift:${v.today}:${userId}:${now.getTime()}`, propertyId: p.id, urgent: true, url: "/attendance",
    title: `Bạn chưa vào ca · ${p.name}`, body: `Chụp ảnh vào ca ở mục Chấm công. Nếu hôm nay nghỉ hoặc làm ca sau, báo lại ${user.name}.`,
  }, sender);
  return { name: who.name, pushed: r.pushed > 0 };
}

// ---------- Sự cố từ mọi nguồn ----------

export type CaseSource = "hotline" | "clean" | "review";
export const CASE_SOURCE: Record<CaseSource, string> = { hotline: "Hotline", clean: "Dọn dẹp", review: "Đánh giá" };

/** Sự cố khách báo qua hotline (CSKH ghi), sự cố dọn dẹp báo, đánh giá thấp chưa xử lý; kèm ghi chú trong báo cáo cuối ca từ hôm qua. */
export async function supervisorCases(db: DB, user: SessionUser, propertyId: string | null = null, now = new Date()) {
  const props = await propsOf(db, user);
  const ids = props.map((p) => p.id).filter((id) => !propertyId || id === propertyId);
  const today = D.todayVN(now);
  if (!ids.length) return { props, hotline: [], clean: [], review: [], notes: [], closed: 0 };
  const since = new Date(now.getTime() - 7 * 86400_000);
  const [hot, issues, revs, reports] = await Promise.all([
    listIncidents(db, user, {}, now).then((l) => l.filter((i) => ids.includes(i.propertyId))),
    listIssues(db, user, { propertyIds: ids, since }, now),
    openReviews(db, user, ids, now),
    db.select({
      id: shiftReports.id, name: users.name, position: shiftReports.position, date: shiftReports.date, propertyName: properties.name, propertyId: shiftReports.propertyId,
      unfinished: shiftReports.unfinished, supplies: shiftReports.supplies, lostItems: shiftReports.lostItems, handover: shiftReports.handover, at: shiftReports.submittedAt, userId: shiftReports.userId,
    }).from(shiftReports).innerJoin(users, eq(users.id, shiftReports.userId)).leftJoin(properties, eq(properties.id, shiftReports.propertyId))
      .where(and(gte(shiftReports.date, D.addDays(today, -1)), inArray(shiftReports.position, ["CSKH", "CLEANER"]))).orderBy(desc(shiftReports.submittedAt)),
  ]);
  // Báo cáo không ghi cơ sở thì chỉ hiện khi người nộp được giao ít nhất một cơ sở trong phạm vi
  const access = reports.length ? await db.select({ userId: userPropertyAccess.userId }).from(userPropertyAccess)
    .where(and(inArray(userPropertyAccess.userId, reports.map((r) => r.userId)), inArray(userPropertyAccess.propertyId, ids))) : [];
  const near = new Set(access.map((a) => a.userId));
  return {
    props,
    hotline: hot.filter((i) => !i.resolvedAt),
    clean: issues.filter((i) => !i.resolvedAt),
    review: revs,
    notes: reports.filter((r) => (r.propertyId ? ids.includes(r.propertyId) : near.has(r.userId)) && (r.unfinished || r.supplies || r.lostItems || r.handover)),
    closed: hot.filter((i) => i.resolvedAt && i.resolvedAt >= since).length + issues.filter((i) => i.resolvedAt && i.resolvedAt >= since).length,
  };
}

// ---------- Chăm sóc listing ----------

// Ngưỡng chọn theo dữ liệu thật 23/12/2026 (124 phòng): 9/10 phòng có đơn mới trong 1 ngày, nên 3 ngày không có đơn đã là bất thường (6 phòng).
// Khách đặt sát ngày nên đêm trống sắp tới không nói lên gì (84 phòng trống 4/7 đêm tới); nhìn 14 đêm vừa qua thì chỉ 21 phòng trống từ 5 đêm.
/** Quá chừng này ngày không có đơn mới thì cần xem lại listing (có thể bị ẩn, giá cao, lịch đang khóa). */
export const NO_ORDER_DAYS = 3;
export const LOOK_BACK_NIGHTS = 14;
/** Trống từ chừng này đêm trong LOOK_BACK_NIGHTS đêm vừa qua. */
export const EMPTY_NIGHTS = 5;
export const REVIEW_DAYS = 90;
export const MIN_REVIEWS = 3;

export interface ListingRow {
  roomId: string; room: string; propertyId: string; propertyName: string; linked: boolean;
  /** Số ngày từ đơn mới nhất; null = chưa có đơn nào. */
  sinceOrder: number | null;
  /** Đêm trống trong LOOK_BACK_NIGHTS đêm vừa qua, chỉ tính từ khi phòng mở. */
  emptyNights: number;
  score: number | null; reviews: number; weakest: { key: ScoreField; label: string; score: number } | null;
  flags: ("order" | "empty" | "score")[];
  /** Thứ hạng tuần này: true = trang 1, null = chưa kiểm. */
  top: boolean | null; lastTop: boolean | null;
}

export async function listingCare(db: DB, user: SessionUser, propertyId: string | null = null, now = new Date()) {
  const props = await propsOf(db, user);
  const ids = props.map((p) => p.id).filter((id) => !propertyId || id === propertyId);
  const today = D.todayVN(now);
  const week = mondayOf(today);
  const base = { props, week, rows: [] as ListingRow[] };
  if (!ids.length) return base;
  const from = D.addDays(today, -LOOK_BACK_NIGHTS);
  const list = await db.select({ id: rooms.id, name: rooms.name, propertyId: rooms.propertyId, openedOn: rooms.openedOn, listing: rooms.dayladauRoomId }).from(rooms)
    .where(and(inArray(rooms.propertyId, ids), lte(rooms.openedOn, today), or(isNull(rooms.closedOn), gt(rooms.closedOn, today)))).orderBy(asc(rooms.name));
  const [orders, past, revs, ranks] = await Promise.all([
    db.select({ roomId: bookings.roomId, bookedAt: bookings.bookedAt, checkIn: bookings.checkIn }).from(bookings)
      .where(and(inArray(bookings.propertyId, ids), ne(bookings.status, "CANCELLED"), gte(bookings.checkIn, D.addDays(today, -60)))),
    db.select({ roomId: bookings.roomId, checkIn: bookings.checkIn, checkOut: bookings.checkOut, rentalType: bookings.rentalType }).from(bookings)
      .where(and(inArray(bookings.propertyId, ids), ne(bookings.status, "CANCELLED"), lt(bookings.checkIn, today), gt(bookings.checkOut, from))),
    db.select().from(reviews).where(and(inArray(reviews.propertyId, ids), gte(reviews.reviewDate, D.addDays(today, -REVIEW_DAYS)))),
    db.select().from(listingRanks).where(and(gte(listingRanks.week, D.addDays(week, -7)), inArray(listingRanks.roomId, list.map((r) => r.id).concat("")))),
  ]);
  const nights = Array.from({ length: LOOK_BACK_NIGHTS }, (_, i) => D.addDays(from, i));
  const daysFrom = (d: string) => Math.round((Date.parse(today) - Date.parse(d)) / 86400_000);
  const nameOf = new Map(props.map((p) => [p.id, p.name]));
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const rows: ListingRow[] = list.map((r) => {
    // Đơn không có ngày đặt thì lấy ngày nhận phòng (nếu đã qua)
    const booked = orders.filter((o) => o.roomId === r.id).map((o) => o.bookedAt ?? o.checkIn).filter((d) => d <= today).sort();
    const last = booked[booked.length - 1];
    const sinceOrder = last ? daysFrom(last) : null;
    const stays = past.filter((b) => b.roomId === r.id && !D.isHourlyRental(b.rentalType));
    const emptyNights = nights.filter((n) => n >= r.openedOn && !stays.some((b) => b.checkIn <= n && b.checkOut > n)).length;
    const rv = revs.filter((x) => x.roomId === r.id);
    const score = avg(rv.map((x) => Number(x.score)).filter((n) => n > 0));
    const weak = SCORE_FIELDS.map((k) => ({ key: k, label: CRITERION_LABEL[k], score: avg(rv.map((x) => x[k]).filter((n): n is number => !!n)) }))
      .filter((x): x is { key: ScoreField; label: string; score: number } => x.score !== null).sort((a, b) => a.score - b.score)[0] ?? null;
    const flags: ListingRow["flags"] = [];
    // Phòng vừa mở thì chưa xét
    if (daysFrom(r.openedOn) >= NO_ORDER_DAYS && (sinceOrder === null || sinceOrder >= NO_ORDER_DAYS)) flags.push("order");
    if (emptyNights >= EMPTY_NIGHTS) flags.push("empty");
    if (score !== null && rv.length >= MIN_REVIEWS && score < WEAK_SCORE) flags.push("score");
    const rank = (w: string) => ranks.find((x) => x.roomId === r.id && x.week === w)?.top ?? null;
    return {
      roomId: r.id, room: roomShort(r.name), propertyId: r.propertyId, propertyName: nameOf.get(r.propertyId) ?? "", linked: !!r.listing,
      sinceOrder, emptyNights, score, reviews: rv.length, weakest: weak && weak.score < WEAK_SCORE ? weak : null, flags, top: rank(week), lastTop: rank(D.addDays(week, -7)),
    };
  });
  rows.sort((a, b) => b.flags.length - a.flags.length || (b.sinceOrder ?? 99) - (a.sinceOrder ?? 99) || b.emptyNights - a.emptyNights || a.propertyName.localeCompare(b.propertyName, "vi") || a.room.localeCompare(b.room, "vi"));
  return { ...base, rows };
}

/** Ghi thứ hạng tuần này cho các listing đã kiểm; ghi lại thì thay kết quả cũ của tuần. */
export async function saveRanks(db: DB, user: SessionUser, items: { roomId: string; top: boolean }[], now = new Date()) {
  const props = await propsOf(db, user);
  if (!items.length) throw badRequest("Chọn kết quả cho ít nhất một listing");
  const ok = props.length ? await db.select({ id: rooms.id }).from(rooms).where(and(inArray(rooms.id, items.map((i) => i.roomId)), inArray(rooms.propertyId, props.map((p) => p.id)))) : [];
  if (ok.length !== new Set(items.map((i) => i.roomId)).size) throw forbidden("Có listing không thuộc cơ sở của bạn");
  const week = mondayOf(D.todayVN(now));
  for (const i of items) {
    await db.insert(listingRanks).values({ roomId: i.roomId, week, top: i.top, checkedById: user.id, checkedAt: now })
      .onConflictDoUpdate({ target: [listingRanks.roomId, listingRanks.week], set: { top: i.top, checkedById: user.id, checkedAt: now } });
  }
  return items.length;
}
