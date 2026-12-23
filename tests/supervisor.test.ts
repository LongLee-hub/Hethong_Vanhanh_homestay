// Màn giám sát buồng phòng: hàng đợi theo giờ khách vào, nghiệm thu và trả lại, gọi người vào dọn, báo CSKH, phân quyền.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { homeOf } from "../lib/auth/kinds";
import { CLEANING_CHECKLIST } from "../lib/services/tasks";
import { callCleaner, canSupervise, dispatchView, inspectRoom, inspectionView, isLate, photoGroup, supervisorHome, warnCskh } from "../lib/services/supervisor";

const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const at = (hm: string) => new Date(`${today}T${hm}:00+07:00`);
const NOW = at("13:20");
const sup: SessionUser = { id: "s", name: "Duyên", role: "MANAGER", position: "SUPERVISOR" };
const cskh: SessionUser = { id: "k", name: "Toàn", role: "MANAGER", position: "CSKH" };
const cleaner: SessionUser = { id: "c1", name: "Hà", role: "HOUSEKEEPER", position: "CLEANER" };
const other: SessionUser = { id: "c2", name: "Mai", role: "HOUSEKEEPER", position: "CLEANER" };
const far: SessionUser = { id: "c3", name: "Ngoài", role: "HOUSEKEEPER", position: "CLEANER" };
const full = { bed: 20, bath: 30, dust: 15, floor: 10, amenity: 15, device: 10 };
let db: DB;

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  const s = schema;
  await db.insert(s.users).values([sup, cskh, cleaner, other, far].map((u) => ({ id: u.id, name: u.name, role: u.role, position: u.position, passwordHash: "x" })));
  await db.insert(s.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(s.properties).values([{ id: "TC", investorId: "inv", name: "Trần Cung" }, { id: "HT", investorId: "inv", name: "Hoàng Hoa Thám" }, { id: "XX", investorId: "inv", name: "Cơ sở khác" }]);
  const rooms = ["TC-301", "TC-302", "TC-303", "TC-304", "HT-101", "XX-101"];
  await db.insert(s.rooms).values(rooms.map((r) => ({ id: r, propertyId: r.slice(0, 2), name: r, openedOn: "2026-01-01" })));
  await db.insert(s.userPropertyAccess).values([["s", "TC"], ["s", "HT"], ["k", "TC"], ["c1", "TC"], ["c2", "HT"], ["c3", "XX"]].map(([userId, propertyId]) => ({ userId, propertyId })));
  await db.insert(s.attendance).values([["c1", "TC"], ["c2", "HT"], ["c3", "XX"]].map(([userId, propertyId]) => ({ userId, propertyId, date: today, checkInAt: at("08:00") })));
  const yesterday = new Date(at("12:00").getTime() - 86400_000), tomorrow = new Date(at("12:00").getTime() + 86400_000);
  const day = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const b = (id: string, roomId: string, i: Date, o: Date, rentalType?: string) => ({ id, source: "MANUAL" as const, propertyId: roomId.slice(0, 2), roomId, channel: "Dayladau", guestName: id, status: "CONFIRMED" as const, checkIn: day(i), checkOut: day(o), checkInAt: i, checkOutAt: o, rentalType });
  await db.insert(s.bookings).values([
    ...rooms.map((r) => b(`out-${r}`, r, yesterday, at("11:45"))),
    b("in301", "TC-301", at("15:00"), tomorrow), b("in302", "TC-302", at("14:00"), tomorrow), b("in303", "TC-303", at("18:00"), tomorrow), b("inXX", "XX-101", at("14:00"), tomorrow),
  ]);
  const t = (r: string, extra: object = {}) => ({ id: `t-${r}`, propertyId: r.slice(0, 2), roomId: r, bookingId: `out-${r}`, type: "CLEANING" as const, title: `Dọn ${r}`, assignedById: "s", dueAt: at("13:30"), ...extra });
  await db.insert(s.tasks).values([
    t("TC-301", { status: "DONE", completedAt: at("13:05"), completedById: "c1", photoUrls: ["b/1.jpg", "b/extra.jpg"] }),
    t("TC-302"), t("TC-303"), t("XX-101"),
    t("TC-304", { status: "DONE", completedAt: at("12:50"), completedById: "c1", photoUrls: ["b/4.jpg"] }), t("HT-101"),
  ]);
  await db.insert(s.checklistResults).values([{ taskId: "t-TC-301", results: [{ item: "Vỏ chăn-ga-gối thay mới", done: true, needPhoto: true, photo: "b/1.jpg" }] }]);
});

