// Dữ liệu cho trang Phân tích đơn: đơn theo tháng nhận phòng, theo cơ sở, trong các cơ sở người dùng được xem.
import { and, gte, inArray, lte } from "drizzle-orm";
import * as D from "@/lib/domain";
import { orderStats, type OrderRow, type OrderStats } from "@/lib/domain/orders";
import type { DB } from "@/lib/db";
import { bookings } from "@/lib/db/schema";
import { allowedPropertyIds, type SessionUser } from "@/lib/auth/access";

export const TREND_MONTHS = 6;

export interface OrderDashboard {
  /** Các tháng của xu hướng, cũ → mới; tháng cuối là tháng đang xem */
  months: string[];
  /** Đơn của tháng đang xem (để tính theo phòng) */
  current: OrderRow[];
  /** Mọi đơn của các tháng xu hướng */
  all: OrderRow[];
  /** Chỉ số theo tháng, toàn phạm vi */
  total: Record<string, OrderStats>;
  /** Chỉ số theo cơ sở rồi theo tháng */
  byProperty: Record<string, Record<string, OrderStats>>;
}

/** Đơn có ngày nhận phòng trong [từ, đến], chỉ cột cần cho thống kê. */
async function ordersByCheckIn(db: DB, propertyIds: string[], from: string, to: string): Promise<OrderRow[]> {
  if (!propertyIds.length) return [];
  return db
    .select({
      id: bookings.id, propertyId: bookings.propertyId, roomId: bookings.roomId, channel: bookings.channel,
      checkIn: bookings.checkIn, checkOut: bookings.checkOut, bookedAt: bookings.bookedAt,
      grossAmount: bookings.grossAmount, commissionAmount: bookings.commissionAmount, netAmount: bookings.netAmount,
      status: bookings.status, rentalType: bookings.rentalType,
    })
    .from(bookings)
    .where(and(inArray(bookings.propertyId, propertyIds), gte(bookings.checkIn, from), lte(bookings.checkIn, to)));
}

/** propertyId = null: mọi cơ sở được xem; có id thì chỉ cơ sở đó (phải nằm trong phạm vi được xem). */
export async function orderDashboard(db: DB, user: SessionUser, month: string, propertyId: string | null): Promise<OrderDashboard> {
  const allowed = await allowedPropertyIds(db, user);
  const pids = propertyId ? allowed.filter((id) => id === propertyId) : allowed;
  const months: string[] = [month];
  while (months.length < TREND_MONTHS) months.unshift(D.prevMonth(months[0]));
  const rows = await ordersByCheckIn(db, pids, D.firstDay(months[0]), D.lastDay(month));

  const byMonth = (rs: OrderRow[]) => Object.fromEntries(months.map((m) => [m, orderStats(rs.filter((r) => D.monthOf(r.checkIn) === m))]));
  return {
    months,
    current: rows.filter((r) => D.monthOf(r.checkIn) === month),
    all: rows,
    total: byMonth(rows),
    byProperty: Object.fromEntries(pids.map((id) => [id, byMonth(rows.filter((r) => r.propertyId === id))])),
  };
}
