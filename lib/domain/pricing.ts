// Quy tắc giá: phần tính thuần, không đụng DB. Giờ là giờ Việt Nam (UTC+7), ngày dạng "YYYY-MM-DD".
import { addDays, type ISODate } from "./dates";

export type PricingKind = "HOLIDAY" | "SEASON" | "LAST_MINUTE";
export const PRICING_KINDS: PricingKind[] = ["HOLIDAY", "SEASON", "LAST_MINUTE"];
export const PRICING_KIND_LABEL: Record<PricingKind, string> = {
  HOLIDAY: "Lễ, ngày đặc biệt",
  SEASON: "Mùa",
  LAST_MINUTE: "Giảm giá sát giờ",
};
/** 0 = CN … 6 = T7, theo Date.getUTCDay(). */
export const WEEKDAY_LABEL = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

export const isHHMM = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** Mốc giờ VN của một ngày, ví dụ vnTime("2026-12-14", "21:00"). */
export function vnTime(date: ISODate, hhmm: string): Date {
  return new Date(`${date}T${hhmm}:00+07:00`);
}

/** Thứ trong tuần của một ngày (0 = CN). */
export function weekdayOf(date: ISODate): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Khung bán của một ngày. Giờ kết thúc không sau giờ bắt đầu (qua đêm 21:00–09:00) thì kết thúc vào hôm sau. */
export function slotWindow(date: ISODate, start: string, end: string): { from: Date; to: Date } {
  const from = vnTime(date, start);
  const to = vnTime(end > start ? date : addDays(date, 1), end);
  return { from, to };
}

/** Giờ lọc phòng trống và báo giảm giá: trước giờ bắt đầu khung bán `hoursBefore` giờ. */
export function lastMinuteCheckAt(date: ISODate, start: string, hoursBefore: number): Date {
  return new Date(vnTime(date, start).getTime() - hoursBefore * 3600_000);
}

/** Ngày báo trực hotline tăng giá OTA cho một dịp lễ / mùa. */
export function eventNotifyOn(startOn: ISODate, notifyDaysBefore: number): ISODate {
  return addDays(startOn, -notifyDaysBefore);
}

export interface SlotBooking {
  roomId: string;
  checkIn: ISODate;
  checkOut: ISODate;
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
}

/**
 * Đơn có chiếm khung bán không. Đơn có giờ nhận / trả thật: chồng lên khung là chiếm.
 * Đơn chỉ biết ngày (nhập tay, dữ liệu cũ): chiếm cả ngày từ check-in tới trước ngày check-out.
 */
export function bookingCoversSlot(b: SlotBooking, date: ISODate, win: { from: Date; to: Date }): boolean {
  if (b.checkInAt && b.checkOutAt) return b.checkInAt < win.to && b.checkOutAt > win.from;
  return b.checkIn <= date && (b.checkOut > date || b.checkOut === b.checkIn);
}

/** Thể hiện % chỉnh giá: +15%, −7%. */
export function pctText(v: number | null | undefined): string | null {
  if (v == null || !Number.isFinite(v) || v === 0) return null;
  const n = Number.isInteger(v) ? String(Math.abs(v)) : Math.abs(v).toFixed(1).replace(".", ",");
  return `${v > 0 ? "+" : "−"}${n}%`;
}

/** Tóm tắt thay đổi giá của dịp lễ / mùa trong một dòng, dùng cho thông báo và bảng. */
export function eventChangeText(r: { nightPct?: number | null; hourlyPct?: number | null; priceNote?: string | null }): string {
  const parts: string[] = [];
  if (r.priceNote) parts.push(r.priceNote);
  const night = pctText(r.nightPct);
  if (night && !(r.priceNote ?? "").includes(night)) parts.push(`Giá đêm ${night}`);
  const hourly = pctText(r.hourlyPct);
  if (hourly) parts.push(`Theo giờ ${hourly}`);
  return parts.join(". ") || "Chưa ghi mức giá";
}

/** "04/02–08/02/2027" hoặc "03/01/2027" khi một ngày. */
export function rangeText(start: ISODate, end: ISODate): string {
  const f = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return start === end ? `${f(start)}/${start.slice(0, 4)}` : `${f(start)}–${f(end)}/${end.slice(0, 4)}`;
}
