// Quy tắc giá: quản lý nhập quy tắc, nhắc hotline tăng giá OTA trước dịp lễ / mùa, lọc phòng trống sát giờ.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { and, eq, like } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import * as P from "../lib/domain/pricing";
import {
  canEditPricing, canViewPricing, createPricingRule, deletePricingRule, emptyRoomsForSlot, hotlineRecipients, listPricingRules, markOtaDone, markSlotDone, priceDuties,
  runPricingAlerts, updatePricingRule,
} from "../lib/services/pricing";
import { cskhShiftStart } from "../lib/services/work-reports";

let db: DB;
const admin: SessionUser = { id: "a", name: "Admin", role: "ADMIN" };
const mgr: SessionUser = { id: "m", name: "Quản lý", role: "MANAGER", position: "MANAGER" };
const cskh: SessionUser = { id: "k", name: "Hotline", role: "MANAGER", position: "CSKH" };
const sup: SessionUser = { id: "s", name: "Duyên", role: "MANAGER", position: "SUPERVISOR" };
const cleaner: SessionUser = { id: "c", name: "Dọn", role: "HOUSEKEEPER" };
const at = (iso: string) => new Date(`${iso}+07:00`);
const D0 = "2027-03-10"; // T4

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  const s = schema;
  await db.insert(s.users).values([admin, mgr, sup, cleaner].map((u) => ({ id: u.id, name: u.name, role: u.role, position: u.position ?? null, passwordHash: "x" })));
  await db.insert(s.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(s.properties).values([{ id: "KT", investorId: "inv", name: "Khương Trung" }, { id: "VP", investorId: "inv", name: "Vạn Phúc" }]);
  await db.insert(s.rooms).values([
    { id: "K1", propertyId: "KT", name: "K101", openedOn: "2026-01-01" },
    { id: "K2", propertyId: "KT", name: "K102", openedOn: "2026-01-01" },
    { id: "K3", propertyId: "KT", name: "K103", openedOn: "2026-01-01", closedOn: "2027-03-01" },
    { id: "V1", propertyId: "VP", name: "V101", openedOn: "2026-01-01" },
  ]);
  await db.insert(s.userPropertyAccess).values([mgr, sup, cleaner].map((u) => ({ userId: u.id, propertyId: "KT" })));
  await db.insert(s.bookings).values([
    // K1 có khách qua đêm 21:00–09:00; V1 chỉ có combo ngày 10:00–20:00; K2 có đơn đã hủy
    { id: "b1", source: "DAYLADAU", propertyId: "KT", roomId: "K1", channel: "Dayladau", checkIn: D0, checkOut: "2027-03-11", checkInAt: at(`${D0}T21:00:00`), checkOutAt: at("2027-03-11T09:00:00"), status: "CONFIRMED" },
    { id: "b2", source: "DAYLADAU", propertyId: "VP", roomId: "V1", channel: "Dayladau", checkIn: D0, checkOut: D0, checkInAt: at(`${D0}T10:00:00`), checkOutAt: at(`${D0}T20:00:00`), status: "CONFIRMED" },
    { id: "b3", source: "DAYLADAU", propertyId: "KT", roomId: "K2", channel: "Dayladau", checkIn: D0, checkOut: "2027-03-11", checkInAt: at(`${D0}T21:00:00`), checkOutAt: at("2027-03-11T09:00:00"), status: "CANCELLED" },
  ]);
});

