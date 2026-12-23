// CSKH: kết thúc ca phải kèm báo cáo, ca tối qua nửa đêm vẫn kết thúc được và báo cáo ghi vào ngày vào ca.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { cskhShiftDraft, endCskhShift, lastHandover, openCskhShift } from "../lib/services/cskh-shift";
import { clockOut } from "../lib/services/tasks";
import { myShiftReport } from "../lib/services/work-reports";

const at = (s: string) => new Date(`${s}:00+07:00`);
const k: SessionUser = { id: "k", name: "Toàn", role: "MANAGER", position: "CSKH" };
const m: SessionUser = { id: "m", name: "Quản lý", role: "MANAGER", position: "MANAGER" };
let db: DB;
const shift = (id: string, userId: string, date: string, s: "MORNING" | "EVENING", inAt: string) => ({ id, userId, propertyId: "A", date, shift: s, checkInAt: at(inAt) });

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  await db.insert(schema.users).values([k, m].map((u) => ({ id: u.id, name: u.name, role: u.role, position: u.position, passwordHash: "x" })));
  await db.insert(schema.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(schema.properties).values({ id: "A", investorId: "inv", name: "Vạn Phúc" });
  await db.insert(schema.userPropertyAccess).values([k, m].map((u) => ({ userId: u.id, propertyId: "A" })));
  await db.insert(schema.attendance).values([
    shift("sang", "k", "2026-12-21", "MORNING", "2026-12-21T08:00"), shift("toi", "k", "2026-12-22", "EVENING", "2026-12-22T17:00"),
    shift("ql", "m", "2026-12-23", "MORNING", "2026-12-23T08:00"),
  ]);
  const inc = (id: string, t: string) => ({ id, propertyId: "A", category: "WIFI", description: "x", guestReportedAt: at(t), createdAt: at(t), createdById: "k" });
  await db.insert(schema.guestIncidents).values([inc("i0", "2026-12-22T09:00"), inc("i1", "2026-12-22T22:00"), inc("i2", "2026-12-23T03:00")]);
});

describe("kết thúc ca CSKH", () => {
  const sang8 = at("2026-12-23T08:05");
  it("ca tối hôm qua vẫn mở tới sáng, quên quá 20 giờ hoặc ca sáng cũ thì không chặn vào ca mới", async () => {
    expect((await openCskhShift(db, k, sang8))?.id).toBe("toi");
    expect(await openCskhShift(db, k, at("2026-12-23T14:00"))).toBeNull();
    expect((await openCskhShift(db, k, at("2026-12-22T10:00")))?.id).not.toBe("sang");
    expect(await openCskhShift(db, m, sang8)).toBeNull();
  });

  it("thiếu báo cáo thì ca vẫn mở", async () => {
    await expect(endCskhShift(db, k, {}, { handover: " " }, sang8)).rejects.toThrow(/bàn giao/);
    await expect(clockOut(db, k, { attendanceId: "toi" }, sang8)).rejects.toThrow(/báo cáo cuối ca/);
    expect((await openCskhShift(db, k, sang8))?.id).toBe("toi");
  });

  it("nộp báo cáo và kết thúc ca, số liệu tính cả sau nửa đêm, ghi vào ngày vào ca", async () => {
    const open = (await openCskhShift(db, k, sang8))!;
    expect((await cskhShiftDraft(db, k, open, sang8)).summary.incidents).toBe(2);
    await endCskhShift(db, k, { attendanceId: "toi" }, { handover: "Phòng 201 khách trả muộn", msgResponseNightMin: 6 }, sang8);
    expect(await myShiftReport(db, k, "2026-12-22")).toMatchObject({ handover: "Phòng 201 khách trả muộn", msgResponseNightMin: 6, summary: { incidents: 2 } });
    expect(await myShiftReport(db, k, "2026-12-23")).toBeNull();
    const [a] = await db.select().from(schema.attendance).where(eq(schema.attendance.id, "toi"));
    expect(a.checkOutAt).toEqual(sang8);
    expect(await lastHandover(db, k, at("2026-12-23T09:00"))).toMatchObject({ text: "Phòng 201 khách trả muộn", by: "Toàn" });
    expect(await lastHandover(db, k, at("2026-12-24T09:00"))).toBeNull();
    expect(await lastHandover(db, m, at("2026-12-23T09:00"))).toBeNull();
  });

  it("hai ca một ngày: ca sau phải ghi lại báo cáo, giữ phút phản hồi của ca trước", async () => {
    await db.insert(schema.attendance).values([shift("s2", "k", "2026-12-24", "MORNING", "2026-12-24T08:00")]);
    await endCskhShift(db, k, {}, { handover: "Ca sáng ổn", msgResponseDayMin: 4 }, at("2026-12-24T17:00"));
    await db.insert(schema.attendance).values([shift("t2", "k", "2026-12-24", "EVENING", "2026-12-24T17:10")]);
    await expect(clockOut(db, k, { attendanceId: "t2" }, at("2026-12-24T23:00"))).rejects.toThrow(/báo cáo cuối ca/);
    await endCskhShift(db, k, {}, { handover: "Ca tối ổn", msgResponseNightMin: 9 }, at("2026-12-24T23:00"));
    expect(await myShiftReport(db, k, "2026-12-24")).toMatchObject({ handover: "Ca tối ổn", msgResponseDayMin: 4, msgResponseNightMin: 9 });
  });

  it("vai trò khác kết thúc ca như cũ, không cần báo cáo", async () => {
    expect((await clockOut(db, m, {}, at("2026-12-23T17:00"))).checkOutAt).toEqual(at("2026-12-23T17:00"));
  });
});
