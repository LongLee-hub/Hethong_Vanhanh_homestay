// Quy tắc giá: Quản lý nhập quy tắc; app nhắc trực hotline (CSKH) tăng giá OTA trước dịp lễ / mùa,
// và lọc phòng chưa có đơn để báo giảm giá sát giờ. Chạy theo lịch cùng route /api/cron/cleaning (5 phút/lần).
import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import type { DB } from "../db";
import { bookings, pricingRules, pricingSlotDone, properties, rooms, userPropertyAccess, users } from "../db/schema";
import { allowedPropertyIds, badRequest, forbidden, notFound, type SessionUser } from "../auth/access";
import { isCskh, kindOf } from "../auth/kinds";
import * as D from "../domain";
import * as P from "../domain/pricing";
import { notifyUsers, type PushSender, defaultSender } from "./notify";

export type PricingRule = typeof pricingRules.$inferSelect;

/** Xem quy tắc giá: Admin và mọi tài khoản quyền Quản lý cơ sở (Quản lý, Giám sát, CSKH trực hotline). */
export const canViewPricing = (u: SessionUser) => u.role === "ADMIN" || u.role === "MANAGER";
/** Nhập, sửa, xóa quy tắc: Admin và Quản lý (anh Long 14/12/2026: "quản lý sẽ là người đưa quy tắc"). */
export const canEditPricing = (u: SessionUser) => u.role === "ADMIN" || (u.role === "MANAGER" && kindOf(u.role, u.position) === "MANAGER");

const isEvent = (k: string) => k === "HOLIDAY" || k === "SEASON";

export interface PricingRuleInput {
  kind: P.PricingKind;
  name: string;
  propertyIds: string[];
  startOn?: string | null;
  endOn?: string | null;
  nightPct?: number | null;
  hourlyPct?: number | null;
  priceNote?: string | null;
  notifyDaysBefore?: number;
  slotLabel?: string | null;
  slotStart?: string | null;
  slotEnd?: string | null;
  hoursBefore?: number;
  discountPct?: number | null;
  floorPrice?: number | null;
  minEmptyPct?: number;
  weekdays?: number[];
  active?: boolean;
  note?: string | null;
}

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const pctOk = (v: number | null | undefined) => v == null || (Number.isFinite(v) && v > -100 && v <= 300);

