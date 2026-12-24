// Lịch lưới phòng × ngày cho buồng phòng (màn /don-dep/lich): mỗi hàng một phòng, mỗi cột một ngày.
// Tính thuần từ lịch ra vào (roomGrid / roomSchedule), không đọc DB, để kiểm thử được.
import * as D from "../domain";
import type { CleanTurn, RoomSchedule, ScheduleStay } from "./cleaning";

const VN = 7 * 3600_000;
const dayOf = (d: Date) => new Date(d.getTime() + VN).toISOString().slice(0, 10);
const hm = (d: Date) => new Date(d.getTime() + VN).toISOString().slice(11, 16);
const at0 = (date: string) => new Date(`${date}T00:00:00+07:00`);

export type TurnState = CleanTurn["state"];

/** Trạng thái lượt dọn: chữ hiện trên ô và tông màu (khớp .pill / .cg-cell[data-tone]). */
export const TURN_LOOK: Record<TurnState, { label: string; tone: "ok" | "fc" | "bad" | "warn" | "todo" | "soon" | "past" }> = {
  urgent: { label: "Dọn ngay", tone: "bad" },
  missed: { label: "Quá giờ", tone: "bad" },
  none: { label: "Chưa có việc", tone: "warn" },
  unreported: { label: "Không báo xong", tone: "past" },
  todo: { label: "Chưa dọn", tone: "todo" },
  doing: { label: "Đang dọn", tone: "fc" },
  upcoming: { label: "Sắp tới", tone: "soon" },
  done: { label: "Đã xong", tone: "ok" },
};
// Ô có nhiều lượt dọn: hiện trạng thái cần để ý nhất
const RANK: TurnState[] = ["urgent", "missed", "none", "unreported", "todo", "doing", "upcoming", "done"];
export const worstState = (ss: TurnState[]): TurnState | null => RANK.find((r) => ss.includes(r)) ?? null;

/** Một lượt dọn trên ô ngày: giờ khách trả, giờ khách sau vào, trạng thái. */
export interface TurnLine {
  /** "Ra 09:00" */
  out: string;
  /** "Vào 14:00", "Vào 17/12" (khách sau vào ngày khác) hoặc "Vào: trống". */
  next: string;
  state: TurnState;
  /** Chữ trạng thái (hiện khi rê / giữ, màu ô đã nói trạng thái). */
  status: string;
  taskId: string | null;
}

export interface GridCell {
  day: string;
  /** Lượt khách trả phòng trong ngày (mỗi lượt là một lượt dọn). */
  turns: CleanTurn[];
  /** Khách qua đêm vào trong ngày. */
  arrivals: ScheduleStay[];
  /** Khách thuê theo giờ bắt đầu trong ngày. */
  hourly: ScheduleStay[];
  /** Có khách qua đêm ở suốt ngày (vào trước ngày, trả sau ngày): không có việc dọn. */
  staying: boolean;
  state: TurnState | null;
  /** Dòng chính trên ô, vd "Chưa dọn" hoặc "Vào 14:00". */
  label: string;
  /** Dòng phụ, vd "Ra 12:00 → Vào 14:00" (hiện khi rê / giữ ô). */
  sub: string;
  /** Giờ khách trả khi ô có đúng một lượt dọn, hiện cạnh trạng thái trên dòng gọn (lượt chưa tới ngày đã ghi giờ trong label). */
  time: string;
  /** Từng lượt dọn trong ngày, theo giờ ra: ô hiện mỗi lượt một thẻ "Ra / Vào". */
  lines: TurnLine[];
  /** Bấm ô mở việc dọn khi ô có đúng một lượt dọn đã có việc. */
  taskId: string | null;
}

export interface GridBar {
  bookingId: string;
  guest: string;
  channel: string;
  hourly: boolean;
  /** Vị trí theo tỉ lệ chiều rộng cả dải ngày (0..1). */
  left: number;
  width: number;
  /** Thanh ngắn hơn khoảng một ngày: không đủ chỗ ghi tên (tên vẫn có khi rê / giữ). */
  short: boolean;
  /** Bắt đầu / kết thúc nằm ngoài dải ngày đang xem (thanh bị cắt ở mép). */
  cutStart: boolean;
  cutEnd: boolean;
  title: string;
}

export interface GridRow { roomId: string; roomName: string; bars: GridBar[]; cells: GridCell[] }

