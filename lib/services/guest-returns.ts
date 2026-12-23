// Dữ liệu cho trang Khách quay lại.
import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import * as D from "@/lib/domain";
import type { DB } from "@/lib/db";
import { bookings, properties, rooms } from "@/lib/db/schema";
import { allowedPropertyIds, forbidden, type SessionUser } from "@/lib/auth/access";
import { kindOf } from "@/lib/auth/kinds";
import { groupByGuest, guestPhone, regulars, returnStats, toVisits, visitsInMonth, type Regular, type ReturnStats, type StayRow } from "@/lib/domain/guest-returns";

export const TREND_MONTHS = 6;
/** Khách quen xét trên các lượt ở trong 180 ngày gần nhất. */
export const REGULAR_DAYS = 180;

/** Trang có tên khách: chỉ Admin và CSKH. */
export const canViewReturns = (u: SessionUser) => u.role === "ADMIN" || (u.role === "MANAGER" && kindOf(u.role, u.position) === "CSKH");

/** Mã khách Dayladau: cột tự tính trong DB, null khi đơn không có mã khách. */
const GUEST_ID = sql<string>`${bookings}."guest_id"`;

/** Khách quen kèm số lượt ở trong tháng đang xem. */
export type RegularRow = Regular & { inMonth: number };

export interface ReturnsDashboard {
  /** Cũ → mới; tháng cuối là tháng đang xem */
  months: string[];
  total: Record<string, ReturnStats>;
  /** Theo cơ sở: tháng đang xem và tháng trước */
  byProperty: Record<string, { cur: ReturnStats; prev: ReturnStats }>;
  active: RegularRow[];
  lapsed: RegularRow[];
}

/** Đầu ngày theo giờ Việt Nam. */
const startOf = (d: string) => new Date(`${d}T00:00:00+07:00`);

async function stays(db: DB, from: string): Promise<StayRow[]> {
  const rows = await db
    .select({
      id: bookings.id, guestId: GUEST_ID, guestName: bookings.guestName, propertyId: bookings.propertyId,
      rentalType: bookings.rentalType, inAt: bookings.checkInAt, outAt: bookings.checkOutAt,
    })
    .from(bookings)
    .where(and(eq(bookings.status, "CONFIRMED"), isNotNull(GUEST_ID), isNotNull(bookings.checkOutAt), gte(bookings.checkInAt, startOf(from))));
  return rows as StayRow[];
}

/** propertyId = null: mọi cơ sở được xem. Lượt quay lại luôn đếm trên toàn chuỗi, danh sách khách chỉ gồm khách từng ở cơ sở được xem. */
export async function returnsDashboard(db: DB, user: SessionUser, month: string, propertyId: string | null, now = new Date()): Promise<ReturnsDashboard> {
  if (!canViewReturns(user)) throw forbidden();
  const allowed = await allowedPropertyIds(db, user);
  const pids = propertyId ? allowed.filter((id) => id === propertyId) : allowed;
  const months = [month];
  while (months.length < TREND_MONTHS) months.unshift(D.prevMonth(months[0]));

  const regularFrom = D.addDays(D.todayVN(now), -REGULAR_DAYS);
  // Lùi 7 ngày để đơn gia hạn đầu tháng vẫn gộp được vào lượt ở bắt đầu từ tháng trước
  const trendFrom = D.addDays(D.firstDay(months[0]), -7);
  const visits = toVisits(await stays(db, trendFrom < regularFrom ? trendFrom : regularFrom));
  const guests = groupByGuest(visits);
  const recent = groupByGuest(visits.filter((v) => v.inAt >= +startOf(regularFrom)));

  const scope = new Set(pids);
  const prevM = months[months.length - 2];
  const reg = regulars(recent, scope, now);
  const withMonth = (rows: Regular[]): RegularRow[] => rows.map((r) => ({ ...r, inMonth: visitsInMonth(guests.get(r.guestId) ?? [], month, now) }));
  return {
    months,
    total: Object.fromEntries(months.map((m) => [m, returnStats(guests, m, scope, now)])),
    byProperty: Object.fromEntries(pids.map((id) => {
      const one = new Set([id]);
      return [id, { cur: returnStats(guests, month, one, now), prev: returnStats(guests, prevM, one, now) }];
    })),
    active: withMonth(reg.active),
    lapsed: withMonth(reg.lapsed),
  };
}

