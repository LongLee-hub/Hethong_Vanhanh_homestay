// "Chụp liền" ảnh checklist dọn phòng: thứ tự chụp, mục tiếp theo, tên tệp theo mục, lưu cả lượt một lần.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { CLEANING_CHECKLIST, createTask } from "../lib/services/tasks";
import { assertCanAttachPhoto, assertCanQuickReport, cleaningDailyReport, completeCleaning, quickCompleteCleaning, setChecklistPhotos, startCleaning, toggleChecklistItem } from "../lib/services/cleaning";
import { firstSlot, nextSlot, shotFileLabel, shotPlan, slugVN } from "../lib/checklist-shoot";
import { BUCKET, isDirectPhotoPath } from "../lib/storage";
import * as D from "../lib/domain";

const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("thứ tự chụp liền", () => {
  const list = [
    { item: "A", needPhoto: true },
    { item: "B" },
    { item: "C", needPhoto: true, photo: "x.jpg" },
    { item: "D", needPhoto: true, hint: "chụp thẳng" },
  ];

  it("chỉ lấy mục cần ảnh, giữ vị trí trong checklist, đánh số 1..N", () => {
    expect(shotPlan(list)).toEqual([
      { index: 0, order: 1, item: "A", hint: null, taken: false },
      { index: 2, order: 2, item: "C", hint: null, taken: true },
      { index: 3, order: 3, item: "D", hint: "chụp thẳng", taken: false },
    ]);
  });

  it("mở khung ở mục đầu còn thiếu ảnh; đủ hết thì về mục đầu", () => {
    expect(firstSlot(shotPlan([{ item: "A", needPhoto: true, photo: "a" }, { item: "B", needPhoto: true }]))).toBe(1);
    expect(firstSlot(shotPlan([{ item: "A", needPhoto: true, photo: "a" }]))).toBe(0);
  });

  it("chụp xong tự sang mục sau chưa có ảnh, bỏ qua mục đã có ảnh, hết thì null", () => {
    const plan = shotPlan(list);
    expect(nextSlot(plan, new Set([0]), 0)).toBe(2); // mục C đã có ảnh cũ → sang D
    expect(nextSlot(plan, new Set([0, 3]), 2)).toBeNull();
    // Chụp lại mục cuối khi mục đầu còn thiếu: vòng về mục đầu
    expect(nextSlot(plan, new Set([3]), 2)).toBe(0);
  });

  it("13 mục cần ảnh: đi lần lượt 1→13 rồi sang màn xem lại", () => {
    const plan = shotPlan(Array.from({ length: 16 }, (_, i) => ({ item: `Mục ${i}`, needPhoto: i % 5 !== 4 })));
    expect(plan).toHaveLength(13);
    const shot = new Set<number>();
    const seen: number[] = [];
    for (let cur: number | null = firstSlot(plan); cur !== null; cur = nextSlot(plan, shot, cur)) {
      seen.push(plan[cur].order);
      shot.add(plan[cur].index);
    }
    expect(seen).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
  });
});

describe("tên tệp theo mục", () => {
  it("bỏ dấu tiếng Việt, đ → d, chỉ a-z0-9 và gạch nối, tối đa 40 ký tự", () => {
    expect(slugVN("Lòng bồn cầu: sạch, không ố vàng")).toBe("long-bon-cau-sach-khong-o-vang");
    expect(slugVN("Điều hòa: bật · điều khiển có pin")).toBe("dieu-hoa-bat-dieu-khien-co-pin");
    expect(slugVN("Vỏ chăn-ga-gối thay mới: không vết bẩn, không tóc, không hôi, nhăn dưới 40%").length).toBeLessThanOrEqual(40);
    expect(slugVN("Vỏ chăn-ga-gối thay mới: không vết bẩn, không tóc")).not.toMatch(/-$/);
  });
  it("có số thứ tự 2 chữ số để tệp xếp đúng thứ tự", () => {
    expect(shotFileLabel(3, "Lòng bồn cầu")).toBe("m03-long-bon-cau");
    expect(shotFileLabel(12, "???")).toBe("m12");
  });
  it("đường dẫn có tên mục vẫn được nhận; tên lạ thì không", () => {
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}-m03-long-bon-cau.jpg`, "cleaning")).toBe(true);
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}-m03.jpg`, "cleaning")).toBe(true);
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}-x03.jpg`, "cleaning")).toBe(false);
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}-m03-Bon.jpg`, "cleaning")).toBe(false);
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}-m03-../x.jpg`, "cleaning")).toBe(false);
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}-m03-a/b.jpg`, "cleaning")).toBe(false);
  });
});