export function gridRow(r: RoomSchedule, days: string[]): GridRow {
  const start = at0(days[0]);
  const end = at0(D.addDays(days[days.length - 1], 1));
  const span = end.getTime() - start.getTime();
  const x = (d: Date) => Math.min(Math.max((d.getTime() - start.getTime()) / span, 0), 1);
  const bars: GridBar[] = r.stays
    .filter((s) => s.end > start && s.start < end)
    .map((s) => ({
      bookingId: s.bookingId, guest: s.guestName?.trim() || "Khách", channel: s.channel, hourly: s.hourly,
      left: x(s.start), width: x(s.end) - x(s.start), short: (x(s.end) - x(s.start)) * days.length < 0.9, cutStart: s.start < start, cutEnd: s.end > end,
      title: `${s.hourly ? "Theo giờ · " : ""}${s.guestName?.trim() || "Khách"} · vào ${D.formatDateVN(dayOf(s.start)).slice(0, 5)} ${hm(s.start)} → ra ${D.formatDateVN(dayOf(s.end)).slice(0, 5)} ${hm(s.end)}`,
    }))
    .filter((b) => b.width > 0);
  const cells = days.map((day): GridCell => {
    const d0 = at0(day), d1 = at0(D.addDays(day, 1));
    const turns = r.turns.filter((t) => dayOf(t.outAt) === day).sort((a, b) => a.outAt.getTime() - b.outAt.getTime());
    const arrivals = r.stays.filter((s) => !s.hourly && dayOf(s.start) === day);
    const hourly = r.stays.filter((s) => s.hourly && dayOf(s.start) === day);
    const staying = r.stays.some((s) => !s.hourly && s.start < d0 && s.end >= d1);
    const state = worstState(turns.map((t) => t.state));
    let label = "", sub = "";
    if (turns.length === 1) {
      const t = turns[0];
      // Lượt chưa tới ngày dọn: ghi thẳng giờ khách trả, đội dọn biết giờ ra là đủ
      label = t.state === "upcoming" ? `Ra: ${hm(t.outAt)}` : TURN_LOOK[t.state].label;
      sub = `Ra ${hm(t.outAt)}${t.nextAt ? ` → Vào ${dayOf(t.nextAt) === day ? hm(t.nextAt) : `${D.formatDateVN(dayOf(t.nextAt)).slice(0, 5)}`}` : ""}`;
    } else if (turns.length > 1) {
      label = `${turns.length} lượt dọn`;
      const outs = turns.map((t) => hm(t.outAt)).join(", ");
      sub = state === "upcoming" ? `Ra: ${outs}` : `${TURN_LOOK[state!].label} · ra ${outs}`;
    } else if (arrivals.length) {
      label = `Vào ${hm(arrivals[0].start)}`;
      sub = arrivals[0].guestName?.trim() || "Khách";
    } else if (hourly.length) {
      label = `${hourly.length} lượt giờ`;
      sub = hourly.map((s) => hm(s.start)).join(", ");
    } else if (staying) {
      label = "Khách ở";
    }
    if (arrivals.length && !turns.length && hourly.length) sub = `+ ${hourly.length} lượt giờ`;
    const time = turns.length === 1 && turns[0].state !== "upcoming" ? hm(turns[0].outAt) : "";
    const lines = turns.map((t): TurnLine => ({
      out: `Ra ${hm(t.outAt)}`,
      next: !t.nextAt ? "Vào: trống" : dayOf(t.nextAt) === day ? `Vào ${hm(t.nextAt)}` : `Vào ${D.formatDateVN(dayOf(t.nextAt)).slice(0, 5)}`,
      state: t.state, status: TURN_LOOK[t.state].label, taskId: t.taskId,
    }));
    return { day, turns, arrivals, hourly, staying, state, label, sub, time, lines, taskId: turns.length === 1 ? turns[0].taskId : null };
  });
  return { roomId: r.roomId, roomName: r.roomName, bars, cells };
}

/** Số lượt dọn theo ngày (dòng đầu cột ngày). */
export function turnsPerDay(rows: GridRow[], days: string[]) {
  return days.map((d, i) => rows.reduce((n, r) => n + r.cells[i].turns.length, 0));
}

/** Vị trí "bây giờ" theo tỉ lệ dải ngày, null nếu ngoài dải. */
export function nowFraction(days: string[], now: Date) {
  const start = at0(days[0]).getTime();
  const end = at0(D.addDays(days[days.length - 1], 1)).getTime();
  const t = now.getTime();
  return t < start || t >= end ? null : (t - start) / (end - start);
}

/** Nhóm kênh để tô màu thanh khách (khớp biến --ch-*). */
export function channelTone(ch: string): "airbnb" | "booking" | "agoda" | "direct" {
  const s = ch.trim().toLowerCase();
  if (s.includes("airbnb")) return "airbnb";
  if (s.includes("booking")) return "booking";
  if (s.includes("agoda")) return "agoda";
  return "direct";
}