/** Kiểm tra và chuẩn hóa dữ liệu một quy tắc, trả các cột để ghi DB. */
async function clean(db: DB, user: SessionUser, i: PricingRuleInput) {
  if (!P.PRICING_KINDS.includes(i.kind)) throw badRequest("Loại quy tắc không hợp lệ");
  const name = (i.name ?? "").trim();
  if (!name) throw badRequest("Cần đặt tên quy tắc");
  const allowed = await allowedPropertyIds(db, user);
  const propertyIds = [...new Set(i.propertyIds ?? [])];
  if (propertyIds.some((p) => !allowed.includes(p))) throw notFound("Không tìm thấy cơ sở");
  const note = i.note?.trim() || null;
  const base = { kind: i.kind, name: name.slice(0, 200), propertyIds, note, active: i.active ?? true };
  if (isEvent(i.kind)) {
    if (!isDate(i.startOn) || !isDate(i.endOn)) throw badRequest("Cần ngày bắt đầu và ngày kết thúc");
    if (i.endOn < i.startOn) throw badRequest("Ngày kết thúc phải từ ngày bắt đầu trở đi");
    if (!pctOk(i.nightPct) || !pctOk(i.hourlyPct)) throw badRequest("Mức tăng giảm phải trong khoảng −99% đến +300%");
    const priceNote = i.priceNote?.trim() || null;
    if (i.nightPct == null && i.hourlyPct == null && !priceNote) throw badRequest("Cần ghi mức giá: % giá đêm, % theo giờ hoặc ghi chú giá");
    const notifyDaysBefore = i.notifyDaysBefore ?? 14;
    if (!Number.isInteger(notifyDaysBefore) || notifyDaysBefore < 0 || notifyDaysBefore > 90) throw badRequest("Số ngày báo trước phải từ 0 đến 90");
    return {
      ...base, startOn: i.startOn, endOn: i.endOn, nightPct: i.nightPct ?? null, hourlyPct: i.hourlyPct ?? null, priceNote, notifyDaysBefore,
      slotLabel: null, slotStart: null, slotEnd: null, discountPct: null, floorPrice: null,
    };
  }
  const slotStart = i.slotStart ?? "";
  const slotEnd = i.slotEnd ?? "";
  if (!P.isHHMM(slotStart) || !P.isHHMM(slotEnd)) throw badRequest("Giờ khung bán phải dạng HH:MM, ví dụ 21:00");
  if (slotStart === slotEnd) throw badRequest("Giờ bắt đầu và kết thúc khung bán phải khác nhau");
  const hoursBefore = i.hoursBefore ?? 2;
  if (!Number.isFinite(hoursBefore) || hoursBefore <= 0 || hoursBefore > 12) throw badRequest("Số giờ báo trước phải từ 0,5 đến 12");
  if (i.discountPct == null || !Number.isFinite(i.discountPct) || i.discountPct <= 0 || i.discountPct >= 100) throw badRequest("Mức giảm phải từ 1% đến 99%");
  const minEmptyPct = i.minEmptyPct ?? 0;
  if (!Number.isInteger(minEmptyPct) || minEmptyPct < 0 || minEmptyPct > 100) throw badRequest("Ngưỡng phòng trống phải từ 0 đến 100%");
  const weekdays = [...new Set(i.weekdays ?? [0, 1, 2, 3, 4, 5, 6])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (!weekdays.length) throw badRequest("Chọn ít nhất một thứ trong tuần");
  const floorPrice = i.floorPrice == null ? null : Math.round(i.floorPrice);
  if (floorPrice != null && (floorPrice < 0 || floorPrice > 100_000)) throw badRequest("Giá sàn ghi bằng nghìn đồng, ví dụ 249");
  return {
    ...base, startOn: null, endOn: null, nightPct: null, hourlyPct: null, priceNote: null, notifyDaysBefore: 14,
    slotLabel: i.slotLabel?.trim() || null, slotStart, slotEnd, hoursBefore, discountPct: i.discountPct, floorPrice, minEmptyPct, weekdays,
  };
}

function requireEdit(user: SessionUser) {
  if (!canEditPricing(user)) throw forbidden("Chỉ Quản lý hoặc Admin nhập quy tắc giá");
}

/** Quy tắc người dùng được thấy: quy tắc chung (mọi cơ sở) và quy tắc có ít nhất một cơ sở của họ. */
async function visibleRule(db: DB, user: SessionUser, id: string): Promise<PricingRule> {
  const [r] = await db.select().from(pricingRules).where(eq(pricingRules.id, id)).limit(1);
  if (!r) throw notFound("Không tìm thấy quy tắc");
  if (r.propertyIds.length) {
    const allowed = await allowedPropertyIds(db, user);
    if (!r.propertyIds.some((p) => allowed.includes(p))) throw notFound("Không tìm thấy quy tắc");
  }
  return r;
}

export async function createPricingRule(db: DB, user: SessionUser, input: PricingRuleInput) {
  requireEdit(user);
  const v = await clean(db, user, input);
  const [row] = await db.insert(pricingRules).values({ ...v, createdBy: user.id, updatedBy: user.id }).returning();
  return row;
}

/** Sửa quy tắc. Đổi ngày bắt đầu hoặc số ngày báo trước của dịp lễ / mùa thì báo lại hotline theo lịch mới. */
export async function updatePricingRule(db: DB, user: SessionUser, id: string, input: PricingRuleInput) {
  requireEdit(user);
  const old = await visibleRule(db, user, id);
  const v = await clean(db, user, input);
  const reschedule = isEvent(v.kind) && (old.startOn !== v.startOn || old.notifyDaysBefore !== v.notifyDaysBefore || old.kind !== v.kind);
  const [row] = await db
    .update(pricingRules)
    .set({ ...v, updatedBy: user.id, updatedAt: new Date(), ...(reschedule ? { notifiedAt: null, otaDoneAt: null, otaDoneBy: null } : {}) })
    .where(eq(pricingRules.id, id))
    .returning();
  return row;
}

export async function deletePricingRule(db: DB, user: SessionUser, id: string) {
  requireEdit(user);
  await visibleRule(db, user, id);
  await db.delete(pricingRules).where(eq(pricingRules.id, id));
}

export async function setPricingRuleActive(db: DB, user: SessionUser, id: string, active: boolean) {
  requireEdit(user);
  await visibleRule(db, user, id);
  await db.update(pricingRules).set({ active, updatedBy: user.id, updatedAt: new Date() }).where(eq(pricingRules.id, id));
}

/** Trực hotline xác nhận đã tăng giá trên OTA cho một dịp lễ / mùa (bấm lại để bỏ xác nhận). */
export async function markOtaDone(db: DB, user: SessionUser, id: string, done = true) {
  if (!canViewPricing(user)) throw forbidden();
  const r = await visibleRule(db, user, id);
  if (!isEvent(r.kind)) throw badRequest("Chỉ dịp lễ và mùa mới cần xác nhận tăng giá OTA");
  await db.update(pricingRules).set(done ? { otaDoneAt: new Date(), otaDoneBy: user.id } : { otaDoneAt: null, otaDoneBy: null }).where(eq(pricingRules.id, id));
}

/** Toàn bộ quy tắc người dùng được thấy, sắp theo loại rồi ngày bắt đầu. */
export async function listPricingRules(db: DB, user: SessionUser): Promise<PricingRule[]> {
  if (!canViewPricing(user)) return [];
  const allowed = await allowedPropertyIds(db, user);
  const rows = await db.select().from(pricingRules).orderBy(asc(pricingRules.kind), asc(pricingRules.startOn), asc(pricingRules.slotStart), asc(pricingRules.name));
  return rows.filter((r) => !r.propertyIds.length || r.propertyIds.some((p) => allowed.includes(p)));
}

// ---------- Phòng trống trong khung bán ----------

export interface EmptyRoomsProperty {
  propertyId: string;
  propertyName: string;
  total: number;
  empty: { id: string; name: string }[];
}

/**
 * Phòng chưa có đơn (đã xác nhận) trong khung bán `start`–`end` của ngày `date`, theo từng cơ sở đang hoạt động.
 * Chỉ tính phòng đã mở và chưa đóng vào ngày đó. propertyIds rỗng = mọi cơ sở.
 */
export async function emptyRoomsForSlot(db: DB, date: string, start: string, end: string, propertyIds: string[] = []): Promise<EmptyRoomsProperty[]> {
  const props = await db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(and(eq(properties.active, true), propertyIds.length ? inArray(properties.id, propertyIds) : undefined))
    .orderBy(asc(properties.name));
  if (!props.length) return [];
  const pids = props.map((p) => p.id);
  const rs = (await db
    .select({ id: rooms.id, name: rooms.name, propertyId: rooms.propertyId })
    .from(rooms)
    .where(and(inArray(rooms.propertyId, pids), lte(rooms.openedOn, date), or(isNull(rooms.closedOn), gte(rooms.closedOn, D.addDays(date, 1)))))
    .orderBy(asc(rooms.name)));
  if (!rs.length) return [];
  const win = P.slotWindow(date, start, end);
  // Đơn có thể chạm khung: nhận phòng từ trước 60 ngày đến hết hôm sau (khung qua đêm), trả phòng từ hôm nay trở đi.
  const bs = await db
    .select({ roomId: bookings.roomId, checkIn: bookings.checkIn, checkOut: bookings.checkOut, checkInAt: bookings.checkInAt, checkOutAt: bookings.checkOutAt })
    .from(bookings)
    .where(and(
      inArray(bookings.propertyId, pids),
      eq(bookings.status, "CONFIRMED"),
      gte(bookings.checkIn, D.addDays(date, -60)),
      lte(bookings.checkIn, D.addDays(date, 1)),
      gte(bookings.checkOut, date),
    ));
  const busy = new Set(bs.filter((b) => P.bookingCoversSlot(b, date, win)).map((b) => b.roomId));
  return props
    .map((p) => {
      const mine = rs.filter((r) => r.propertyId === p.id);
      return { propertyId: p.id, propertyName: p.name, total: mine.length, empty: mine.filter((r) => !busy.has(r.id)).map((r) => ({ id: r.id, name: r.name })) };
    })
    .filter((p) => p.total > 0);
}

/** Cơ sở đủ ngưỡng phòng trống của quy tắc (ngưỡng 0 = còn từ 1 phòng trống). */
export function propertiesOverThreshold(list: EmptyRoomsProperty[], minEmptyPct: number) {
  return list.filter((p) => p.empty.length > 0 && (p.empty.length / p.total) * 100 >= minEmptyPct);
}

// ---------- Người nhận thông báo ----------

/**
 * Trực hotline nhận nhắc giá: tài khoản CSKH đang hoạt động được giao ít nhất một cơ sở của quy tắc (CSKH chưa giao cơ sở nào
 * thì coi là trực cho mọi cơ sở). Chưa có CSKH thì gửi Quản lý các cơ sở đó; vẫn không có thì gửi Admin.
 */
export async function hotlineRecipients(db: DB, propertyIds: string[]): Promise<string[]> {
  const access = await db.select().from(userPropertyAccess);
  const inScope = (uid: string) => {
    const mine = access.filter((a) => a.userId === uid).map((a) => a.propertyId);
    return !propertyIds.length || mine.some((p) => propertyIds.includes(p));
  };
  const active = await db.select({ id: users.id, role: users.role, position: users.position }).from(users).where(eq(users.active, true));
  const cskh = active.filter((u) => u.role === "MANAGER" && u.position === "CSKH").filter((u) => inScope(u.id) || !access.some((a) => a.userId === u.id));
  if (cskh.length) return cskh.map((u) => u.id);
  const managers = active.filter((u) => u.role === "MANAGER" && kindOf(u.role, u.position) === "MANAGER" && inScope(u.id));
  if (managers.length) return managers.map((u) => u.id);
  return active.filter((u) => u.role === "ADMIN").map((u) => u.id);
}

/** Trang mở khi bấm thông báo giá: CSKH xử lý ở tab Công việc, người khác xem ở Quy tắc giá. */
async function priceUrl(db: DB, ids: string[]): Promise<string> {
  if (!ids.length) return "/gia";
  const rows = await db.select({ role: users.role, position: users.position }).from(users).where(inArray(users.id, ids));
  return rows.length && rows.every(isCskh) ? "/tasks" : "/gia";
}

// ---------- Việc giá của hotline (tab Công việc của CSKH) ----------

export interface SlotDutyRow { propertyId: string; propertyName: string; total: number; empty: string[]; done: { by: string | null; at: Date } | null }
export interface SlotDuty { rule: PricingRule; date: string; startAt: Date; rows: SlotDutyRow[]; pending: number }
export interface PriceDuties {
  /** Dịp lễ / mùa đã tới ngày báo, chưa xác nhận đổi giá */
  events: PricingRule[];
  /** Đã xác nhận, dịp chưa qua */
  eventsDone: (PricingRule & { doneByName: string | null })[];
  slots: SlotDuty[];
  /** Khung sát giờ hôm nay chưa tới giờ báo */
  later: { rule: PricingRule; checkAt: Date }[];
  pending: number;
}

/** Khung giảm giá sát giờ của quy tắc đang trong giờ xử lý ở ngày `date` không: từ giờ báo tới hết khung bán. */
function slotOpen(r: PricingRule, date: string, now: Date) {
  if (r.kind !== "LAST_MINUTE" || !r.active || !r.slotStart || !r.slotEnd || !r.weekdays.includes(P.weekdayOf(date))) return false;
  return now >= P.lastMinuteCheckAt(date, r.slotStart, r.hoursBefore) && now < P.slotWindow(date, r.slotStart, r.slotEnd).to;
}

/** Việc đổi giá OTA người trực cần làm lúc này. Khung qua đêm vẫn giữ tới sáng hôm sau nên xét cả ngày hôm qua. */
export async function priceDuties(db: DB, user: SessionUser, now = new Date()): Promise<PriceDuties> {
  if (!canViewPricing(user)) throw forbidden();
  const today = D.todayVN(now);
  const [rules, allowed] = await Promise.all([listPricingRules(db, user), allowedPropertyIds(db, user)]);
  const due = rules.filter((r) => r.active && isEvent(r.kind) && r.startOn && r.endOn && r.endOn >= today && P.eventNotifyOn(r.startOn, r.notifyDaysBefore) <= today)
    .sort((a, b) => (a.startOn! < b.startOn! ? -1 : 1));
  const open = [D.addDays(today, -1), today].flatMap((date) => rules.filter((r) => slotOpen(r, date, now)).map((rule) => ({ rule, date })));
  const marks = open.length
    ? await db.select().from(pricingSlotDone).where(and(inArray(pricingSlotDone.ruleId, open.map((o) => o.rule.id)), gte(pricingSlotDone.date, D.addDays(today, -1))))
    : [];
  const who = [...new Set([...marks.map((m) => m.doneBy), ...due.map((r) => r.otaDoneBy)].filter((x): x is string => !!x))];
  const names = new Map(who.length ? (await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, who))).map((u) => [u.id, u.name]) : []);
  const slots: SlotDuty[] = [];
  for (const { rule, date } of open) {
    const scope = rule.propertyIds.length ? rule.propertyIds.filter((p) => allowed.includes(p)) : allowed;
    if (!scope.length) continue;
    const list = await emptyRoomsForSlot(db, date, rule.slotStart!, rule.slotEnd!, scope);
    const hit = new Set(propertiesOverThreshold(list, rule.minEmptyPct).map((p) => p.propertyId));
    const rows = list.flatMap((p): SlotDutyRow[] => {
      const m = marks.find((x) => x.ruleId === rule.id && x.date === date && x.propertyId === p.propertyId);
      if (!m && !hit.has(p.propertyId)) return [];
      return [{ propertyId: p.propertyId, propertyName: p.propertyName, total: p.total, empty: p.empty.map((e) => e.name), done: m ? { by: names.get(m.doneBy) ?? null, at: m.doneAt } : null }];
    });
    if (rows.length) slots.push({ rule, date, startAt: P.vnTime(date, rule.slotStart!), rows, pending: rows.filter((r) => !r.done).length });
  }
  const events = due.filter((r) => !r.otaDoneAt);
  return {
    events,
    eventsDone: due.filter((r) => r.otaDoneAt).map((r) => ({ ...r, doneByName: r.otaDoneBy ? names.get(r.otaDoneBy) ?? null : null })),
    slots,
    later: rules.filter((r) => r.kind === "LAST_MINUTE" && r.active && r.slotStart && r.weekdays.includes(P.weekdayOf(today)))
      .map((rule) => ({ rule, checkAt: P.lastMinuteCheckAt(today, rule.slotStart!, rule.hoursBefore) })).filter((x) => x.checkAt > now),
    pending: events.length + slots.reduce((n, s) => n + s.pending, 0),
  };
}

