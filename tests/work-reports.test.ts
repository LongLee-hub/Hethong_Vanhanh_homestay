// Báo cáo công việc: vị trí, phiếu kiểm phòng, sự cố khách, phiếu sửa chữa, phân loại hủy, báo cáo cuối ca, tổng quan.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { createTask } from "../lib/services/tasks";
import { canViewPhoto } from "../lib/services/photos";
import {
  acceptTicket, arriveTicket, awaitingAcceptance, closeTicket, createIncident, createTicket, listTickets, resolveIncident, saveInspection,
  scoreInspection, setUserPosition, shiftSummary, submitShiftReport, tagCancellation, workOverview, mondayOf, isCskhDayShift,
} from "../lib/services/work-reports";
import * as D from "../lib/domain";

let db: DB;
const admin: SessionUser = { id: "a", name: "Admin", role: "ADMIN" };
const mgr: SessionUser = { id: "m", name: "Quản lý", role: "MANAGER" };
const cleaner: SessionUser = { id: "c", name: "Quân", role: "HOUSEKEEPER" };
const sup: SessionUser = { id: "s", name: "Duyên", role: "HOUSEKEEPER" };
const cskh: SessionUser = { id: "k", name: "Toàn", role: "ACCOUNTANT" };
const tech: SessionUser = { id: "t", name: "Thợ", role: "HOUSEKEEPER" };
const outsider: SessionUser = { id: "o", name: "Người khác cơ sở", role: "HOUSEKEEPER" };
const today = D.todayVN();
const at = (hm: string, day = today) => new Date(`${day}T${hm}:00+07:00`);
const full = { bed: 20, bath: 30, dust: 15, floor: 10, amenity: 15, device: 10 };

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  const s = schema;
  await db.insert(s.users).values([admin, mgr, cleaner, sup, cskh, tech, outsider].map((u) => ({ id: u.id, name: u.name, role: u.role, passwordHash: "x" })));
  await db.insert(s.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(s.properties).values([{ id: "KT", investorId: "inv", name: "Khương Trung" }, { id: "LT", investorId: "inv", name: "Lạc Trung" }]);
  await db.insert(s.rooms).values([
    { id: "P203", propertyId: "KT", name: "P203", openedOn: "2026-01-01" },
    { id: "L1", propertyId: "LT", name: "L101", openedOn: "2026-01-01" },
  ]);
  await db.insert(s.userPropertyAccess).values([
    ...[mgr, cleaner, sup, cskh, tech].map((u) => ({ userId: u.id, propertyId: "KT" })),
    { userId: outsider.id, propertyId: "LT" },
  ]);
  const cats = await db.select().from(s.expenseCategories);
  if (!cats.some((c) => /sửa|bảo trì/i.test(c.name) && c.scope === "DIRECT" && c.active)) {
    await db.insert(s.expenseCategories).values({ id: "cat-repair", name: "Sửa chữa", scope: "DIRECT" });
  }
  await db.insert(s.bookings).values({ id: "b-x", source: "MANUAL", propertyId: "KT", roomId: "P203", channel: "Airbnb", checkIn: D.addDays(today, 3), checkOut: D.addDays(today, 4), status: "CANCELLED" });
});

describe("vị trí", () => {
  it("chỉ admin đặt vị trí, và vị trí phải hợp lệ", async () => {
    await expect(setUserPosition(db, mgr, cleaner.id, "CLEANER")).rejects.toThrow();
    await expect(setUserPosition(db, admin, cleaner.id, "BOSS")).rejects.toThrow(/không hợp lệ/);
    await setUserPosition(db, admin, cleaner.id, "CLEANER");
    await setUserPosition(db, admin, sup.id, "SUPERVISOR");
    await setUserPosition(db, admin, cskh.id, "CSKH");
    await setUserPosition(db, admin, tech.id, "TECH");
    await setUserPosition(db, admin, outsider.id, "SUPERVISOR");
  });

  it("chưa đặt vị trí thì không nộp được báo cáo cuối ca", async () => {
    const nobody: SessionUser = { id: "a2", name: "Mới", role: "HOUSEKEEPER" };
    await db.insert(schema.users).values({ id: nobody.id, name: nobody.name, role: "HOUSEKEEPER", passwordHash: "x" });
    await expect(submitShiftReport(db, nobody, {})).rejects.toThrow(/chưa được đặt vị trí/);
  });

  it("ca CSKH: 8:00 đến 17:00 là ca ngày", () => {
    expect(isCskhDayShift(at("08:00"))).toBe(true);
    expect(isCskhDayShift(at("16:59"))).toBe(true);
    expect(isCskhDayShift(at("17:00"))).toBe(false);
    expect(isCskhDayShift(at("07:59"))).toBe(false);
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
  });
});

