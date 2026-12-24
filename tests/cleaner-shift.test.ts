// Nhân viên dọn dẹp: báo cáo cuối ca nộp cùng lúc kết thúc ca, ô ghi chú không bắt buộc.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { cleanerShiftDraft, endCleanerShift } from "../lib/services/cleaner-shift";
import { myShiftReport } from "../lib/services/work-reports";

const at = (s: string) => new Date(`${s}:00+07:00`);
const q: SessionUser = { id: "q", name: "Quân", role: "HOUSEKEEPER", position: null };
const tech: SessionUser = { id: "t", name: "Kỹ thuật", role: "HOUSEKEEPER", position: "TECH" };
const day = "2026-12-24";
let db: DB;

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  await db.insert(schema.users).values([q, tech].map((u) => ({ id: u.id, name: u.name, role: u.role, position: u.position, passwordHash: "x" })));
  await db.insert(schema.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(schema.properties).values([{ id: "A", investorId: "inv", name: "Khương Trung" }, { id: "B", investorId: "inv", name: "Lạc Trung" }]);
  await db.insert(schema.userPropertyAccess).values({ userId: "q", propertyId: "A" });
  await db.insert(schema.attendance).values({ id: "s1", userId: "q", propertyId: "A", date: day, shift: "MORNING", checkInAt: at(`${day}T08:00`) });
  await db.insert(schema.tasks).values({ id: "t1", title: "Dọn", type: "CLEANING", propertyId: "A", assignedById: "q", dueAt: at(`${day}T14:00`), status: "DONE", completedById: "q", completedAt: at(`${day}T12:00`) });
});

describe("kết thúc ca dọn dẹp", () => {
  it("thiếu ảnh thì ca vẫn mở và chưa có báo cáo", async () => {
    await expect(endCleanerShift(db, q, {}, { supplies: "Hết khăn" }, at(`${day}T14:00`))).rejects.toThrow(/Chụp ảnh/);
    expect(await myShiftReport(db, q, day)).toBeNull();
  });

  it("để trống ghi chú vẫn kết thúc được, báo cáo có số phòng và cơ sở của ca", async () => {
    const row = await endCleanerShift(db, q, { attendanceId: "s1", photoUrl: "p1" }, { supplies: " " }, at(`${day}T14:00`));
    expect(row.checkOutAt).toEqual(at(`${day}T14:00`));
    expect(await myShiftReport(db, q, day)).toMatchObject({ position: "CLEANER", propertyId: "A", supplies: null, summary: { roomsDone: 1 } });
  });

  it("ca hỗ trợ ở cơ sở không được giao vẫn nộp được; làm hai cơ sở thì không ghi cơ sở", async () => {
    await db.insert(schema.attendance).values({ id: "s2", userId: "q", propertyId: "B", date: day, shift: "EVENING", support: true, checkInAt: at(`${day}T17:00`) });
    expect((await cleanerShiftDraft(db, q, day)).report).not.toBeNull();
    await endCleanerShift(db, q, { attendanceId: "s2", photoUrl: "p2" }, { lostItems: "Sạc ở 201" }, at(`${day}T21:00`));
    expect(await myShiftReport(db, q, day)).toMatchObject({ propertyId: null, lostItems: "Sạc ở 201" });
    // Ca hỗ trợ là ca duy nhất trong ngày: ghi đúng cơ sở hỗ trợ
    await db.insert(schema.attendance).values({ id: "s3", userId: "q", propertyId: "B", date: "2026-12-25", shift: "MORNING", support: true, checkInAt: at("2026-12-25T08:00") });
    await endCleanerShift(db, q, { photoUrl: "p3" }, {}, at("2026-12-25T14:00"));
    expect(await myShiftReport(db, q, "2026-12-25")).toMatchObject({ propertyId: "B" });
  });

  it("kỹ thuật không dùng luồng này", async () => {
    await expect(endCleanerShift(db, tech, { photoUrl: "p" }, {}, at(`${day}T14:00`))).rejects.toThrow();
  });
});
