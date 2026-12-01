// Công việc chung của buồng phòng: khu vực chung, giặt sấy, kho amenities. Checklist theo mẫu sửa được,
// tick, chụp ảnh bắt buộc, hoàn thành, phân quyền, quyền xem ảnh.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { AREA_CHECKLIST } from "../lib/services/areas";
import { addStep, effectiveTemplate } from "../lib/services/checklists";
import { areaCheck, areaChecksFor, completeArea, setAreaPhoto, toggleAreaItem } from "../lib/services/area-checks";
import { canViewPhoto } from "../lib/services/photos";

let db: DB;
const admin: SessionUser = { id: "a", name: "Admin", role: "ADMIN" };
const hk: SessionUser = { id: "h", name: "Hương", role: "HOUSEKEEPER" };
const other: SessionUser = { id: "o", name: "Lan", role: "HOUSEKEEPER" };

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  await db.insert(schema.users).values([
    { id: admin.id, name: admin.name, role: "ADMIN", passwordHash: "x" },
    { id: hk.id, name: hk.name, role: "HOUSEKEEPER", passwordHash: "x" },
    { id: other.id, name: other.name, role: "HOUSEKEEPER", passwordHash: "x" },
  ]);
  await db.insert(schema.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(schema.properties).values([{ id: "KT", investorId: "inv", name: "Khương Trung" }, { id: "LT", investorId: "inv", name: "Lạc Trung" }]);
  await db.insert(schema.userPropertyAccess).values([{ userId: hk.id, propertyId: "KT" }, { userId: other.id, propertyId: "LT" }]);
});

describe("Công việc chung", () => {
  it("chưa ai làm: ba khu đều Chưa làm, checklist lấy từ mẫu có sẵn", async () => {
    const all = await areaChecksFor(db, hk, "KT");
    expect(all.map((a) => [a.area, a.state])).toEqual([["COMMON", "todo"], ["LAUNDRY", "todo"], ["AMENITY", "todo"]]);
    expect(all[1].checklist.map((c) => c.item)).toEqual(AREA_CHECKLIST.LAUNDRY.map((c) => c.item));
    expect(all[0].id).toBeNull();
  });

  it("nhân viên cơ sở khác không xem, không tick được", async () => {
    await expect(areaChecksFor(db, other, "KT")).rejects.toMatchObject({ status: 404 });
    await expect(toggleAreaItem(db, other, "KT", "COMMON", 0, true)).rejects.toMatchObject({ status: 404 });
  });

  it("tick mục đầu tiên thì khu chuyển sang Đang làm; thiếu ảnh bắt buộc chưa hoàn thành được", async () => {
    await toggleAreaItem(db, hk, "KT", "COMMON", 1, true);
    const { check } = await areaCheck(db, hk, "KT", "COMMON");
    expect(check.state).toBe("doing");
    expect(check.ticks).toBe(1);
    expect(check.blocker).toMatch(/ảnh bắt buộc/);
    await expect(completeArea(db, hk, "KT", "COMMON")).rejects.toMatchObject({ status: 400 });
  });

  it("chụp đủ ảnh, tick đủ thì hoàn thành; người khác thấy ảnh cùng quyền với cơ sở", async () => {
    const items = AREA_CHECKLIST.COMMON;
    for (let i = 0; i < items.length; i++) {
      if (items[i].needPhoto) await setAreaPhoto(db, hk, "KT", "COMMON", i, `loci-photos/area-checks/${i}.jpg`);
      else await toggleAreaItem(db, hk, "KT", "COMMON", i, true);
    }
    await completeArea(db, hk, "KT", "COMMON");
    const all = await areaChecksFor(db, hk, "KT");
    expect(all[0].state).toBe("done");
    expect(all[0].completedBy).toBe("Hương");
    await expect(toggleAreaItem(db, hk, "KT", "COMMON", 0, false)).rejects.toThrow(/đã hoàn thành/);
    expect(await canViewPhoto(db, hk, "loci-photos/area-checks/0.jpg")).toBe(true);
    expect(await canViewPhoto(db, other, "loci-photos/area-checks/0.jpg")).toBe(false);
  });

  it("khu không có mục bắt buộc ảnh: tick đủ là hoàn thành được", async () => {
    await addStep(db, admin, null, { item: "Tưới cây", needPhoto: false }, "AREA_AMENITY");
    const tpl = await effectiveTemplate(db, "KT", "AREA_AMENITY");
    expect(tpl.steps.at(-1)?.item).toBe("Tưới cây");
    const { check } = await areaCheck(db, hk, "KT", "AMENITY");
    expect(check.checklist.at(-1)?.item).toBe("Tưới cây");
  });

  it("sửa mẫu dọn phòng không đụng mẫu công việc chung", async () => {
    await addStep(db, admin, null, { item: "Kiểm tra rèm", needPhoto: false });
    expect((await effectiveTemplate(db, "KT", "AREA_LAUNDRY")).steps.map((s) => s.item)).toEqual(AREA_CHECKLIST.LAUNDRY.map((c) => c.item));
  });
});