describe("phiếu kiểm phòng", () => {
  let taskId = "";

  it("chấm điểm: 90 trở lên và không lỗi nghiêm trọng là đạt", () => {
    expect(scoreInspection(full).passed).toBe(true);
    expect(scoreInspection({ ...full, bath: 19 }).passed).toBe(false); // 89 điểm
    expect(scoreInspection(full, ["HAIR"]).passed).toBe(false);
    expect(() => scoreInspection({ ...full, bed: 25 })).toThrow(/Giường/);
  });

  it("phòng dọn xong chờ nghiệm thu; trả lại rồi đạt thì không tính đạt lần đầu", async () => {
    taskId = (await createTask(db, mgr, { propertyId: "KT", roomId: "P203", type: "CLEANING", title: "Dọn P203", assigneeId: cleaner.id, dueAt: at("12:00"), recurrenceRule: null })).id;
    await db.update(schema.tasks).set({ status: "DONE", completedAt: new Date(), completedById: cleaner.id }).where(eq(schema.tasks.id, taskId));
    expect((await awaitingAcceptance(db, sup)).map((w) => w.id)).toEqual([taskId]);

    await expect(saveInspection(db, cleaner, { propertyId: "KT", taskId, kind: "ACCEPT", scores: full })).rejects.toThrow(/Vị trí/);
    await expect(saveInspection(db, outsider, { propertyId: "KT", taskId, kind: "ACCEPT", scores: full })).rejects.toThrow(/Không tìm thấy cơ sở/);

    const first = await saveInspection(db, sup, { propertyId: "KT", roomId: "P203", taskId, kind: "ACCEPT", scores: full, fatal: ["HAIR"], photoUrl: "loci-photos/work-reports/x.jpg" });
    expect(first).toMatchObject({ passed: false, firstAttempt: true, cleanerId: cleaner.id, total: 100 });
    expect((await awaitingAcceptance(db, sup))[0].returned).toBe(true);
    const second = await saveInspection(db, sup, { propertyId: "KT", roomId: "P203", taskId, kind: "ACCEPT", scores: full });
    expect(second).toMatchObject({ passed: true, firstAttempt: false });
    expect(await awaitingAcceptance(db, sup)).toEqual([]);

    await saveInspection(db, sup, { propertyId: "KT", roomId: "P203", kind: "SPOT", scores: full });
    expect(await canViewPhoto(db, cleaner, "loci-photos/work-reports/x.jpg")).toBe(true);
    expect(await canViewPhoto(db, outsider, "loci-photos/work-reports/x.jpg")).toBe(false);
  });

  it("báo cáo cuối ca tự điền số phiếu, nộp lại thì ghi đè cùng ngày", async () => {
    expect(await shiftSummary(db, sup, "SUPERVISOR")).toEqual({ inspections: 3, inspectionsPassed: 2 });
    expect(await shiftSummary(db, cleaner, "CLEANER")).toEqual({ roomsAssigned: 1, roomsDone: 1 });
    await submitShiftReport(db, sup, { supplies: "Hết dầu gội tầng 2" });
    const r = await submitShiftReport(db, sup, { supplies: "Hết dầu gội", handover: "P203 đã kiểm" });
    expect(r).toMatchObject({ position: "SUPERVISOR", supplies: "Hết dầu gội", handover: "P203 đã kiểm" });
    expect(await db.select().from(schema.shiftReports).where(eq(schema.shiftReports.userId, sup.id))).toHaveLength(1);
  });
});