describe("lưu cả lượt ảnh vào checklist", () => {
  let db: DB;
  const mgr: SessionUser = { id: "m", name: "Quản lý", role: "MANAGER" };
  const hk: SessionUser = { id: "hk", name: "Duyên", role: "HOUSEKEEPER" };
  const other: SessionUser = { id: "o", name: "Khác", role: "HOUSEKEEPER" };
  const today = D.todayVN();
  const due = new Date(`${today}T12:00:00+07:00`);
  const p = (i: number) => `${BUCKET}/cleaning/${today}/${uuid}-m${String(i).padStart(2, "0")}.jpg`;

  beforeAll(async () => {
    const pg = new PGlite();
    for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
      for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
    }
    db = drizzle(pg, { schema }) as unknown as DB;
    await db.insert(schema.users).values([
      { id: mgr.id, name: mgr.name, role: "MANAGER", passwordHash: "x" },
      { id: hk.id, name: hk.name, role: "HOUSEKEEPER", passwordHash: "x" },
      { id: other.id, name: other.name, role: "HOUSEKEEPER", passwordHash: "x" },
    ]);
    await db.insert(schema.investors).values({ id: "inv", name: "NĐT" });
    await db.insert(schema.properties).values([{ id: "KT", investorId: "inv", name: "Khương Trung" }, { id: "LT", investorId: "inv", name: "Lạc Trung" }]);
    await db.insert(schema.rooms).values({ id: "P203", propertyId: "KT", name: "P203", openedOn: "2026-01-01" });
    await db.insert(schema.userPropertyAccess).values([{ userId: mgr.id, propertyId: "KT" }, { userId: hk.id, propertyId: "KT" }, { userId: other.id, propertyId: "LT" }]);
  });

  const newTask = async () => (await createTask(db, mgr, { propertyId: "KT", roomId: "P203", type: "CLEANING", title: "Dọn P203", assigneeId: hk.id, dueAt: due, recurrenceRule: null })).id;
  const results = async (id: string) =>
    (await db.select().from(schema.checklistResults).where(eq(schema.checklistResults.taskId, id)))[0].results as { item: string; done: boolean; needPhoto?: boolean; photo?: string }[];

  it("gắn mọi ảnh của lượt chụp trong một lần, tick các mục đó, rồi hoàn thành được phòng", async () => {
    const id = await newTask();
    await startCleaning(db, hk, id);
    const plan = shotPlan(await results(id));
    expect(plan).toHaveLength(CLEANING_CHECKLIST.filter((c) => c.needPhoto).length);
    await setChecklistPhotos(db, hk, id, plan.map((s) => ({ index: s.index, url: p(s.order) })));
    const after = await results(id);
    for (const s of plan) expect(after[s.index]).toMatchObject({ photo: p(s.order), done: true });
    const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, id));
    expect(t.photoUrls).toHaveLength(plan.length);
    for (let i = 0; i < after.length; i++) if (!after[i].needPhoto) await toggleChecklistItem(db, hk, id, i, true);
    await completeCleaning(db, hk, id);
  });

  it("báo cáo nhanh: 1 ảnh toàn cảnh hoàn thành phòng, Daily report không báo thiếu ảnh", async () => {
    const id = await newTask();
    await expect(completeCleaning(db, hk, id)).rejects.toThrow(/Còn thiếu/);
    await expect(assertCanQuickReport(db, other, id)).rejects.toThrow();
    await expect(quickCompleteCleaning(db, hk, id, `${BUCKET}/cleaning-videos/x.mp4`)).rejects.toThrow(/không nhận video/);
    const url = `${BUCKET}/cleaning/2026-12-14/${uuid}-m00-bao-cao-nhanh-toan-canh.jpg`;
    expect(isDirectPhotoPath(url, "cleaning")).toBe(true);
    await expect(assertCanQuickReport(db, hk, id)).rejects.toThrow(/Bắt đầu dọn phòng/);
    await expect(quickCompleteCleaning(db, hk, id, url)).rejects.toThrow(/Bắt đầu dọn phòng/);
    await startCleaning(db, hk, id);
    await quickCompleteCleaning(db, hk, id, url);
    const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, id));
    expect(t).toMatchObject({ status: "DONE", quickPhotoUrl: url, completedById: hk.id });
    expect(t.photoUrls).toContain(url);
    expect(t.startedAt).not.toBeNull();
    expect(t.completedAt!.getTime()).toBeGreaterThanOrEqual(t.startedAt!.getTime());
    await expect(quickCompleteCleaning(db, hk, id, url)).rejects.toThrow(/đã đóng/);
    const r = await cleaningDailyReport(db, mgr, D.todayVN(t.completedAt!), { propertyId: "KT" }, t.completedAt!);
    const card = r.photoCards.find((c) => c.taskId === id);
    expect(card).toMatchObject({ quickPhoto: url, missing: false });
    expect(r.alerts.some((x) => x.kind === "missing" && x.href === `/don-dep/${id}`)).toBe(false);
  });

  it("một mục sai thì không gắn ảnh nào (không lưu nửa lượt)", async () => {
    const id = await newTask();
    await expect(setChecklistPhotos(db, hk, id, [{ index: 0, url: p(1) }, { index: 99, url: p(2) }])).rejects.toThrow(/Không có mục này/);
    await expect(setChecklistPhotos(db, hk, id, [{ index: 0, url: `${BUCKET}/cleaning-videos/x.mp4` }])).rejects.toThrow(/chỉ nhận ảnh/);
    await expect(setChecklistPhotos(db, hk, id, [])).rejects.toThrow(/Chưa có ảnh/);
    expect((await results(id)).some((c) => c.photo || c.done)).toBe(false);
  });

  it("người không làm cơ sở này không gắn được; việc đã đóng không gắn được", async () => {
    const id = await newTask();
    await expect(setChecklistPhotos(db, other, id, [{ index: 0, url: p(1) }])).rejects.toThrow();
    await db.update(schema.tasks).set({ status: "DONE" }).where(eq(schema.tasks.id, id));
    await expect(setChecklistPhotos(db, hk, id, [{ index: 0, url: p(1) }])).rejects.toThrow(/đã đóng/);
  });

  it("cấp link tải ảnh trả tên mục và thứ tự trong các mục cần ảnh (đặt tên tệp)", async () => {
    const id = await newTask();
    const list = await results(id);
    const plan = shotPlan(list);
    const third = plan[2];
    expect(await assertCanAttachPhoto(db, hk, id, third.index)).toEqual({ item: third.item, order: 3 });
  });
});
