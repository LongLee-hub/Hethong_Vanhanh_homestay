// Chỉ số đơn đặt phòng cho trang Phân tích đơn. Hàm thuần, không đọc DB.
// Đơn được tính vào tháng có ngày nhận phòng (check-in), khác doanh thu ghi nhận theo từng đêm ở trang Tổng quan.
import { diffDays, type ISODate } from "./dates";
import { isHourlyRental, LEAD_TIME_BUCKETS, leadTimeBucket } from "./index";

export interface OrderRow {
  id: string;
  propertyId: string;
  roomId: string;
  channel: string;
  checkIn: ISODate;
  checkOut: ISODate;
  bookedAt: ISODate | null;
  grossAmount: number;
  commissionAmount: number;
  netAmount: number;
  status: "CONFIRMED" | "CANCELLED";
  rentalType: string | null;
}

export interface ChannelStat {
  channel: string;
  orders: number;
  value: number;
  gross: number;
  commission: number;
}

export interface OrderStats {
  /** Đơn xác nhận */
  orders: number;
  cancelled: number;
  /** % đơn hủy trên tổng đơn (xác nhận + hủy) */
  cancelRate: number;
  nightlyOrders: number;
  hourlyOrders: number;
  /** Số đêm của các đơn thuê đêm */
  nights: number;
  /** Tổng tiền host nhận của đơn xác nhận (sau hoa hồng) */
  value: number;
  gross: number;
  commission: number;
  /** Giá trị trung bình / đơn (tiền host nhận) */
  avgOrder: number;
  /** Số đêm trung bình / đơn thuê đêm */
  avgNights: number;
  /** Giá trung bình / đêm của đơn thuê đêm (tiền host nhận) */
  adr: number;
  /** Giá trung bình / lượt thuê giờ */
  avgHourly: number;
  /** Số ngày đặt trước trung bình; null = không đơn nào có ngày đặt */
  leadAvg: number | null;
  /** % hoa hồng kênh bán trên tiền khách trả */
  commissionRate: number;
  /** Phí hủy thu được từ đơn hủy */
  cancelFees: number;
  byChannel: ChannelStat[];
  /** Số đơn theo thứ nhận phòng: [T2, T3, T4, T5, T6, T7, CN] */
  byWeekday: number[];
  /** Số đơn theo khoảng ngày đặt trước (LEAD_TIME_BUCKETS) */
  leadBuckets: Record<string, number>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Thứ trong tuần của ngày ISO, 0 = thứ Hai … 6 = Chủ nhật. */
export function weekdayIndex(d: ISODate): number {
  const [y, m, day] = d.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, day)).getUTCDay() + 6) % 7;
}

/** Gộp tên kênh hay gặp về một tên (Airbnb, Booking.com, Agoda, Trực tiếp). */
export function channelName(ch: string): string {
  const s = ch.trim().toLowerCase();
  if (s.includes("airbnb")) return "Airbnb";
  if (s.includes("booking")) return "Booking.com";
  if (s.includes("agoda")) return "Agoda";
  if (!s || s === "direct" || s === "manual" || s.includes("trực tiếp")) return "Trực tiếp";
  return ch.trim().replace(/^\w/, (c) => c.toUpperCase());
}

