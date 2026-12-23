// Giám sát: kiểm tra vào ca, sự cố gom từ mọi nguồn, chăm sóc listing và thứ hạng vào Bảng KPI.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import * as D from "../lib/domain";
import { resolveReview } from "../lib/services/cskh-home";
import { kpiMatrix } from "../lib/services/kpi-matrix";
import { confirmShifts, listingCare, remindShift, saveRanks, shiftCheck, supervisorCases } from "../lib/services/supervisor-desk";

const today = "2026-12-23";
const at = (hm: string, d = today) => new Date(`${d}T${hm}:00+07:00`);
const NOW = at("09:30");
const sup: SessionUser = { id: "s", name: "Duyên", role: "MANAGER", position: "SUPERVISOR" };
const admin: SessionUser = { id: "a", name: "Admin", role: "ADMIN" };
const cleaner: SessionUser = { id: "c1", name: "Hà", role: "HOUSEKEEPER", position: "CLEANER" };
let db: DB;

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  const s = schema;
  await db.insert(s.users).values([sup, admin, cleaner, { id: "c2", name: "Mai", role: "HOUSEKEEPER" as const, position: "CLEANER" }, { id: "t1", name: "Thợ", role: "HOUSEKEEPER" as const, position: "TECH" }, { id: "c3", name: "Ngoài", role: "HOUSEKEEPER" as const, position: "CLEANER" }]
    .map((u) => ({ id: u.id, name: u.name, role: u.role, position: u.position ?? null, passwordHash: "x" })));
  await db.insert(s.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(s.properties).values([{ id: "TC", investorId: "inv", name: "Trần Cung" }, { id: "HT", investorId: "inv", name: "Hoàng Hoa Thám" }, { id: "XX", investorId: "inv", name: "Khác" }]);
  await db.insert(s.userPropertyAccess).values([["s", "TC"], ["s", "HT"], ["c1", "TC"], ["c2", "HT"], ["t1", "HT"], ["c3", "XX"]].map(([userId, propertyId]) => ({ userId, propertyId })));
  await db.insert(s.rooms).values([["TC-1", "TC"], ["TC-2", "TC"], ["HT-1", "HT"], ["XX-1", "XX"]].map(([id, propertyId]) => ({ id, propertyId, name: id, openedOn: "2026-01-01" })));
  await db.insert(s.attendance).values([{ id: "a1", userId: "c1", propertyId: "TC", date: today, checkInAt: at("08:10") }, { id: "a3", userId: "c3", propertyId: "XX", date: today, checkInAt: at("08:00") }]);
  const b = (id: string, roomId: string, bookedAt: string, checkIn: string, checkOut: string, rentalType?: string) => ({ id, source: "MANUAL" as const, propertyId: roomId.slice(0, 2), roomId, channel: "Airbnb", status: "CONFIRMED" as const, bookedAt, checkIn, checkOut, rentalType });
  await db.insert(s.bookings).values([
    b("b1", "TC-1", "2026-12-22", "2026-12-12", "2026-12-29"), b("b2", "TC-2", "2026-12-10", "2026-12-12", "2026-12-13"), b("b3", "HT-1", "2026-12-23", "2026-12-20", "2026-12-22", "hourly_rental"),
  ]);
  await db.insert(s.reviews).values([5, 4, 4].map((n, i) => ({ propertyId: "TC", roomId: "TC-1", channel: "Airbnb", score: String(n), cleanliness: n === 5 ? 5 : 3, communication: 5, reviewDate: `2026-12-0${i + 1}` })));
  await db.insert(s.guestIncidents).values([{ propertyId: "TC", category: "CLEAN", description: "Thiếu khăn", guestReportedAt: at("09:10"), createdById: "a" }, { propertyId: "XX", category: "CLEAN", description: "Ngoài phạm vi", guestReportedAt: at("09:10"), createdById: "a" }]);
  await db.insert(s.facilityIssues).values({ propertyId: "HT", category: "KEY", description: "Mất chìa", reportedById: "c2", reportedAt: at("09:00", "2026-12-20") });
  await db.insert(s.tasks).values({ id: "r1", propertyId: "TC", roomId: "TC-1", type: "BAD_REVIEW", title: "Xử lý đánh giá 3★ – Anna (phòng TC-1)", description: 'Nhận xét: "Phòng tắm bẩn"', assignedById: "a", dueAt: at("12:00") });
  await db.insert(s.shiftReports).values([{ userId: "c2", date: "2026-12-22", position: "CLEANER", supplies: "Hết giấy" }, { userId: "c3", date: "2026-12-22", position: "CLEANER", supplies: "Ngoài phạm vi" }, { userId: "c1", date: "2026-12-22", position: "CLEANER" }]);
});

