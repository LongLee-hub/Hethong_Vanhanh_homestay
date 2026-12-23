import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { avgReturns, groupByGuest, guestPhone, regulars, returnRate, returnStats, toVisits, visitsInMonth, type StayRow } from "../lib/domain/guest-returns";
import { canViewReturns, guestDetail, returnsDashboard } from "../lib/services/guest-returns";

const at = (s: string) => new Date(`${s}:00+07:00`);
let n = 0;
const stay = (guestId: string, inAt: string, outAt: string, propertyId = "A", rentalType: string | null = "hourly_rental"): StayRow =>
  ({ id: `b${++n}`, guestId, guestName: `Khách ${guestId}`, propertyId, rentalType, inAt: at(inAt), outAt: at(outAt) });
const NOW = at("2026-12-23T11:00");
const stats = (rows: StayRow[], month = "2026-10", scope = ["A", "B"], now = NOW) => returnStats(groupByGuest(toVisits(rows)), month, new Set(scope), now);

describe("khách quay lại", () => {
  it("đơn cách dưới 2 giờ hoặc chồng giờ là gia hạn, không phải quay lại", () => {
    const rows = [stay("g", "2026-10-01T10:00", "2026-10-01T12:00"), stay("g", "2026-10-01T14:00", "2026-10-01T16:00"), stay("g", "2026-10-01T15:00", "2026-10-01T15:30")];
    expect(toVisits(rows)).toHaveLength(1);
    expect(stats(rows).any).toMatchObject({ guests: 1, returned: 0 });
    expect(stats([rows[0], stay("g", "2026-10-01T14:01", "2026-10-01T16:00")]).any.returned).toBe(1);
  });

  it("đếm số lần, tách đúng cơ sở và bất kỳ cơ sở nào, cắt ở 30 ngày", () => {
    const s = stats([
      stay("g1", "2026-10-01T10:00", "2026-10-01T12:00"),
      stay("g1", "2026-10-05T10:00", "2026-10-05T12:00", "B"),
      stay("g1", "2026-10-09T10:00", "2026-10-09T12:00"),
      stay("g1", "2026-10-31T12:00", "2026-10-31T14:00"), // đúng 30 ngày: tính
      stay("g1", "2026-11-20T10:00", "2026-11-20T12:00"), // quá 30 ngày: không tính
      stay("g2", "2026-10-02T10:00", "2026-10-02T12:00"),
      stay("g2", "2026-11-01T12:01", "2026-11-01T14:00"), // quá 1 phút
    ]);
    expect(s.total).toBe(2);
    expect(s.any).toEqual({ guests: 2, returned: 1, returns: 3, times: [0, 0, 1] });
    expect(s.same).toEqual({ guests: 2, returned: 1, returns: 2, times: [0, 1, 0] });
    expect(returnRate(s.any)).toBe(50);
    expect(avgReturns(s.any)).toBe(3);
  });

  it("khách chưa đủ 30 ngày không vào mẫu số; tháng tính theo giờ Việt Nam", () => {
    const s = stats([
      stay("g1", "2026-12-01T00:30", "2026-12-01T02:00"), // 30/11 theo UTC
      stay("g2", "2026-11-05T10:00", "2026-11-05T12:00"),
    ], "2026-12");
    expect(s.total).toBe(1);
    expect(returnRate(s.any)).toBeNull();
    expect(avgReturns(s.any)).toBeNull();
  });

  it("số lượt ở trong tháng: bỏ lượt tháng khác, lượt chưa tới; gia hạn tính một lượt", () => {
    const v = toVisits([
      stay("g", "2026-11-30T20:00", "2026-11-30T22:00"),
      stay("g", "2026-12-01T00:30", "2026-12-01T02:00"), stay("g", "2026-12-01T10:00", "2026-12-01T12:00"), stay("g", "2026-12-01T13:00", "2026-12-01T15:00"),
      stay("g", "2026-12-28T10:00", "2026-12-28T12:00"),
    ]);
    expect([visitsInMonth(v, "2026-11", NOW), visitsInMonth(v, "2026-12", NOW)]).toEqual([1, 2]);
  });

  it("khách quen: từ 3 lượt; vắng quá 30 ngày và chưa đặt lượt mới thì vào danh sách cần mời lại", () => {
    const three = (g: string) => ["01", "05", "09"].map((d) => stay(g, `2026-10-${d}T10:00`, `2026-10-${d}T12:00`));
    const r = regulars(groupByGuest(toVisits([
      ...three("vang"),
      ...three("datroi"), stay("datroi", "2026-12-30T10:00", "2026-12-30T12:00"),
      ...three("deu"), stay("deu", "2026-12-20T10:00", "2026-12-20T12:00"),
      ...three("it").slice(1),
    ])), new Set(["A"]), NOW);
    expect(r.lapsed.map((x) => x.guestId)).toEqual(["vang"]);
    expect(r.active.map((x) => [x.guestId, x.visits])).toEqual([["deu", 4], ["datroi", 3]]);
  });
});