describe("tính khung bán", () => {
  it("khung qua đêm kết thúc vào hôm sau, giờ báo là trước giờ mở khung", () => {
    const w = P.slotWindow(D0, "21:00", "09:00");
    expect(w.from.toISOString()).toBe("2027-03-10T14:00:00.000Z");
    expect(w.to.toISOString()).toBe("2027-03-11T02:00:00.000Z");
    expect(P.lastMinuteCheckAt(D0, "21:00", 2).toISOString()).toBe("2027-03-10T12:00:00.000Z");
    expect(P.weekdayOf(D0)).toBe(3);
  });
  it("đơn chỉ biết ngày chiếm cả ngày; đơn có giờ chỉ chiếm khi chồng khung", () => {
    const w = P.slotWindow(D0, "21:00", "09:00");
    expect(P.bookingCoversSlot({ roomId: "x", checkIn: D0, checkOut: "2027-03-11" }, D0, w)).toBe(true);
    expect(P.bookingCoversSlot({ roomId: "x", checkIn: D0, checkOut: D0, checkInAt: at(`${D0}T10:00:00`), checkOutAt: at(`${D0}T20:00:00`) }, D0, w)).toBe(false);
  });
  it("tóm tắt mức giá", () => {
    expect(P.eventChangeText({ nightPct: 15, hourlyPct: 10 })).toBe("Giá đêm +15%. Theo giờ +10%");
    expect(P.eventChangeText({ nightPct: -7, priceNote: "T2–T5 −7%" })).toBe("T2–T5 −7%");
    expect(P.rangeText("2027-02-04", "2027-02-08")).toBe("04/02–08/02/2027");
  });
});

describe("quyền", () => {
  it("quản lý và admin nhập quy tắc; CSKH, giám sát chỉ xem; buồng phòng không xem", async () => {
    expect([admin, mgr, cskh, sup, cleaner].map(canEditPricing)).toEqual([true, true, false, false, false]);
    expect([admin, mgr, cskh, sup, cleaner].map(canViewPricing)).toEqual([true, true, true, true, false]);
    await expect(createPricingRule(db, sup, { kind: "HOLIDAY", name: "x", propertyIds: [], startOn: D0, endOn: D0, nightPct: 10 })).rejects.toThrow(/Quản lý/);
    expect(await listPricingRules(db, cleaner)).toEqual([]);
  });
  it("kiểm tra dữ liệu và chặn cơ sở không được giao", async () => {
    await expect(createPricingRule(db, mgr, { kind: "HOLIDAY", name: "x", propertyIds: [], startOn: D0, endOn: "2027-03-01", nightPct: 10 })).rejects.toThrow(/kết thúc/);
    await expect(createPricingRule(db, mgr, { kind: "HOLIDAY", name: "x", propertyIds: [], startOn: D0, endOn: D0 })).rejects.toThrow(/mức giá/);
    await expect(createPricingRule(db, mgr, { kind: "LAST_MINUTE", name: "x", propertyIds: [], slotStart: "25:00", slotEnd: "09:00", discountPct: 10 })).rejects.toThrow(/HH:MM/);
    await expect(createPricingRule(db, mgr, { kind: "HOLIDAY", name: "x", propertyIds: ["VP"], startOn: D0, endOn: D0, nightPct: 10 })).rejects.toThrow(/cơ sở/);
  });
  it("bộ quy tắc mặc định đã có sẵn sau migration", async () => {
    const all = await listPricingRules(db, admin);
    expect(all.find((r) => r.id === "seed-2027-tet")?.startOn).toBe("2027-02-04");
    expect(all.find((r) => r.id === "seed-lm-dem")).toMatchObject({ slotStart: "21:00", hoursBefore: 2, discountPct: 10, active: true });
  });
});