export interface GuestDetail {
  name: string;
  phone: ReturnType<typeof guestPhone>;
  /** Mọi đơn của khách ở các cơ sở được xem, mới nhất trước */
  orders: {
    id: string; code: string | null; property: string; room: string; rentalType: string | null; status: string;
    checkIn: string; checkOut: string; inAt: Date | null; outAt: Date | null;
  }[];
}

export interface CallRow extends Regular { phone: ReturnType<typeof guestPhone> }

/** Khách quen quá 30 ngày chưa quay lại, kèm số điện thoại để CSKH gọi mời lại. Ở nhiều nhất trước. */
export async function guestsToCall(db: DB, user: SessionUser, propertyId: string | null, limit: number, now = new Date()): Promise<{ total: number; rows: CallRow[] }> {
  if (!canViewReturns(user)) throw forbidden();
  const allowed = await allowedPropertyIds(db, user);
  const scope = new Set(propertyId ? allowed.filter((id) => id === propertyId) : allowed);
  if (!scope.size) return { total: 0, rows: [] };
  const guests = groupByGuest(toVisits(await stays(db, D.addDays(D.todayVN(now), -REGULAR_DAYS))));
  const { lapsed } = regulars(guests, scope, now);
  const top = lapsed.slice(0, limit);
  if (!top.length) return { total: 0, rows: [] };
  const found = await db
    .select({ guestId: GUEST_ID, phone: sql<string | null>`${bookings.rawPayload}#>>'{guest,phone}'` })
    .from(bookings)
    .where(and(inArray(GUEST_ID, top.map((g) => g.guestId)), inArray(bookings.propertyId, allowed)));
  return {
    total: lapsed.length,
    rows: top.map((g) => {
      const phones = found.filter((f) => f.guestId === g.guestId).map((f) => guestPhone(f.phone)).filter((p) => p !== null);
      return { ...g, phone: phones.find((p) => p.tel) ?? phones[0] ?? null };
    }),
  };
}

/** Chi tiết một khách. null khi không có khách này, hoặc khách chưa từng ở cơ sở người xem được giao. */
export async function guestDetail(db: DB, user: SessionUser, guestId: string): Promise<GuestDetail | null> {
  if (!canViewReturns(user)) throw forbidden();
  const allowed = await allowedPropertyIds(db, user);
  if (!allowed.length || !guestId) return null;
  const rows = await db
    .select({
      id: bookings.id, code: bookings.externalId, property: properties.name, room: rooms.name, rentalType: bookings.rentalType, status: bookings.status,
      checkIn: bookings.checkIn, checkOut: bookings.checkOut, inAt: bookings.checkInAt, outAt: bookings.checkOutAt, guestName: bookings.guestName,
      phone: sql<string | null>`${bookings.rawPayload}#>>'{guest,phone}'`,
    })
    .from(bookings)
    .innerJoin(properties, eq(properties.id, bookings.propertyId))
    .innerJoin(rooms, eq(rooms.id, bookings.roomId))
    .where(and(eq(GUEST_ID, guestId), inArray(bookings.propertyId, allowed)))
    .orderBy(desc(bookings.checkIn), desc(bookings.checkInAt));
  if (!rows.length) return null;
  // Dayladau che số ở một số đơn; đơn khác của cùng khách có số đầy đủ thì dùng số đó
  const phones = rows.map((r) => guestPhone(r.phone)).filter((p) => p !== null);
  return {
    name: rows.find((r) => r.guestName)?.guestName ?? "Khách chưa có tên",
    phone: phones.find((p) => p.tel) ?? phones[0] ?? null,
    orders: rows.map(({ guestName: _n, phone: _p, ...r }) => r),
  };
}
