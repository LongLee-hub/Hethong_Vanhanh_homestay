// Số liệu cho Bảng KPI (ma trận David Parmenter): gom dữ liệu tháng của các cơ sở người xem được phép, rồi tính bằng lib/domain/kpi-matrix.ts.
import { and, eq, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";
import * as D from "../domain";
import type { DB } from "../db";
import { bookingNights, bookings, expenseCategories, expenses, facilityIssues, listingRanks, reviews, rooms } from "../db/schema";
import { can, forbidden, type SessionUser } from "../auth/access";
import { visibleProperties } from "../queries";
import { cleaningOutcomes } from "./cleaning";
import { buildKpiMatrix, DEPTS_BY_ROLE, personalKpis, propertyRow, type Dept, type IssueSnap, type PropertySnap } from "../domain/kpi-matrix";

/** Ai xem được Bảng KPI: Admin (cả hệ thống), quản lý cơ sở (CSKH, giám sát buồng phòng), buồng phòng (KPI của mình). Luôn trong cơ sở được giao. */
export const canViewKpiMatrix = (user: SessionUser) => can(user, "admin") || user.role === "MANAGER" || user.role === "HOUSEKEEPER";
/** "all": ma trận đủ; "dept": một số bộ phận; "mine": KPI cá nhân, không có số tiền. */
export const kpiScope = (user: SessionUser): "all" | "dept" | "mine" => (can(user, "admin") ? "all" : user.role === "HOUSEKEEPER" ? "mine" : "dept");

/** Loại chi phí tính vào "chi phí buồng phòng" và "sửa chữa", nhận theo tên loại. */
export const HK_COST_RE = /dọn|buồng|giặt|nhu yếu|vật tư|tiêu hao|amenit/i;
export const REPAIR_COST_RE = /sửa|bảo trì|bảo dưỡng/i;
const RECUR_DAYS = 30;
const at = (date: string, hm: string) => new Date(`${date}T${hm}:00+07:00`);

/** Kỳ tính của tháng: từ đầu tháng đến hết hôm nay (tháng đang chạy) hoặc hết tháng (tháng đã qua). */
export function matrixPeriod(month: string, today: string) {
  const from = D.firstDay(month);
  const last = D.lastDay(month);
  const to = today < last ? today : last;
  const daysInMonth = D.daysInMonth(month);
  const daysElapsed = to < from ? 0 : D.eachDay(from, to).length;
  const prevFrom = D.firstDay(D.prevMonth(month));
  const prevLast = D.lastDay(D.prevMonth(month));
  const prevTo = daysElapsed ? (D.addDays(prevFrom, daysElapsed - 1) < prevLast ? D.addDays(prevFrom, daysElapsed - 1) : prevLast) : prevFrom;
  return { from, to, daysInMonth, daysElapsed, prevFrom, prevTo };
}

/** Sự cố đã đóng mà cùng phòng (không gắn phòng thì cùng cơ sở), cùng loại lại báo trong 30 ngày sau lúc đóng. */
export function markRecurred<T extends { id: string; propertyId: string; roomId: string | null; category: string; reportedAt: Date; resolvedAt: Date | null }>(list: T[]): Map<string, boolean> {
  const key = (i: T) => `${i.propertyId}|${i.roomId ?? ""}|${i.category}`;
  return new Map(list.map((i) => [i.id, !!i.resolvedAt && list.some((j) => j.id !== i.id && key(j) === key(i)
    && j.reportedAt > i.resolvedAt! && j.reportedAt.getTime() <= i.resolvedAt!.getTime() + RECUR_DAYS * 86_400_000)]));
}

export async function kpiMatrix(db: DB, user: SessionUser, month: string, opts: { propertyId?: string | null; now?: Date } = {}) {
  if (!canViewKpiMatrix(user)) throw forbidden();
  const now = opts.now ?? new Date();
  const today = D.todayVN(now);
  const per = matrixPeriod(month, today);
  const all = (await visibleProperties(db, user)).filter((p) => p.active);
  const props = opts.propertyId ? all.filter((p) => p.id === opts.propertyId) : all;
  const ids = props.map((p) => p.id);
  const scope = kpiScope(user);
  const depts: Dept[] = DEPTS_BY_ROLE[user.role] ?? [];
  const pick = (snaps: PropertySnap[]) => scope === "mine"
    ? personalKpis({ props: snaps, userId: user.id, daysElapsed: per.daysElapsed, daysInMonth: per.daysInMonth })
    : buildKpiMatrix({ props: snaps, daysElapsed: per.daysElapsed, daysInMonth: per.daysInMonth, now }).filter((k) => depts.includes(k.dept));
  const empty = { month, ...per, scope, depts, properties: all.map((p) => ({ id: p.id, name: p.name })), kpis: pick([]), rows: [] as ReturnType<typeof propertyRow>[] };
  if (!ids.length || per.daysElapsed === 0) return empty;

  const [nights, exps, revs, outcomes, orders, issueRows, ranks] = await Promise.all([
    scope === "mine" ? [] : db.select({ propertyId: bookingNights.propertyId, netAmount: bookingNights.netAmount, kind: bookingNights.kind }).from(bookingNights)
      .where(and(inArray(bookingNights.propertyId, ids), gte(bookingNights.nightDate, per.from), lte(bookingNights.nightDate, per.to))),
    scope === "mine" ? [] : db.select({ propertyId: expenses.propertyId, amount: expenses.amount, category: expenseCategories.name }).from(expenses)
      .innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.id))
      .where(and(eq(expenses.month, month), inArray(expenses.propertyId, ids), ne(expenses.approvalStatus, "REJECTED"))),
    db.select({ propertyId: reviews.propertyId, score: reviews.score, cleanliness: reviews.cleanliness }).from(reviews)
      .where(and(inArray(reviews.propertyId, ids), gte(reviews.reviewDate, per.from), lte(reviews.reviewDate, per.to))),
    cleaningOutcomes(db, ids, per.from, per.to, now),
    scope === "mine" ? [] : db.select({ propertyId: bookings.propertyId, checkIn: bookings.checkIn, status: bookings.status, rentalType: bookings.rentalType }).from(bookings)
      .where(and(inArray(bookings.propertyId, ids), or(and(gte(bookings.checkIn, per.from), lte(bookings.checkIn, per.to)), and(gte(bookings.checkIn, per.prevFrom), lte(bookings.checkIn, per.prevTo))))),
    // Sự cố báo từ đầu kỳ (cả báo sau kỳ để xét tái phát) và sự cố còn mở từ trước
    db.select().from(facilityIssues).where(and(inArray(facilityIssues.propertyId, ids), or(gte(facilityIssues.reportedAt, at(per.from, "00:00")), isNull(facilityIssues.resolvedAt)))),
    scope !== "all" ? [] : db.select({ propertyId: rooms.propertyId, roomId: listingRanks.roomId, week: listingRanks.week, top: listingRanks.top }).from(listingRanks)
      .innerJoin(rooms, eq(rooms.id, listingRanks.roomId))
      .where(and(inArray(rooms.propertyId, ids), gte(listingRanks.week, D.addDays(per.from, -6)), lte(listingRanks.week, per.to))),
  ]);
  const rankWeek = ranks.reduce((m, r) => (r.week > m ? r.week : m), "");
  const recurred = markRecurred(issueRows);
  const start = at(per.from, "00:00");
  const end = at(D.addDays(per.to, 1), "00:00");
  const inPeriod = (d: string) => d >= per.from && d <= per.to;

  const snaps: PropertySnap[] = props.map((p) => {
    const ns = nights.filter((n) => n.propertyId === p.id);
    const ex = exps.filter((e) => e.propertyId === p.id);
    const os = orders.filter((o) => o.propertyId === p.id);
    const cur = os.filter((o) => inPeriod(o.checkIn));
    const prev = os.filter((o) => !inPeriod(o.checkIn));
    const hourly = (list: typeof os) => list.filter((o) => o.status === "CONFIRMED" && D.isHourlyRental(o.rentalType)).length;
    const issues: IssueSnap[] = issueRows
      .filter((i) => i.propertyId === p.id && i.reportedAt < end && (i.reportedAt >= start || !i.resolvedAt))
      .map((i) => ({ category: i.category, reportedAt: i.reportedAt, resolvedAt: i.resolvedAt && i.resolvedAt < end ? i.resolvedAt : null, recurred: recurred.get(i.id) ?? false }));
    return {
      id: p.id, name: p.name,
      availableNights: D.availableNights(p.rooms, per.from, per.to),
      soldNights: ns.filter((n) => n.kind === "NIGHT").length,
      revenue: ns.reduce((s, n) => s + n.netAmount, 0),
      hkCost: ex.filter((e) => HK_COST_RE.test(e.category)).reduce((s, e) => s + e.amount, 0),
      repairCost: ex.filter((e) => REPAIR_COST_RE.test(e.category)).reduce((s, e) => s + e.amount, 0),
      reviews: revs.filter((r) => r.propertyId === p.id).map((r) => ({ overall: Number(r.score) || null, cleanliness: r.cleanliness })),
      cleanings: outcomes.filter((o) => o.t.propertyId === p.id).map((o) => ({ done: o.done, late: o.late, missing: o.missing, minutes: o.minutes, completedById: o.t.completedById, assigneeId: o.t.assigneeId })),
      orders: cur.length,
      cancelledOrders: cur.filter((o) => o.status === "CANCELLED").length,
      hourlyOrders: hourly(cur),
      hourlyOrdersPrev: hourly(prev),
      issues,
      listings: { checked: ranks.filter((r) => r.propertyId === p.id && r.week === rankWeek).length, top: ranks.filter((r) => r.propertyId === p.id && r.week === rankWeek && r.top).length },
    };
  });
  return {
    ...empty,
    kpis: pick(snaps),
    rows: scope === "mine" ? [] : snaps.map((s) => propertyRow(s, per.daysElapsed, per.daysInMonth)),
  };
}

export type KpiMatrixData = Awaited<ReturnType<typeof kpiMatrix>>;
