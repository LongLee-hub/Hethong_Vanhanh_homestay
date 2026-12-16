// Lịch lưới phòng × ngày: thanh khách theo giờ thật, ô ngày cho biết lượt dọn và trạng thái.
import { describe, expect, it } from "vitest";
import { channelTone, gridRow, nowFraction, turnsPerDay, worstState } from "../lib/services/cleaning-grid";
import type { CleanTurn, RoomSchedule, ScheduleStay } from "../lib/services/cleaning";

const t = (day: string, hm: string) => new Date(`${day}T${hm}:00+07:00`);
const stay = (id: string, a: Date, b: Date, o: Partial<ScheduleStay> = {}): ScheduleStay => ({ bookingId: id, guestName: id, channel: "Dayladau", start: a, end: b, hourly: false, ...o });
const turn = (s: ScheduleStay, next: ScheduleStay | null, o: Partial<CleanTurn> = {}): CleanTurn => ({
  roomId: "R", roomName: "ĐQ 301", bookingId: s.bookingId, outAt: s.end, outGuest: s.guestName, outHourly: s.hourly,
  nextAt: next?.start ?? null, nextGuest: next?.guestName ?? null, nextHourly: next?.hourly ?? false, deadline: null, minutes: null, taskId: null, state: "todo", ...o,
});

const days = ["2026-12-12", "2026-12-13", "2026-12-14"];

describe("Lịch lưới phòng × ngày", () => {
  const a = stay("Giang", t("2026-12-11", "14:00"), t("2026-12-13", "12:00"));
  const h = stay("Minh", t("2026-12-13", "13:00"), t("2026-12-13", "16:00"), { hourly: true, channel: "Airbnb" });
  const b = stay("Trà", t("2026-12-13", "17:00"), t("2026-12-15", "11:00"), { channel: "Booking.com" });
  const room: RoomSchedule = {
    roomId: "R", roomName: "ĐQ 301", stays: [a, h, b],
    turns: [turn(a, h, { taskId: "task-a", state: "done" }), turn(h, b, { taskId: "task-h", state: "urgent" })],
  };
  const row = gridRow(room, days);

  it("thanh khách đặt đúng giờ vào / ra trên dải ngày, cắt ở mép khi khách vào trước hoặc ra sau dải", () => {
    expect(row.bars.map((x) => [x.bookingId, x.cutStart, x.cutEnd])).toEqual([["Giang", true, false], ["Minh", false, false], ["Trà", false, true]]);
    const g = row.bars[0];
    expect(g.left).toBe(0);
    expect(g.width).toBeCloseTo((24 + 12) / 72, 6);
    expect(row.bars[1].left).toBeCloseTo((24 + 13) / 72, 6);
  });

  it("ô ngày: 2 lượt dọn trong ngày hiện trạng thái cần để ý nhất, ô 1 lượt mở thẳng việc dọn", () => {
    const [d12, d13, d14] = row.cells;
    expect(d12).toMatchObject({ staying: true, label: "Khách ở", taskId: null, state: null });
    expect(d13).toMatchObject({ label: "2 lượt dọn", state: "urgent", taskId: null });
    expect(d13.sub).toBe("Dọn ngay · ra 12:00, 16:00");
    expect(d13.arrivals.map((s) => s.bookingId)).toEqual(["Trà"]);
    expect(d14).toMatchObject({ staying: true, turns: [] });
    const one = gridRow({ ...room, turns: [room.turns[0]] }, days).cells[1];
    expect(one).toMatchObject({ label: "Đã xong", sub: "Ra 12:00 → Vào 13:00", time: "12:00", taskId: "task-a" });
  });

  it("lượt chưa tới ngày dọn: ô ghi Ra: giờ khách trả thay chữ Sắp tới", () => {
    const up = gridRow({ ...room, turns: [{ ...room.turns[0], state: "upcoming" }] }, days).cells[1];
    expect(up).toMatchObject({ label: "Ra: 12:00", time: "", state: "upcoming" });
    const two = gridRow({ ...room, turns: room.turns.map((x) => ({ ...x, state: "upcoming" as const })) }, days).cells.find((c) => c.turns.length === 2);
    expect(two?.sub).toBe("Ra: 12:00, 16:00");
  });

  it("ngày dọn: mỗi lượt một thẻ ghi rõ giờ ra và giờ khách sau vào, trạng thái và việc dọn riêng", () => {
    expect(row.cells[1].lines).toEqual([
      { out: "Ra 12:00", next: "Vào 13:00", state: "done", status: "Đã xong", taskId: "task-a" },
      { out: "Ra 16:00", next: "Vào 17:00", state: "urgent", status: "Dọn ngay", taskId: "task-h" },
    ]);
    // Khách sau vào ngày khác: ghi ngày; chưa có khách sau: ghi trống
    const c = stay("Cúc", t("2026-12-14", "10:00"), t("2026-12-16", "12:00"));
    const r = gridRow({ ...room, stays: [a, c], turns: [turn(a, c), turn(c, null)] }, [...days, "2026-12-15", "2026-12-16"]);
    expect(r.cells[1].lines.map((x) => x.next)).toEqual(["Vào 14/12"]);
    expect(r.cells[4].lines.map((x) => [x.out, x.next])).toEqual([["Ra 12:00", "Vào: trống"]]);
    expect(row.cells[0].lines).toEqual([]);
  });

  it("thanh ngắn hơn khoảng một ngày không ghi tên khách", () => {
    expect(row.bars.map((x) => [x.bookingId, x.short])).toEqual([["Giang", false], ["Minh", true], ["Trà", false]]);
  });

  it("khách vào mà không có khách trả trong ngày: ô ghi giờ vào và tên khách", () => {
    const r = gridRow({ roomId: "R", roomName: "HTM 201", stays: [stay("Lan", t("2026-12-14", "14:00"), t("2026-12-16", "12:00"))], turns: [] }, days);
    expect(r.cells[2]).toMatchObject({ label: "Vào 14:00", sub: "Lan", state: null });
    expect(r.cells[0].label).toBe("");
  });

  it("đếm lượt dọn theo ngày, vị trí bây giờ, màu theo kênh", () => {
    expect(turnsPerDay([row], days)).toEqual([0, 2, 0]);
    expect(nowFraction(days, t("2026-12-13", "12:00"))).toBeCloseTo(36 / 72, 6);
    expect(nowFraction(days, t("2026-12-15", "00:00"))).toBeNull();
    expect(worstState(["done", "upcoming", "todo"])).toBe("todo");
    expect(worstState([])).toBeNull();
    expect([channelTone("Airbnb"), channelTone("Booking.com"), channelTone("agoda"), channelTone("Dayladau")]).toEqual(["airbnb", "booking", "agoda", "direct"]);
  });
});
