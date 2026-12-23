// Khách quay lại: tỉ lệ và số lần quay lại trong 30 ngày. Hàm thuần, không đọc DB.
// Khách nhận diện bằng mã khách Dayladau; đơn không có mã khách không được tính.
import { todayVN, type Month } from "./dates";

export const RETURN_DAYS = 30;
/** Đơn nhận phòng trong vòng 2 giờ sau khi trả phòng (hoặc chồng giờ) là gia hạn, gộp vào cùng lượt ở. */
export const EXTEND_HOURS = 2;
/** Từ 3 lượt ở là khách quen. */
export const REGULAR_VISITS = 3;

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const WINDOW = RETURN_DAYS * DAY;

export interface StayRow {
  id: string;
  guestId: string;
  guestName: string | null;
  propertyId: string;
  rentalType: string | null;
  inAt: Date;
  outAt: Date;
}

/** Một lượt ở: một đơn, hoặc nhiều đơn liền nhau của cùng khách. Cơ sở và loại thuê lấy theo đơn đầu. */
export interface Visit {
  guestId: string;
  guestName: string | null;
  propertyId: string;
  rentalType: string | null;
  inAt: number;
  outAt: number;
}

export function toVisits(rows: StayRow[]): Visit[] {
  const sorted = [...rows].sort(
    (a, b) => (a.guestId < b.guestId ? -1 : a.guestId > b.guestId ? 1 : 0) || +a.inAt - +b.inAt || +a.outAt - +b.outAt || (a.id < b.id ? -1 : 1),
  );
  const out: Visit[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && last.guestId === r.guestId && +r.inAt <= last.outAt + EXTEND_HOURS * HOUR) {
      last.outAt = Math.max(last.outAt, +r.outAt);
      last.guestName = r.guestName ?? last.guestName;
    } else {
      out.push({ guestId: r.guestId, guestName: r.guestName, propertyId: r.propertyId, rentalType: r.rentalType, inAt: +r.inAt, outAt: +r.outAt });
    }
  }
  return out;
}

export interface Tally {
  /** Khách đã đủ 30 ngày theo dõi (mẫu số) */
  guests: number;
  /** Khách có quay lại */
  returned: number;
  /** Tổng số lần quay lại */
  returns: number;
  /** Số khách quay lại đúng 1 lần, 2 lần, từ 3 lần */
  times: [number, number, number];
}

export interface ReturnStats {
  /** Khách ở trong tháng, kể cả người chưa đủ 30 ngày */
  total: number;
  /** Quay lại đúng cơ sở đã ở */
  same: Tally;
  /** Quay lại bất kỳ cơ sở nào trong chuỗi */
  any: Tally;
  /** Theo loại thuê của lượt đầu trong tháng*/
  byRental: Record<RentalGroup, { same: Tally; any: Tally }>;
}

export type RentalGroup = "Theo giờ" | "Qua đêm" | "Theo ngày";
export function rentalGroup(t: string | null): RentalGroup {
  if (t === "hourly_rental" || t === "special_offer_time_rental") return "Theo giờ";
  return t === "daily_rental" ? "Theo ngày" : "Qua đêm";
}

const tally = (): Tally => ({ guests: 0, returned: 0, returns: 0, times: [0, 0, 0] });
function add(t: Tally, n: number) {
  t.guests++;
  if (!n) return;
  t.returned++;
  t.returns += n;
  t.times[Math.min(n, 3) - 1]++;
}

export function groupByGuest(visits: Visit[]): Map<string, Visit[]> {
  const m = new Map<string, Visit[]>();
  for (const v of visits) {
    const list = m.get(v.guestId);
    if (list) list.push(v);
    else m.set(v.guestId, [v]);
  }
  return m;
}

const visitMonth = (v: Visit): Month => todayVN(new Date(v.inAt)).slice(0, 7);

/** Số lượt ở (đã nhận phòng) của một khách trong tháng, toàn chuỗi. */
export const visitsInMonth = (visits: Visit[], month: Month, now: Date) => visits.filter((v) => v.inAt <= +now && visitMonth(v) === month).length;

/**
 * Lấy lượt ở ĐẦU TIÊN trong tháng của mỗi khách (tại các cơ sở trong `scope`), rồi đếm các lượt nhận phòng
 * trong 30 ngày sau khi trả phòng. Khách chưa đủ 30 ngày thì chưa vào mẫu số, để tháng đang chạy không bị kéo thấp.
 * `guests` phải chứa lượt ở của toàn chuỗi để đếm đúng "bất kỳ cơ sở nào".
 */