/** Hotline xác nhận đã giảm giá OTA cho các cơ sở trong khung sát giờ của ngày `date` (done = false để bỏ xác nhận). */
export async function markSlotDone(db: DB, user: SessionUser, ruleId: string, date: string, propertyIds: string[], done = true, now = new Date()) {
  if (!canViewPricing(user)) throw forbidden();
  const r = await visibleRule(db, user, ruleId);
  if (!isDate(date) || !slotOpen(r, date, now)) throw badRequest("Khung giá này đã qua hoặc chưa tới giờ xử lý. Tải lại trang để xem việc hiện tại");
  const allowed = await allowedPropertyIds(db, user);
  const ids = [...new Set(propertyIds)];
  if (!ids.length) throw badRequest("Chọn cơ sở đã giảm giá");
  if (ids.some((p) => !allowed.includes(p) || (r.propertyIds.length > 0 && !r.propertyIds.includes(p)))) throw notFound("Không tìm thấy cơ sở");
  if (done) await db.insert(pricingSlotDone).values(ids.map((propertyId) => ({ ruleId, propertyId, date, doneBy: user.id, doneAt: now }))).onConflictDoNothing();
  else await db.delete(pricingSlotDone).where(and(eq(pricingSlotDone.ruleId, ruleId), eq(pricingSlotDone.date, date), inArray(pricingSlotDone.propertyId, ids)));
}

