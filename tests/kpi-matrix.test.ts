// Bảng KPI (ma trận David Parmenter): logic thuần và số liệu thật qua PGlite.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { buildKpiMatrix, matrixSummary, median, prorate, propertyRow, type PropertySnap } from "../lib/domain/kpi-matrix";
import { kpiMatrix, markRecurred, matrixPeriod } from "../lib/services/kpi-matrix";
import { CLEANING_CHECKLIST, createTask } from "../lib/services/tasks";
import { completeCleaning, setChecklistPhoto, toggleChecklistItem } from "../lib/services/cleaning";

const snap = (o: Partial<PropertySnap> = {}): PropertySnap => ({
  id: "p", name: "Cơ sở", availableNights: 100, soldNights: 92, revenue: 100_000_000, hkCost: 9_000_000, repairCost: 2_000_000,
  reviews: [], cleanings: [], orders: 0, cancelledOrders: 0, hourlyOrders: 0, hourlyOrdersPrev: 0, issues: [], ...o,
});
const byNo = (ks: ReturnType<typeof buildKpiMatrix>, no: number) => ks.find((k) => k.no === no)!;

describe("ma trận KPI: logic thuần", () => {
  it("đủ 18 chỉ số, 5 bộ phận, chỉ số chưa có nguồn là none", () => {
    const ks = buildKpiMatrix({ props: [snap()], daysElapsed: 31, daysInMonth: 31 });
    expect(ks).toHaveLength(18);
    expect(ks.map((k) => k.no)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(ks.filter((k) => k.status === "none").map((k) => k.no)).toEqual([3, 4, 5, 8]);
    expect(matrixSummary(ks).total).toBe(18);
  });

  it("lấp đầy ≥ 90% đạt, 80–90% cần chú ý; chi phí buồng phòng 9% đạt, 11% chú ý, 13% vượt", () => {
    expect(byNo(buildKpiMatrix({ props: [snap()], daysElapsed: 30, daysInMonth: 30 }), 1)).toMatchObject({ status: "ok", value: "92%" });
    expect(byNo(buildKpiMatrix({ props: [snap({ soldNights: 85 })], daysElapsed: 30, daysInMonth: 30 }), 1).status).toBe("warn");
    expect(byNo(buildKpiMatrix({ props: [snap()], daysElapsed: 30, daysInMonth: 30 }), 2)).toMatchObject({ status: "ok", value: "9%" });
    expect(byNo(buildKpiMatrix({ props: [snap({ hkCost: 11_000_000 })], daysElapsed: 30, daysInMonth: 30 }), 2).status).toBe("warn");
    expect(byNo(buildKpiMatrix({ props: [snap({ hkCost: 13_000_000 })], daysElapsed: 30, daysInMonth: 30 }), 2).status).toBe("bad");
  });

  it("chỉ tiêu review quy theo ngày đã qua; có review dưới 3★ là vượt ngưỡng", () => {
    expect(prorate(5, 10, 31)).toBe(2);
    expect(prorate(50, 31, 31)).toBe(50);
    const clean5 = { overall: 5, cleanliness: 5 };
    const ok = buildKpiMatrix({ props: [snap({ reviews: [clean5, clean5] })], daysElapsed: 10, daysInMonth: 31 });
    expect(byNo(ok, 6)).toMatchObject({ status: "ok", value: "1/1 cơ sở" });
    const bad = buildKpiMatrix({ props: [snap({ reviews: [clean5, clean5, { overall: 2, cleanliness: 2 }] })], daysElapsed: 10, daysInMonth: 31 });
    expect(byNo(bad, 6).status).toBe("bad");
    expect(byNo(ok, 12)).toMatchObject({ value: "2 review", status: "bad" }); // cần 17 review 5★ toàn hệ thống sau 10/31 ngày
  });

  it("dọn phòng: % đủ ảnh, số phòng trễ, trung vị phút dọn", () => {
    const c = (o: Partial<PropertySnap["cleanings"][number]>) => ({ done: true, late: false, missing: false, minutes: 40, completedById: "a", ...o });
    const p = snap({ cleanings: [c({}), c({ missing: true, minutes: 50, completedById: "b" }), c({ late: true, minutes: 70 }), c({ done: false, minutes: null })] });
    const ks = buildKpiMatrix({ props: [p], daysElapsed: 30, daysInMonth: 30 });
    expect(byNo(ks, 7)).toMatchObject({ value: "66,7%", status: "bad" });
    expect(byNo(ks, 9)).toMatchObject({ value: "1 phòng", status: "warn" });
    expect(byNo(ks, 10)).toMatchObject({ value: "1/2 nhân viên" });
    expect(byNo(ks, 11)).toMatchObject({ value: "50 phút", status: "warn" });
    expect(median([40, 50, 70])).toBe(50);
    expect(propertyRow(p, 30, 30)).toMatchObject({ checklistPct: 66.7, late: 1, cleanMinutes: 50 });
  });

  it("combo giờ so cùng kỳ tháng trước; sự cố tái phát và sự cố thiết bị mở quá 45 phút", () => {
    const now = new Date("2026-12-04T10:00:00+07:00");
    const ks = buildKpiMatrix({
      now, daysElapsed: 4, daysInMonth: 31,
      props: [snap({
        hourlyOrders: 11, hourlyOrdersPrev: 10,
        issues: [
          { category: "BROKEN", reportedAt: new Date("2026-12-03T09:00:00+07:00"), resolvedAt: new Date("2026-12-03T09:30:00+07:00"), recurred: true },
          { category: "BROKEN", reportedAt: new Date("2026-12-04T09:00:00+07:00"), resolvedAt: null, recurred: false },
          { category: "KEY", reportedAt: new Date("2026-12-02T20:00:00+07:00"), resolvedAt: new Date("2026-12-02T20:10:00+07:00"), recurred: false },
        ],
      })],
    });
    expect(byNo(ks, 14)).toMatchObject({ value: "+10%", status: "ok" });
    expect(byNo(ks, 15)).toMatchObject({ value: "10 phút", status: "ok" });
    expect(byNo(ks, 16)).toMatchObject({ value: "50%", status: "bad" });
    expect(byNo(ks, 18)).toMatchObject({ value: "30 phút", status: "bad" });
  });

  it("kỳ tính: tháng đang chạy đến hôm nay, so cùng số ngày tháng trước", () => {
    expect(matrixPeriod("2026-12", "2026-12-04")).toMatchObject({ from: "2026-12-01", to: "2026-12-04", daysElapsed: 4, prevFrom: "2026-11-01", prevTo: "2026-11-04" });
    expect(matrixPeriod("2026-11", "2026-12-04")).toMatchObject({ to: "2026-11-30", daysElapsed: 30, prevTo: "2026-10-30" });
    expect(matrixPeriod("2027-01", "2026-12-04").daysElapsed).toBe(0);
  });

  it("tái phát: cùng phòng, cùng loại, báo lại trong 30 ngày sau khi đóng", () => {
    const d = (s: string) => new Date(`${s}T10:00:00+07:00`);
    const m = markRecurred([
      { id: "a", propertyId: "KT", roomId: "R1", category: "BROKEN", reportedAt: d("2026-11-01"), resolvedAt: d("2026-11-02") },
      { id: "b", propertyId: "KT", roomId: "R1", category: "BROKEN", reportedAt: d("2026-11-20"), resolvedAt: null },
      { id: "c", propertyId: "KT", roomId: "R2", category: "BROKEN", reportedAt: d("2026-11-01"), resolvedAt: d("2026-11-02") },
      { id: "e", propertyId: "KT", roomId: "R2", category: "KEY", reportedAt: d("2026-11-05"), resolvedAt: d("2026-11-05") },
    ]);
    expect([...m]).toEqual([["a", true], ["b", false], ["c", false], ["e", false]]);
  });
});

describe("ma trận KPI: số liệu thật", () => {
  let db: DB;
  const admin: SessionUser = { id: "ad", name: "Admin", role: "ADMIN" };
  const mgr: SessionUser = { id: "m", name: "Quản lý", role: "MANAGER" };
  const hk: SessionUser = { id: "hk", name: "Buồng phòng", role: "HOUSEKEEPER" };
  const inv: SessionUser = { id: "inv-u", name: "NĐT", role: "INVESTOR" };
  const now = new Date("2026-12-04T15:00:00+07:00");

  beforeAll(async () => {
    const pg = new PGlite();
    for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
      for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
    }
    db = drizzle(pg, { schema }) as unknown as DB;
    const s = schema;
    await db.insert(s.users).values([
      { id: admin.id, name: admin.name, role: "ADMIN", passwordHash: "x" }, { id: mgr.id, name: mgr.name, role: "MANAGER", passwordHash: "x" },
      { id: hk.id, name: hk.name, role: "HOUSEKEEPER", passwordHash: "x" }, { id: inv.id, name: inv.name, role: "INVESTOR", passwordHash: "x" },
    ]);
    await db.insert(s.investors).values({ id: "inv", name: "NĐT" });
    await db.insert(s.properties).values([{ id: "KT", investorId: "inv", name: "Khương Trung" }, { id: "LT", investorId: "inv", name: "Lạc Trung" }]);
    await db.insert(s.rooms).values([
      { id: "K1", propertyId: "KT", name: "K1", openedOn: "2026-01-01" }, { id: "K2", propertyId: "KT", name: "K2", openedOn: "2026-01-01" },
      { id: "L1", propertyId: "LT", name: "L1", openedOn: "2026-01-01" },
    ]);
    await db.insert(s.userPropertyAccess).values([{ userId: mgr.id, propertyId: "KT" }, { userId: hk.id, propertyId: "KT" }]);
    await db.insert(s.bookings).values([
      { id: "b1", source: "MANUAL", propertyId: "KT", roomId: "K1", channel: "Direct", checkIn: "2026-12-01", checkOut: "2026-12-04", status: "CONFIRMED", netAmount: 3_000_000 },
      { id: "b2", source: "MANUAL", propertyId: "KT", roomId: "K2", channel: "Direct", checkIn: "2026-12-02", checkOut: "2026-12-02", status: "CONFIRMED", netAmount: 300_000, rentalType: "hourly_rental" },
      { id: "b3", source: "MANUAL", propertyId: "KT", roomId: "K2", channel: "Direct", checkIn: "2026-12-03", checkOut: "2026-12-04", status: "CANCELLED" },
    ]);
    await db.insert(s.bookingNights).values([
      ...["2026-12-01", "2026-12-02", "2026-12-03"].map((d) => ({ bookingId: "b1", propertyId: "KT", roomId: "K1", nightDate: d, netAmount: 1_000_000 })),
      { bookingId: "b2", propertyId: "KT", roomId: "K2", nightDate: "2026-12-02", netAmount: 300_000, kind: "HOURLY" as const },
    ]);
    const [cat] = await db.insert(s.expenseCategories).values([{ name: "Lương dọn dẹp", scope: "DIRECT" }, { name: "Sửa chữa", scope: "DIRECT" }]).returning();
    const rep = (await db.select().from(s.expenseCategories).where(eq(s.expenseCategories.name, "Sửa chữa")))[0];
    await db.insert(s.expenses).values([
      { propertyId: "KT", categoryId: cat.id, month: "2026-12", incurredOn: "2026-12-02", amount: 330_000, description: "Lương", createdById: admin.id },
      { propertyId: "KT", categoryId: cat.id, month: "2026-12", incurredOn: "2026-12-02", amount: 999_000, description: "Bị từ chối", createdById: admin.id, approvalStatus: "REJECTED" },
      { propertyId: "KT", categoryId: rep.id, month: "2026-12", incurredOn: "2026-12-03", amount: 500_000, description: "Sửa vòi", createdById: admin.id },
    ]);
    await db.insert(s.reviews).values([
      { propertyId: "KT", channel: "Airbnb", score: "5", cleanliness: 5, reviewDate: "2026-12-02" },
      { propertyId: "LT", channel: "Airbnb", score: "2", cleanliness: 2, reviewDate: "2026-12-02" },
    ]);
  });

  it("nhà đầu tư không xem được Bảng KPI", async () => {
    await expect(kpiMatrix(db, inv, "2026-12", { now })).rejects.toThrow();
  });

  it("dọn phòng ghi giờ bắt đầu khi tick mục đầu tiên, Bảng KPI ra phút dọn", async () => {
    const t = await createTask(db, admin, { propertyId: "KT", roomId: "K1", type: "CLEANING", title: "Dọn K1", assigneeId: hk.id, dueAt: new Date("2026-12-04T12:00:00+07:00"), recurrenceRule: null });
    const [cl] = await db.select().from(schema.checklistResults).where(eq(schema.checklistResults.taskId, t.id));
    const items = cl.results as { needPhoto?: boolean }[];
    for (let i = 0; i < items.length; i++) {
      if (items[i].needPhoto) await setChecklistPhoto(db, hk, t.id, i, `x/${i}.jpg`);
      else await toggleChecklistItem(db, hk, t.id, i, true);
    }
    const [started] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, t.id));
    expect(started.startedAt).not.toBeNull();
    expect(items.length).toBe(CLEANING_CHECKLIST.length);
    await completeCleaning(db, hk, t.id);
    // Giả lập lượt dọn 35 phút
    await db.update(schema.tasks).set({ startedAt: new Date("2026-12-04T11:00:00+07:00"), completedAt: new Date("2026-12-04T11:35:00+07:00") }).where(eq(schema.tasks.id, t.id));

    const all = await kpiMatrix(db, admin, "2026-12", { now });
    const k = (no: number) => all.kpis.find((x) => x.no === no)!;
    expect(all.daysElapsed).toBe(4);
    expect(k(1)).toMatchObject({ value: "25%", detail: "3 đêm bán / 12 đêm mở bán" });
    expect(k(2)).toMatchObject({ value: "10%", status: "ok" }); // 330k / 3,3tr, không tính khoản bị từ chối
    expect(k(6)).toMatchObject({ value: "1/2 cơ sở", status: "bad" }); // Lạc Trung có review 2★
    expect(k(7)).toMatchObject({ value: "100%", status: "ok" });
    expect(k(11)).toMatchObject({ value: "35 phút", status: "ok" });
    expect(k(13)).toMatchObject({ value: "1 đơn hủy" });
    expect(k(14)).toMatchObject({ value: "1 đơn", status: "ok" });
    expect(k(17)).toMatchObject({ value: "500k" });

    const m = await kpiMatrix(db, mgr, "2026-12", { now });
    expect(m.scope).toBe("dept");
    expect(m.properties.map((p) => p.id)).toEqual(["KT"]);
    expect(m.rows.map((r) => r.name)).toEqual(["Khương Trung"]);
    // Quản lý cơ sở: chỉ KPI giám sát buồng phòng và CSKH, không có chỉ số Ban Giám đốc (tiền)
    expect(m.kpis.map((x) => x.no)).toEqual([6, 7, 8, 9, 12, 13, 14, 15]);

    // Buồng phòng: KPI của chính mình, không có số tiền, không có bảng cơ sở
    const me = await kpiMatrix(db, hk, "2026-12", { now });
    expect(me.scope).toBe("mine");
    expect(me.rows).toEqual([]);
    expect(me.kpis.map((x) => [x.no, x.value])).toEqual([[10, "100%"], [11, "35 phút"], [9, "0 phòng"], [6, "1/1 cơ sở"]]);
    const other = await kpiMatrix(db, { id: "hk2", name: "Người khác", role: "HOUSEKEEPER" }, "2026-12", { now });
    expect(other.kpis.find((x) => x.no === 10)!.status).toBe("empty");
  });
});
