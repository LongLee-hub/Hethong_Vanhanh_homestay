import { describe, expect, it } from "vitest";
import { channelName, orderStats, pctChange, weekdayIndex, type OrderRow } from "../lib/domain/orders";

const row = (o: Partial<OrderRow>): OrderRow => ({
  id: Math.random().toString(36), propertyId: "p1", roomId: "r1", channel: "Airbnb",
  checkIn: "2026-11-02", checkOut: "2026-11-04", bookedAt: "2026-10-30",
  grossAmount: 1_000_000, commissionAmount: 150_000, netAmount: 850_000, status: "CONFIRMED", rentalType: null, ...o,
});

describe("chỉ số đơn", () => {
  it("giá trị TB / đơn, đêm TB, giá TB / đêm chỉ trên đơn thuê đêm, tỷ lệ hủy", () => {
    const s = orderStats([
      row({}), // 2 đêm, 850k
      row({ checkIn: "2026-11-05", checkOut: "2026-11-08", netAmount: 1_500_000, grossAmount: 1_700_000, commissionAmount: 200_000, channel: "booking.com", bookedAt: "2026-11-05" }), // 3 đêm
      row({ checkIn: "2026-11-06", checkOut: "2026-11-06", rentalType: "hourly_rental", netAmount: 250_000, grossAmount: 250_000, commissionAmount: 0, channel: "Direct", bookedAt: null }),
      row({ status: "CANCELLED", netAmount: 100_000 }),
    ]);
    expect(s.orders).toBe(3);
    expect(s.cancelled).toBe(1);
    expect(s.cancelRate).toBe(25);
    expect(s.nightlyOrders).toBe(2);
    expect(s.hourlyOrders).toBe(1);
    expect(s.nights).toBe(5);
    expect(s.value).toBe(2_600_000);
    expect(s.avgOrder).toBe(866_667);
    expect(s.avgNights).toBe(2.5);
    expect(s.adr).toBe(470_000); // 2.350.000 / 5 đêm
    expect(s.avgHourly).toBe(250_000);
    expect(s.leadAvg).toBe(1.5); // 3 ngày và 0 ngày; đơn giờ không có ngày đặt
    expect(s.commissionRate).toBe(11.9); // 350k / 2.950k
    expect(s.cancelFees).toBe(100_000);
    expect(s.byChannel.map((c) => c.channel)).toEqual(["Booking.com", "Airbnb", "Trực tiếp"]); // cùng 1 đơn: giá trị cao xếp trước
    expect(s.byWeekday).toEqual([1, 0, 0, 1, 1, 0, 0]); // 02/11 T2, 05/11 T5, 06/11 T6
  });

  it("không có đơn thì mọi chỉ số bằng 0, không chia cho 0", () => {
    const s = orderStats([]);
    expect([s.orders, s.avgOrder, s.adr, s.avgNights, s.cancelRate, s.commissionRate]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(s.leadAvg).toBeNull();
  });

  it("gộp tên kênh, thứ trong tuần, % thay đổi", () => {
    expect(channelName("airbnb")).toBe("Airbnb");
    expect(channelName("Booking")).toBe("Booking.com");
    expect(channelName("Direct")).toBe("Trực tiếp");
    expect(weekdayIndex("2026-12-06")).toBe(6); // Chủ nhật
    expect(pctChange(120, 100)).toBe(20);
    expect(pctChange(5, 0)).toBeNull();
  });
});