describe("đọc từ DB và phân quyền", () => {
  let db: DB;
  const admin: SessionUser = { id: "ad", name: "Admin", role: "ADMIN" };
  const cskh: SessionUser = { id: "cs", name: "CSKH", role: "MANAGER", position: "CSKH" };
  beforeAll(async () => {
    const pg = new PGlite();
    for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
      for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
    }
    db = drizzle(pg, { schema }) as unknown as DB;
    const s = schema;
    await db.insert(s.users).values([{ id: "ad", name: "Admin", role: "ADMIN", passwordHash: "x" }, { id: "cs", name: "CSKH", role: "MANAGER", position: "CSKH", passwordHash: "x" }]);
    await db.insert(s.investors).values({ id: "i", name: "NĐT" });
    await db.insert(s.properties).values([{ id: "A", investorId: "i", name: "A" }, { id: "B", investorId: "i", name: "B" }]);
    await db.insert(s.rooms).values([{ id: "ra", propertyId: "A", name: "1", openedOn: "2026-01-01" }, { id: "rb", propertyId: "B", name: "1", openedOn: "2026-01-01" }]);
    await db.insert(s.userPropertyAccess).values({ userId: "cs", propertyId: "A" });
    const bk = (id: string, guest: string, p: string, day: string, status: "CONFIRMED" | "CANCELLED" = "CONFIRMED") => ({
      id, source: "DAYLADAU" as const, externalId: id, propertyId: p, roomId: p === "A" ? "ra" : "rb", channel: "Dayladau", checkIn: day, checkOut: day,
      checkInAt: at(`${day}T10:00`), checkOutAt: at(`${day}T12:00`), grossAmount: 1, commissionAmount: 0, netAmount: 1, status, rentalType: "hourly_rental", rawPayload: { guest_id: guest, guest: { phone: id === "1" ? "84912xxxxxx" : id === "4" ? "84987xxxxxx" : "84912345678" } },
    });
    await db.insert(s.bookings).values([
      bk("1", "g1", "A", "2026-10-01"), bk("2", "g1", "B", "2026-10-05"), bk("3", "g1", "A", "2026-10-07", "CANCELLED"),
      bk("4", "g2", "B", "2026-10-01"), bk("5", "", "A", "2026-10-02"), bk("6", "", "A", "2026-10-03"),
    ]);
  });

  it("bỏ đơn hủy và đơn không có mã khách; CSKH chỉ thấy cơ sở được giao nhưng vẫn đếm lượt quay lại toàn chuỗi", async () => {
    const a = await returnsDashboard(db, admin, "2026-10", null, NOW);
    expect(a.total["2026-10"].any).toMatchObject({ guests: 2, returned: 1, returns: 1 });
    expect(a.total["2026-10"].same.returned).toBe(0);
    expect(a.active).toEqual([]);
    const c = await returnsDashboard(db, cskh, "2026-10", null, NOW);
    expect(Object.keys(c.byProperty)).toEqual(["A"]);
    expect(c.total["2026-10"].any).toMatchObject({ guests: 1, returned: 1 });
  });

  it("chi tiết khách: lấy số đầy đủ nếu có đơn không bị che, chỉ thấy đơn ở cơ sở được giao", async () => {
    const a = await guestDetail(db, admin, "g1");
    expect(a?.phone).toEqual({ local: "0912 345 678", tel: "+84912345678" });
    expect(a?.orders.map((o) => o.id)).toEqual(["3", "2", "1"]);
    expect((await guestDetail(db, admin, "g2"))?.phone).toEqual({ local: "0987 xxx xxx", tel: null });
    expect((await guestDetail(db, cskh, "g1"))?.orders.map((o) => o.id)).toEqual(["3", "1"]);
    expect(await guestDetail(db, cskh, "g2")).toBeNull(); // chỉ ở cơ sở B
    expect(await guestDetail(db, admin, "")).toBeNull();
    await expect(guestDetail(db, { id: "x", name: "", role: "INVESTOR" }, "g1")).rejects.toThrow();
  });

  it("định dạng số điện thoại", () => {
    expect(guestPhone(null)).toBeNull();
    expect(guestPhone("0912.345.678")).toEqual({ local: "0912 345 678", tel: "+84912345678" });
  });

  it("chỉ Admin và CSKH được xem", async () => {
    expect([admin, cskh].map(canViewReturns)).toEqual([true, true]);
    const others: SessionUser[] = [
      { id: "x", name: "", role: "INVESTOR" }, { id: "x", name: "", role: "ACCOUNTANT" }, { id: "x", name: "", role: "HOUSEKEEPER", position: "CSKH" },
      { id: "x", name: "", role: "MANAGER" }, { id: "x", name: "", role: "MANAGER", position: "SUPERVISOR" },
    ];
    expect(others.map(canViewReturns)).toEqual([false, false, false, false, false]);
    await expect(returnsDashboard(db, others[0], "2026-10", null, NOW)).rejects.toThrow();
  });
});