describe("phòng trống sát giờ", () => {
  it("lọc phòng chưa có đơn trong khung, bỏ đơn hủy và phòng đã đóng", async () => {
    const list = await emptyRoomsForSlot(db, D0, "21:00", "09:00");
    expect(list.map((p) => [p.propertyName, p.total, p.empty.map((e) => e.name)])).toEqual([
      ["Khương Trung", 2, ["K102"]],
      ["Vạn Phúc", 1, ["V101"]],
    ]);
    const day = await emptyRoomsForSlot(db, D0, "10:00", "20:00", ["VP"]);
    expect(day[0].empty).toEqual([]);
  });

  it("báo một lần trong 2 giờ trước khung, chưa có CSKH thì gửi quản lý", async () => {
    await db.update(schema.pricingRules).set({ active: false }); // chỉ giữ quy tắc của test này
    const r = await createPricingRule(db, mgr, { kind: "LAST_MINUTE", name: "Qua đêm", propertyIds: ["KT"], slotLabel: "Qua đêm", slotStart: "21:00", slotEnd: "09:00", hoursBefore: 2, discountPct: 10, floorPrice: 249 });
    expect((await runPricingAlerts(db, at(`${D0}T18:55:00`), null)).lastMinuteNotices).toBe(0);
    expect((await runPricingAlerts(db, at(`${D0}T19:00:00`), null)).lastMinuteNotices).toBe(1);
    expect((await runPricingAlerts(db, at(`${D0}T19:05:00`), null)).lastMinuteNotices).toBe(0);
    expect((await runPricingAlerts(db, at(`${D0}T21:00:00`), null)).lastMinuteNotices).toBe(0);
    const [n] = await db.select().from(schema.notifications).where(eq(schema.notifications.key, `pricing:lm:${r.id}:${D0}`));
    expect(n.userId).toBe("m");
    expect(n.body).toContain("Khương Trung 1/2 (K102)");
    expect(n.body).toContain("không dưới 249k");
    await deletePricingRule(db, mgr, r.id);
  });
});

describe("nhắc tăng giá OTA", () => {
  it("báo hotline đúng 14 ngày trước, nhắc lại 1 ngày trước nếu chưa bấm đã tăng giá", async () => {
    await db.insert(schema.users).values({ id: cskh.id, name: cskh.name, role: "MANAGER", position: "CSKH", passwordHash: "x" });
    expect(await hotlineRecipients(db, ["KT"])).toEqual(["k"]); // CSKH chưa giao cơ sở nào = trực mọi cơ sở
    const r = await createPricingRule(db, mgr, { kind: "HOLIDAY", name: "Quốc khánh", propertyIds: [], startOn: "2027-09-01", endOn: "2027-09-02", nightPct: 10, hourlyPct: 10 });
    expect((await runPricingAlerts(db, at("2027-08-17T09:00:00"), null)).eventNotices).toBe(0);
    expect((await runPricingAlerts(db, at("2027-08-18T07:00:00"), null)).eventNotices).toBe(0); // trước 8h sáng
    expect((await runPricingAlerts(db, at("2027-08-18T08:00:00"), null)).eventNotices).toBe(1);
    expect((await runPricingAlerts(db, at("2027-08-20T08:00:00"), null)).eventNotices).toBe(0);
    expect((await runPricingAlerts(db, at("2027-08-31T09:00:00"), null)).eventReminders).toBe(1);
    const sent = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, "k"), like(schema.notifications.key, `pricing:%${r.id}%`)));
    expect(sent.map((x) => x.title)).toEqual(["Tăng giá OTA: Quốc khánh", "Chưa tăng giá OTA: Quốc khánh"]);
    expect(sent[0].body).toContain("Còn 14 ngày");

    await markOtaDone(db, cskh, r.id);
    const [done] = await db.select().from(schema.pricingRules).where(eq(schema.pricingRules.id, r.id));
    expect(done.otaDoneBy).toBe("k");
    // Đổi ngày dịp thì báo lại theo lịch mới
    await updatePricingRule(db, mgr, r.id, { kind: "HOLIDAY", name: "Quốc khánh", propertyIds: [], startOn: "2027-09-02", endOn: "2027-09-03", nightPct: 10, hourlyPct: 10 });
    const [moved] = await db.select().from(schema.pricingRules).where(eq(schema.pricingRules.id, r.id));
    expect([moved.notifiedAt, moved.otaDoneAt]).toEqual([null, null]);
    await expect(markOtaDone(db, cleaner, r.id)).rejects.toThrow();
  });
});