// ---------- Chạy theo lịch ----------

export interface PricingRunResult {
  eventNotices: number;
  eventReminders: number;
  lastMinuteNotices: number;
}

const scopeText = async (db: DB, ids: string[]) => {
  if (!ids.length) return "mọi cơ sở";
  const rows = await db.select({ name: properties.name }).from(properties).where(inArray(properties.id, ids)).orderBy(asc(properties.name));
  return rows.map((r) => r.name).join(", ");
};

/**
 * Gửi nhắc giá đến hạn. Gọi nhiều lần không gửi trùng (khóa thông báo + cột notified_at).
 * - Dịp lễ / mùa: từ ngày báo (ngày bắt đầu − số ngày báo trước) đến hết dịp, sau 8:00 sáng, báo một lần.
 *   Còn 1 ngày tới dịp mà hotline chưa bấm "Đã tăng giá trên OTA" thì nhắc lại một lần.
 * - Giảm giá sát giờ: trong khoảng từ (giờ bắt đầu khung − số giờ báo trước) đến giờ bắt đầu khung, báo một lần mỗi ngày.
 */
export async function runPricingAlerts(db: DB, now = new Date(), sender: PushSender | null = defaultSender()): Promise<PricingRunResult> {
  const today = D.todayVN(now);
  const hourVN = (now.getUTCHours() + 7) % 24;
  const out: PricingRunResult = { eventNotices: 0, eventReminders: 0, lastMinuteNotices: 0 };
  const rules = await db.select().from(pricingRules).where(eq(pricingRules.active, true));

  if (hourVN >= 8) {
    for (const r of rules.filter((x) => isEvent(x.kind) && x.startOn && x.endOn && x.endOn >= today)) {
      const startOn = r.startOn!;
      const notifyOn = P.eventNotifyOn(startOn, r.notifyDaysBefore);
      if (today < notifyOn) continue;
      const days = D.diffDays(startOn, today);
      const when = days > 0 ? `Còn ${days} ngày tới dịp (${P.rangeText(startOn, r.endOn!)}).` : `Đang trong dịp (${P.rangeText(startOn, r.endOn!)}).`;
      const body = `${when} ${P.eventChangeText(r)}. Áp dụng: ${await scopeText(db, r.propertyIds)}. Đổi giá xong thì bấm xác nhận trong app.`;
      const to = await hotlineRecipients(db, r.propertyIds);
      if (!r.notifiedAt) {
        const n = await notifyUsers(db, to, { key: `pricing:event:${r.id}:${startOn}`, title: `Tăng giá OTA: ${r.name}`, body, url: await priceUrl(db, to) }, sender);
        await db.update(pricingRules).set({ notifiedAt: now }).where(eq(pricingRules.id, r.id));
        out.eventNotices += n.notified;
      } else if (!r.otaDoneAt && days <= 1 && days >= 0) {
        const n = await notifyUsers(db, to, { key: `pricing:event-remind:${r.id}:${startOn}`, title: `Chưa tăng giá OTA: ${r.name}`, body, url: await priceUrl(db, to), urgent: true }, sender);
        out.eventReminders += n.notified;
      }
    }
  }

  for (const r of rules.filter((x) => x.kind === "LAST_MINUTE" && x.slotStart && x.slotEnd && x.discountPct)) {
    if (!r.weekdays.includes(P.weekdayOf(today))) continue;
    const startAt = P.vnTime(today, r.slotStart!);
    if (now < P.lastMinuteCheckAt(today, r.slotStart!, r.hoursBefore) || now >= startAt) continue;
    const list = propertiesOverThreshold(await emptyRoomsForSlot(db, today, r.slotStart!, r.slotEnd!, r.propertyIds), r.minEmptyPct);
    if (!list.length) continue;
    const lines = list.map((p) => `${p.propertyName} ${p.empty.length}/${p.total} (${p.empty.slice(0, 6).map((e) => e.name).join(", ")}${p.empty.length > 6 ? "…" : ""})`);
    const floor = r.floorPrice ? `, không dưới ${r.floorPrice}k` : "";
    const label = r.slotLabel || r.name;
    const body = `Giảm ${String(r.discountPct).replace(".", ",")}%${floor} cho phòng còn trống: ${lines.join("; ")}.`;
    const to = await hotlineRecipients(db, list.map((p) => p.propertyId));
    const n = await notifyUsers(
      db, to,
      { key: `pricing:lm:${r.id}:${today}`, title: `${label} ${r.slotStart} hôm nay còn trống`, body, url: await priceUrl(db, to), urgent: true }, sender,
    );
    out.lastMinuteNotices += n.notified;
  }
  return out;
}