describe("màn giám sát", () => {
  it("trang chính và quyền xem", async () => {
    expect(homeOf(sup)).toBe("/giam-sat");
    expect(canSupervise(sup)).toBe(true);
    expect(canSupervise(cskh)).toBe(false);
    expect(canSupervise(cleaner)).toBe(false);
    await expect(supervisorHome(db, cskh, NOW)).rejects.toThrow();
    await expect(dispatchView(db, sup, "t-XX-101", NOW)).rejects.toThrow();
  });

  it("xếp theo giờ khách vào, phòng không kịp hạn là phải xử ngay, không lẫn cơ sở khác", async () => {
    const h = await supervisorHome(db, sup, NOW);
    expect(h.queue.map((q) => [q.room, q.kind])).toEqual([["302", "late"], ["301", "wait"], ["303", "todo"]]);
    expect(h.later.map((q) => q.room)).toEqual(["304"]);
    expect(h.totals).toEqual({ total: 5, done: 2, accepted: 0, waiting: 2, doing: 0, todo: 3 });
    expect(h.properties.map((p) => p.name)).toEqual(["Trần Cung", "Hoàng Hoa Thám"]);
    expect(h.properties[0]).toMatchObject({ staff: ["Hà"], late: ["302"], spotChecked: false });
  });

  it("khách cũ chưa trả phòng thì chưa tính là trễ", () => {
    expect(isLate({ state: "todo", minutesToCheckIn: 50, checkoutAt: at("13:30") }, 30, NOW)).toBe(false);
    expect(isLate({ state: "todo", minutesToCheckIn: 50, checkoutAt: at("12:00") }, 30, NOW)).toBe(true);
    expect(isLate({ state: "todo", minutesToCheckIn: 70, checkoutAt: at("12:00") }, 30, NOW)).toBe(false);
  });

  it("ảnh checklist mặc định xếp đúng mục chấm điểm", async () => {
    const g = CLEANING_CHECKLIST.filter((c) => c.needPhoto).map((c) => [c.item.split(":")[0].slice(0, 14), photoGroup(c.item)]);
    expect(g.filter(([, k]) => k === "other").map(([n]) => n)).toEqual(["Báo cáo"]);
    expect(photoGroup("Lòng bồn cầu: sạch")).toBe("bath");
    expect(photoGroup("Vỏ chăn-ga-gối thay mới")).toBe("bed");
    expect(photoGroup("Bếp từ, ấm siêu tốc, máy hút mùi")).toBe("amenity");
    expect(photoGroup("Điều hòa: bật, mát rõ")).toBe("device");
    const v = await inspectionView(db, sup, "t-TC-301", NOW);
    expect(v.photos.map((p) => [p.group, p.url])).toEqual([["bed", "b/1.jpg"], ["other", "b/extra.jpg"]]);
    expect(v.cleaner).toBe("Hà");
  });

  it("trả lại thì báo người dọn, kiểm lại đạt thì hết chờ, duyệt rồi không duyệt lần nữa", async () => {
    const base = { propertyId: "TC", roomId: "TC-301", taskId: "t-TC-301", kind: "ACCEPT" as const };
    const sent: string[] = [];
    await inspectRoom(db, sup, { ...base, scores: { ...full, bath: 15 }, note: "Lau lại gương" }, async (_, p) => { sent.push(p); });
    const [n] = await db.select().from(schema.notifications).where(like(schema.notifications.key, "return:%"));
    expect(n).toMatchObject({ userId: "c1", url: "/don-dep/t-TC-301" });
    expect(n.body).toMatch(/85 điểm\. Phòng tắm 15\/30\. Lau lại gương/);
    expect((await supervisorHome(db, sup, NOW)).queue.find((q) => q.room === "301")?.kind).toBe("recheck");
    await inspectRoom(db, sup, { ...base, scores: full }, null);
    const h = await supervisorHome(db, sup, NOW);
    expect(h.queue.some((q) => q.room === "301")).toBe(false);
    expect(h.totals.accepted).toBe(1);
    await expect(inspectRoom(db, sup, { ...base, scores: full }, null)).rejects.toThrow(/đã được duyệt/);
    await expect(inspectRoom(db, sup, { ...base, roomId: "TC-302", taskId: "t-TC-302", scores: full }, null)).rejects.toThrow(/chưa dọn xong/);
  });

  it("gọi người vào dọn: chỉ người trong cơ sở của giám sát, không gọi dồn, người cơ sở khác được nhắc vào ca hỗ trợ", async () => {
    const v = await dispatchView(db, sup, "t-TC-302", NOW);
    expect(v.helpers.map((h) => [h.name, h.open, h.here])).toEqual([["Hà", 1, true], ["Mai", 1, false]]);
    expect(v.finish).toEqual(at("13:55"));
    expect(v.due).toEqual(at("13:30"));
    await callCleaner(db, sup, "t-TC-302", "c2", null, new Date());
    const [n] = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, "c2"));
    expect(n.url).toBe("/attendance");
    expect(n.body).toMatch(/Khách vào 14:00.*ca hỗ trợ ở Trần Cung/);
    await expect(callCleaner(db, sup, "t-TC-302", "c2", null, new Date())).rejects.toThrow(/Vừa gọi Mai/);
    await expect(callCleaner(db, sup, "t-TC-302", "c3", null, NOW)).rejects.toThrow();
    await expect(callCleaner(db, cleaner, "t-TC-302", "c2", null, NOW)).rejects.toThrow();
    expect((await supervisorHome(db, sup, NOW)).queue[0].line).toMatch(/Đã gọi Mai/);
  });

  it("báo CSKH một lần, cơ sở chưa có CSKH thì báo lỗi", async () => {
    await warnCskh(db, sup, "t-TC-302", null, NOW);
    const [n] = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, "k"));
    expect(n.title).toBe("Phòng 302 Trần Cung có thể trễ");
    expect(n.body).toMatch(/Khách vào 14:00, dự kiến dọn xong khoảng 13:55/);
    await expect(warnCskh(db, sup, "t-TC-302", null, NOW)).rejects.toThrow(/Đã báo CSKH/);
    await expect(warnCskh(db, sup, "t-HT-101", null, NOW)).rejects.toThrow(/chưa có khách mới/);
  });
});