describe("việc giá của hotline (tab Công việc CSKH)", () => {
  const toan: SessionUser = { id: "k2", name: "Toàn", role: "MANAGER", position: "CSKH" };
  it("khung sát giờ hiện từ giờ báo tới hết khung, xác nhận theo từng cơ sở và từng ngày", async () => {
    await db.update(schema.pricingRules).set({ active: false });
    await db.insert(schema.users).values({ id: "k2", name: "Toàn", role: "MANAGER", position: "CSKH", passwordHash: "x" });
    await db.insert(schema.userPropertyAccess).values(["KT", "VP"].map((propertyId) => ({ userId: "k2", propertyId })));
    const r = await createPricingRule(db, admin, { kind: "LAST_MINUTE", name: "Qua đêm", propertyIds: [], slotStart: "21:00", slotEnd: "09:00", hoursBefore: 2, discountPct: 10, floorPrice: 249 });
    const early = await priceDuties(db, toan, at(`${D0}T10:00:00`));
    expect(early.slots).toEqual([]);
    expect(early.later).toHaveLength(1);
    const t = at(`${D0}T19:30:00`);
    const a = await priceDuties(db, toan, t);
    expect(a.slots[0].rows.map((x) => [x.propertyId, x.empty, x.done])).toEqual([["KT", ["K102"], null], ["VP", ["V101"], null]]);
    expect(a.pending).toBe(2);
    await markSlotDone(db, toan, r.id, D0, ["KT"], true, t);
    await markSlotDone(db, toan, r.id, D0, ["KT"], true, t); // bấm hai lần không lỗi
    // Qua nửa đêm vẫn là khung của ngày D0; hết khung thì tự hết việc
    const b = await priceDuties(db, toan, at("2027-03-11T01:00:00"));
    expect(b.pending).toBe(1);
    expect(b.slots[0]).toMatchObject({ date: D0, pending: 1 });
    expect(b.slots[0].rows[0].done).toMatchObject({ by: "Toàn" });
    await markSlotDone(db, toan, r.id, D0, ["KT"], false, t);
    expect((await priceDuties(db, toan, t)).pending).toBe(2);
    expect((await priceDuties(db, toan, at("2027-03-11T09:00:00"))).slots).toEqual([]);
    await expect(markSlotDone(db, toan, r.id, D0, ["KT"], true, at("2027-03-11T09:00:00"))).rejects.toThrow(/đã qua/);
    await expect(markSlotDone(db, mgr, r.id, D0, ["VP"], true, t)).rejects.toThrow(); // cơ sở không được giao
    await expect(markSlotDone(db, cleaner, r.id, D0, ["KT"], true, t)).rejects.toThrow();
    await db.delete(schema.userPropertyAccess).where(eq(schema.userPropertyAccess.userId, "k2"));
    await db.insert(schema.userPropertyAccess).values({ userId: "k2", propertyId: "KT" });
    await deletePricingRule(db, admin, r.id);
  });

  it("dịp lễ tới ngày báo thì thành việc, xác nhận thì chuyển sang đã đổi; CSKH bấm thông báo mở tab Công việc", async () => {
    const r = await createPricingRule(db, admin, { kind: "HOLIDAY", name: "Lễ thử", propertyIds: [], startOn: "2028-01-20", endOn: "2028-01-21", nightPct: 10 });
    expect((await priceDuties(db, toan, at("2028-01-05T09:00:00"))).pending).toBe(0);
    const t = at("2028-01-06T09:00:00");
    expect((await priceDuties(db, toan, t)).events.map((e) => e.id)).toEqual([r.id]);
    await runPricingAlerts(db, t, null);
    const [n] = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, "k2"), like(schema.notifications.key, `pricing:event:${r.id}%`)));
    expect(n.url).toBe("/tasks");
    await markOtaDone(db, toan, r.id);
    const d = await priceDuties(db, toan, t);
    expect([d.pending, d.eventsDone[0].doneByName]).toEqual([0, "Toàn"]);
  });

  it("giờ bắt đầu ca đang trực", () => {
    expect(cskhShiftStart(at(`${D0}T09:00:00`))).toEqual(at(`${D0}T08:00:00`));
    expect(cskhShiftStart(at(`${D0}T23:00:00`))).toEqual(at(`${D0}T17:00:00`));
    expect(cskhShiftStart(at("2027-03-11T03:00:00"))).toEqual(at(`${D0}T17:00:00`));
  });
});
