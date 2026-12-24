// Tổng quan xem lại tháng trước: số phải khớp Quyết toán, tháng đã khóa sổ giữ nguyên số đã khóa.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as s from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { firstRevenueMonth, getSettlement, investorPastMonth, lockSettlement } from "../lib/services/settlement";

let db: DB;
const admin: SessionUser = { id: "u-admin", name: "Admin", role: "ADMIN" };
const M = "2026-09";

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema: s }) as unknown as DB;
  await db.insert(s.users).values({ id: admin.id, name: admin.name, role: "ADMIN", passwordHash: "x" });
  await db.insert(s.investors).values({ id: "inv", name: "NĐT", managementFeePct: 20 });
  await db.insert(s.properties).values({ id: "X", investorId: "inv", name: "Vạn Phúc" });
  await db.insert(s.rooms).values({ id: "r1", propertyId: "X", name: "101", openedOn: "2026-08-01" });
  await db.insert(s.monthPeriods).values({ month: M, commonCostsFinalized: true });
  await db.insert(s.bookings).values({ id: "b1", source: "MANUAL", externalId: "b1", propertyId: "X", roomId: "r1", channel: "Airbnb", checkIn: "2026-08-31", checkOut: "2026-09-03", grossAmount: 3_000_000, netAmount: 3_000_000, status: "CONFIRMED" } as typeof s.bookings.$inferInsert);
  await db.insert(s.bookingNights).values(["2026-08-31", "2026-09-01", "2026-09-02"].map((nightDate) => ({ bookingId: "b1", propertyId: "X", roomId: "r1", nightDate, netAmount: 1_000_000 })) as (typeof s.bookingNights.$inferInsert)[]);
});

describe("tổng quan tháng đã qua", () => {
  it("chỉ tính đêm của tháng đó và khớp Quyết toán", async () => {
    const r = await investorPastMonth(db, admin, "inv", M);
    const st = await getSettlement(db, admin, "inv", M);
    expect(r.locked).toBe(false);
    expect(r.lines[0]).toMatchObject({ revenuePast: 2_000_000, soldPast: 2, availableNights: 30, actualCost: 0 });
    expect(r.actual).toMatchObject({ revenue: 2_000_000, fee: 400_000, investorNet: 1_600_000 });
    expect(r.actual.investorNet).toBe(st.investorNet);
  });

  it("đã khóa sổ thì giữ số đã khóa dù dữ liệu gốc đổi sau đó", async () => {
    await lockSettlement(db, admin, "inv", M);
    await db.update(s.bookingNights).set({ netAmount: 9_000_000 });
    const r = await investorPastMonth(db, admin, "inv", M);
    expect(r.locked).toBe(true);
    expect(r.actual.revenue).toBe(2_000_000);
    expect(r.lines[0].revenuePast).toBe(2_000_000);
  });

  it("tháng đầu tiên có doanh thu là giới hạn lùi", async () => {
    expect(await firstRevenueMonth(db)).toBe("2026-08");
  });
});