export function returnStats(guests: Map<string, Visit[]>, month: Month, scope: ReadonlySet<string>, now: Date): ReturnStats {
  const s: ReturnStats = {
    total: 0, same: tally(), any: tally(),
    byRental: { "Theo giờ": { same: tally(), any: tally() }, "Qua đêm": { same: tally(), any: tally() }, "Theo ngày": { same: tally(), any: tally() } },
  };
  for (const visits of guests.values()) {
    const first = visits.find((v) => v.inAt <= +now && scope.has(v.propertyId) && visitMonth(v) === month);
    if (!first) continue;
    s.total++;
    if (first.outAt + WINDOW > +now) continue;
    const after = visits.filter((v) => v.inAt > first.outAt && v.inAt <= first.outAt + WINDOW);
    const same = after.filter((v) => v.propertyId === first.propertyId).length;
    const g = s.byRental[rentalGroup(first.rentalType)];
    add(s.same, same);
    add(s.any, after.length);
    add(g.same, same);
    add(g.any, after.length);
  }
  return s;
}

/** % khách quay lại, 1 chữ số thập phân; null khi chưa có khách nào đủ 30 ngày. */
export const returnRate = (t: Tally): number | null => (t.guests ? Math.round((t.returned / t.guests) * 1000) / 10 : null);
/** Số lần quay lại trung bình của những khách có quay lại. */
export const avgReturns = (t: Tally): number | null => (t.returned ? Math.round((t.returns / t.returned) * 10) / 10 : null);

/**
 * Số điện thoại Dayladau trả về: "84912345678" → { local: "0912 345 678", tel: "+84912345678" }.
 * Dayladau che một số khách ("84912xxxxxx"): trả tel = null và giữ nguyên phần bị che để hiển thị.
 */
export function guestPhone(raw: string | null | undefined): { local: string; tel: string | null } | null {
  const s = (raw ?? "").replace(/[\s.+-]/g, "");
  if (!s) return null;
  const local = s.startsWith("84") && s.length >= 11 ? `0${s.slice(2)}` : s;
  const full = /^\d{9,12}$/.test(local);
  const shown = local.length === 10 ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : local;
  return { local: shown, tel: full ? (local.startsWith("0") ? `+84${local.slice(1)}` : `+${local}`) : null };
}

export interface Regular {
  guestId: string;
  name: string;
  visits: number;
  /** Cơ sở khách ở nhiều nhất và cơ sở gần nhất */
  favorite: string;
  lastProperty: string;
  lastOut: number;
  daysSince: number;
}

/** Khách quen trong `scope`: từ 3 lượt ở. lapsed = đã quá 30 ngày chưa quay lại chuỗi và chưa đặt lượt mới. */
export function regulars(guests: Map<string, Visit[]>, scope: ReadonlySet<string>, now: Date): { active: Regular[]; lapsed: Regular[] } {
  const active: Regular[] = [];
  const lapsed: Regular[] = [];
  for (const [guestId, all] of guests) {
    const past = all.filter((v) => v.inAt <= +now);
    if (past.length < REGULAR_VISITS) continue;
    const mine = past.filter((v) => scope.has(v.propertyId));
    if (!mine.length) continue;
    const count = new Map<string, number>();
    for (const v of mine) count.set(v.propertyId, (count.get(v.propertyId) ?? 0) + 1);
    const lastOut = Math.max(...past.map((v) => v.outAt));
    const r: Regular = {
      guestId,
      name: [...past].reverse().find((v) => v.guestName)?.guestName ?? "Khách chưa có tên",
      visits: past.length,
      favorite: [...count].sort((a, b) => b[1] - a[1])[0][0],
      lastProperty: mine[mine.length - 1].propertyId,
      lastOut,
      daysSince: Math.max(0, Math.floor((+now - lastOut) / DAY)),
    };
    const upcoming = all.length > past.length;
    if (+now - lastOut > WINDOW && !upcoming) lapsed.push(r);
    else active.push(r);
  }
  const order = (a: Regular, b: Regular) => b.visits - a.visits || b.lastOut - a.lastOut;
  return { active: active.sort(order), lapsed: lapsed.sort(order) };
}