export function orderStats(rows: OrderRow[]): OrderStats {
  const ok = rows.filter((r) => r.status !== "CANCELLED");
  const cancelled = rows.length - ok.length;
  const hourly = ok.filter((r) => isHourlyRental(r.rentalType));
  const nightly = ok.filter((r) => !isHourlyRental(r.rentalType));
  const sum = (rs: OrderRow[], k: "netAmount" | "grossAmount" | "commissionAmount") => rs.reduce((s, r) => s + (r[k] || 0), 0);
  const nights = nightly.reduce((s, r) => s + Math.max(1, diffDays(r.checkOut, r.checkIn)), 0);
  const value = sum(ok, "netAmount");
  const gross = sum(ok, "grossAmount");
  const commission = sum(ok, "commissionAmount");
  const nightlyValue = sum(nightly, "netAmount");

  const withLead = ok.filter((r) => r.bookedAt && r.bookedAt <= r.checkIn);
  const leadBuckets: Record<string, number> = Object.fromEntries(LEAD_TIME_BUCKETS.map((b) => [b, 0]));
  for (const r of withLead) leadBuckets[leadTimeBucket(r.checkIn, r.bookedAt!)]++;

  const ch = new Map<string, ChannelStat>();
  for (const r of ok) {
    const name = channelName(r.channel);
    const c = ch.get(name) ?? { channel: name, orders: 0, value: 0, gross: 0, commission: 0 };
    c.orders++;
    c.value += r.netAmount || 0;
    c.gross += r.grossAmount || 0;
    c.commission += r.commissionAmount || 0;
    ch.set(name, c);
  }

  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const r of ok) byWeekday[weekdayIndex(r.checkIn)]++;

  return {
    orders: ok.length,
    cancelled,
    cancelRate: rows.length ? round1((cancelled / rows.length) * 100) : 0,
    nightlyOrders: nightly.length,
    hourlyOrders: hourly.length,
    nights,
    value,
    gross,
    commission,
    avgOrder: ok.length ? Math.round(value / ok.length) : 0,
    avgNights: nightly.length ? round1(nights / nightly.length) : 0,
    adr: nights ? Math.round(nightlyValue / nights) : 0,
    avgHourly: hourly.length ? Math.round(sum(hourly, "netAmount") / hourly.length) : 0,
    leadAvg: withLead.length ? round1(withLead.reduce((s, r) => s + diffDays(r.checkIn, r.bookedAt!), 0) / withLead.length) : null,
    commissionRate: gross ? round1((commission / gross) * 100) : 0,
    cancelFees: sum(rows.filter((r) => r.status === "CANCELLED"), "netAmount"),
    byChannel: [...ch.values()].sort((a, b) => b.orders - a.orders || b.value - a.value),
    byWeekday,
    leadBuckets,
  };
}

/** % thay đổi so với kỳ trước; null khi kỳ trước bằng 0. */
export function pctChange(cur: number, prev: number): number | null {
  return prev ? round1(((cur - prev) / prev) * 100) : null;
}

export interface DailyRate {
  /** Số ngày đã qua của tháng dùng để chia (tháng cũ: cả tháng; tháng này: tính cả hôm nay; tháng sau: 0) */
  days: number;
  /** Đơn xác nhận có ngày nhận phòng trong các ngày đã qua */
  orders: number;
  /** Số đơn trung bình mỗi ngày; null khi tháng chưa bắt đầu */
  rate: number | null;
  /** Số đơn xác nhận theo từng ngày nhận phòng, phần tử 0 là ngày 1. Ngày sau hôm nay là đơn đã đặt trước. */
  daily: number[];
}

/**
 * Số đơn trung bình mỗi ngày của một tháng.
 * Tháng đang chạy chỉ chia trên các ngày đã qua (gồm hôm nay) và chỉ đếm đơn nhận phòng đến hôm nay,
 * để đơn khách đặt trước cho cuối tháng không làm tỷ lệ cao giả.
 */
export function dailyRate(rows: OrderRow[], month: string, today: ISODate): DailyRate {
  const first = `${month}-01`;
  const total = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const last = `${month}-${String(total).padStart(2, "0")}`;
  const days = today > last ? total : today < first ? 0 : Number(today.slice(8, 10));
  const daily = Array.from({ length: total }, () => 0);
  let orders = 0;
  for (const r of rows) {
    if (r.status === "CANCELLED" || r.checkIn < first || r.checkIn > last) continue;
    daily[Number(r.checkIn.slice(8, 10)) - 1]++;
    if (r.checkIn <= today) orders++;
  }
  return { days, orders, rate: days ? round1(orders / days) : null, daily };
}
