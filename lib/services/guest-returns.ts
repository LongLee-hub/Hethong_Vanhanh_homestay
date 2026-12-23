// Dữ liệu cho trang Khách quay lại.
import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import * as D from "@/lib/domain";
import type { DB } from "@/lib/db";
import { bookings } from "@/lib/db/schema";
import { allowedPropertyIds, forbidden, type SessionUser } from "@/lib/auth/access";
import { kindOf } from "@/lib/auth/kinds";
import { groupByGuest, regulars, returnStats, toVisits, type Regular, type ReturnStats, type StayRow } from "@/lib/domain/guest-returns";

export const TREND_MONTHS = 6;
/** Khách quen xét trên các lượt ở trong 180 ngày gần nhất. */
export const REGULAR_DAYS = 180;

/** Trang có tên khách: chỉ Admin và CSKH. */
export const canViewReturns = (u: SessionUser) => u.role === "ADMIN" || (u.role === "MANAGER" && kindOf(u.role, u.position) === "CSKH");

/** Mã khách Dayladau: cột tự tính trong DB, null khi đơn không có mã khách. */
const GUEST_ID = sql<string>`${bookings}."guest_id"`;

export interface ReturnsDashboard {
  /** Cũ → mới; tháng cuối là tháng đang xem */
  months: string[];
  total: Record<string, ReturnStats>;
  /** Theo cơ sở: tháng đang xem và tháng trước */
  byProperty: Record<string, { cur: ReturnStats; prev: ReturnStats }>;
  active: Regular[];
  lapsed: Regular[];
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
  return {
    months,
    total: Object.fromEntries(months.map((m) => [m, returnStats(guests, m, scope, now)])),
    byProperty: Object.fromEntries(pids.map((id) => {
      const one = new Set([id]);
      return [id, { cur: returnStats(guests, month, one, now), prev: returnStats(guests, prevM, one, now) }];
    })),
    ...regulars(recent, scope, now),
  };
}