describe("CSKH và kỹ thuật", () => {
  it("sự cố chuyển kỹ thuật tạo phiếu khẩn; đóng phiếu đóng luôn sự cố và tạo khoản chi chờ duyệt", async () => {
    const now = at("21:00");
    await expect(createIncident(db, cskh, { propertyId: "KT", category: "AC", description: "Nóng", guestReportedAt: at("22:00") }, now)).rejects.toThrow(/tương lai/);
    const inc = await createIncident(db, cskh, { propertyId: "KT", roomId: "P203", category: "AC", description: "Điều hoà không mát", guestReportedAt: at("20:50"), handler: "TECH" }, now);
    expect(inc.ticketId).toBeTruthy();
    const [ticket] = await listTickets(db, tech, { openOnly: true }, now);
    expect(ticket).toMatchObject({ urgent: true, category: "AC", arriveLeftMin: 110 });

    await expect(acceptTicket(db, cskh, ticket.id)).rejects.toThrow(/Vị trí/);
    await acceptTicket(db, tech, ticket.id, at("21:05"));
    await expect(arriveTicket(db, tech, ticket.id, "")).rejects.toThrow(/ảnh/);
    await arriveTicket(db, tech, ticket.id, "loci-photos/work-reports/arrive.jpg", at("21:40"));
    await expect(closeTicket(db, tech, ticket.id, { cause: "GAS", fixNote: "Nạp gas", cost: 350_000, afterPhotoUrl: "loci-photos/work-reports/after.jpg" }, at("22:30"))).rejects.toThrow(/hoá đơn/);
    const { expenseId } = await closeTicket(db, tech, ticket.id, {
      cause: "GAS", fixNote: "Nạp gas", cost: 350_000, afterPhotoUrl: "loci-photos/work-reports/after.jpg", invoicePhotoUrl: "loci-photos/work-reports/inv.jpg",
    }, at("22:30"));
    const [exp] = await db.select().from(schema.expenses).where(eq(schema.expenses.id, expenseId!));
    expect(exp).toMatchObject({ propertyId: "KT", amount: 350_000, approvalStatus: "PENDING", receiptUrls: ["loci-photos/work-reports/inv.jpg"] });
    const [i] = await db.select().from(schema.guestIncidents).where(eq(schema.guestIncidents.id, inc.id));
    expect(i.resolvedAt).toBeTruthy();
    expect(await canViewPhoto(db, tech, "loci-photos/work-reports/arrive.jpg")).toBe(true);
  });

  it("cùng phòng, cùng loại trong 30 ngày là tái phát", async () => {
    const t = await createTicket(db, cskh, { propertyId: "KT", roomId: "P203", title: "Điều hoà lại kêu", category: "AC" }, at("23:00"));
    expect(t.recurredFromId).toBeTruthy();
    const other = await createTicket(db, cskh, { propertyId: "KT", roomId: "P203", title: "Vòi nước rỉ", category: "WATER" }, at("23:00"));
    expect(other.recurredFromId).toBeNull();
    await expect(createTicket(db, cskh, { propertyId: "KT", title: "x", assigneeId: cskh.id })).rejects.toThrow(/Kỹ thuật/);
  });

  it("sự cố tự xử lý: đóng với giờ xử lý; giờ trước giờ báo thì báo lỗi", async () => {
    const inc = await createIncident(db, cskh, { propertyId: "KT", roomId: "P203", category: "ACCESS", description: "Không mở được khoá", guestReportedAt: at("14:00") }, at("14:01"));
    await expect(resolveIncident(db, cskh, inc.id, { resolvedAt: at("13:50") })).rejects.toThrow(/sau giờ khách báo/);
    await resolveIncident(db, cskh, inc.id, { resolvedAt: at("14:10") });
  });

  it("phân loại đơn hủy: chỉ đơn đã hủy, gắn lại được", async () => {
    await expect(tagCancellation(db, cskh, "b-x", "ALIEN")).rejects.toThrow();
    await tagCancellation(db, cskh, "b-x", "HOST", "Phòng hỏng điều hoà");
    await tagCancellation(db, cskh, "b-x", "GUEST");
    const [t] = await db.select().from(schema.cancelTags);
    expect(t).toMatchObject({ bookingId: "b-x", byWhom: "GUEST" });
  });
});

describe("tổng quan", () => {
  it("chỉ quản lý xem được; KPI tính từ dữ liệu báo cáo công việc", async () => {
    await expect(workOverview(db, cleaner, today, today)).rejects.toThrow();
    const ov = await workOverview(db, mgr, today, today, at("23:30"));
    const k = Object.fromEntries(ov.kpis.map((x) => [x.n, x]));
    expect(k[11].value).toMatch(/^0%/); // lần nghiệm thu đầu bị trả lại
    expect(k[14].value).toMatch(/^100% · trung vị 10 phút/);
    expect(k[16].value).toBe("0 đơn"); // đơn hủy đã gắn lại là khách hủy
    expect(k[19].value).toBe("1/1");
    expect(k[20].value).toBe("1 phiếu");
    expect(k[21].value).toBe("350k / 1 tr");
    const duyen = ov.people.find((p) => p.id === sup.id)!;
    expect(duyen).toMatchObject({ reports: 1, due: 1 });
    expect(ov.tiles.openTickets).toBe(2);
  });
});