describe("kiểm tra vào ca", () => {
  it("cơ sở chưa có người lên đầu, không tính thợ kỹ thuật và cơ sở ngoài phạm vi", async () => {
    const v = await shiftCheck(db, sup, NOW);
    expect(v).toMatchObject({ covered: 1, unchecked: 1, people: 1, afterHour: true });
    expect(v.properties.map((p) => [p.name, p.entries.map((e) => e.name), p.absent.map((a) => a.name)])).toEqual([["Hoàng Hoa Thám", [], ["Mai"]], ["Trần Cung", ["Hà"], []]]);
    expect((await shiftCheck(db, sup, at("08:30"))).afterHour).toBe(false);
    await expect(shiftCheck(db, cleaner, NOW)).rejects.toThrow();
  });
  it("xác nhận chỉ các lượt đang hiện, trong cơ sở của mình; nhắc người chưa vào ca không gửi dồn", async () => {
    expect(await confirmShifts(db, sup, ["a1", "a3"], NOW)).toBe(1);
    expect((await shiftCheck(db, sup, NOW)).unchecked).toBe(0);
    await expect(confirmShifts(db, sup, ["a3"], NOW)).rejects.toThrow();
    await remindShift(db, sup, "c2", null, NOW);
    await expect(remindShift(db, sup, "c2", null, NOW)).rejects.toThrow(/Vừa nhắc Mai/);
    await expect(remindShift(db, sup, "c1", null, NOW)).rejects.toThrow();
  });
});

describe("sự cố", () => {
  it("gom hotline, dọn dẹp, đánh giá và ghi chú cuối ca trong phạm vi", async () => {
    const v = await supervisorCases(db, sup, null, NOW);
    expect(v.hotline.map((i) => i.description)).toEqual(["Thiếu khăn"]);
    expect(v.clean.map((i) => [i.description, i.ageDays])).toEqual([["Mất chìa", 3]]);
    expect(v.review).toHaveLength(1);
    expect(v.notes.map((n) => n.supplies)).toEqual(["Hết giấy"]);
    expect((await supervisorCases(db, sup, "HT", NOW)).hotline).toEqual([]);
    expect((await supervisorCases(db, sup, "XX", NOW)).hotline).toEqual([]);
    await resolveReview(db, sup, "r1", "Đã cọ lại phòng tắm", NOW);
    expect((await supervisorCases(db, sup, null, NOW)).review).toEqual([]);
    await expect(resolveReview(db, cleaner, "r1", "x", NOW)).rejects.toThrow();
  });
});

describe("chăm sóc listing", () => {
  it("dấu hiệu cần xem lại: lâu không có đơn, nhiều đêm trống vừa qua, điểm thấp; thuê giờ không tính là kín đêm", async () => {
    const { rows } = await listingCare(db, sup, null, NOW);
    const of = (id: string) => rows.find((r) => r.roomId === id)!;
    expect(rows).toHaveLength(3);
    expect(of("TC-1")).toMatchObject({ sinceOrder: 1, emptyNights: 3, flags: ["score"], reviews: 3 });
    expect(of("TC-1").weakest?.key).toBe("cleanliness");
    expect(of("TC-2")).toMatchObject({ sinceOrder: 13, emptyNights: 13, flags: ["order", "empty"] });
    expect(of("HT-1")).toMatchObject({ sinceOrder: 0, emptyNights: 14, flags: ["empty"] });
  });
  it("ghi thứ hạng theo tuần, ghi lại thì thay, vào chỉ số 4 của Bảng KPI", async () => {
    await saveRanks(db, sup, [{ roomId: "TC-1", top: false }, { roomId: "TC-2", top: false }], NOW);
    await saveRanks(db, sup, [{ roomId: "TC-1", top: true }], NOW);
    expect((await listingCare(db, sup, "TC", NOW)).rows.map((r) => [r.roomId, r.top]).sort()).toEqual([["TC-1", true], ["TC-2", false]]);
    expect((await listingCare(db, sup, "TC", new Date(NOW.getTime() + 7 * 86400_000))).rows.find((r) => r.roomId === "TC-1")).toMatchObject({ top: null, lastTop: true });
    await expect(saveRanks(db, sup, [{ roomId: "XX-1", top: true }], NOW)).rejects.toThrow();
    const m = await kpiMatrix(db, admin, D.monthOf(today), { now: NOW });
    expect(m.kpis.find((k) => k.no === 4)).toMatchObject({ value: "50%", status: "bad" });
  });
});
