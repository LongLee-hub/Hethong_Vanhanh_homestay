// Công việc chung của buồng phòng mỗi ngày: checklist khu vực chung, khu giặt sấy, kho amenities.
// Mỗi (cơ sở, ngày, khu) có một checklist. Chưa ai làm thì hiện theo mẫu đang áp dụng; tick hoặc chụp mục đầu tiên
// thì lưu một bản chép của mẫu vào area_checks để sau này sửa mẫu không làm lệch việc đang làm dở.
import { and, eq, inArray } from "drizzle-orm";
import * as D from "../domain";
import type { DB } from "../db";
import { areaChecks, properties, users } from "../db/schema";
import { assertPropertyAccess, badRequest, can, notFound, requirePermission, type SessionUser } from "../auth/access";
import { completionBlocker, type ChecklistItem } from "./tasks";
import { effectiveTemplate, stepsToChecklist } from "./checklists";
import { workablePropertyIds } from "./cleaning";
import { AREA_INFO, AREAS, areaTemplateType, isArea, type Area } from "./areas";

export type AreaState = "todo" | "doing" | "done";
export const AREA_STATE_LABEL: Record<AreaState, string> = { todo: "Chưa làm", doing: "Đang làm", done: "Đã xong" };

export interface AreaCheckView {
  area: Area;
  name: string;
  scope: string;
  slug: string;
  /** null = hôm nay chưa ai bắt đầu (checklist lấy từ mẫu). */
  id: string | null;
  checklist: ChecklistItem[];
  state: AreaState;
  ticks: number;
  total: number;
  photos: number;
  photoNeed: number;
  completedAt: Date | null;
  completedBy: string | null;
  blocker: string | null;
}

/** Người làm việc dọn phòng ở cơ sở này hôm nay (được giao hoặc đang có ca), hoặc quản lý cơ sở. */
async function assertCanWork(db: DB, user: SessionUser, propertyId: string) {
  requirePermission(user, "workTask");
  if (can(user, "assignTask")) return assertPropertyAccess(db, user, propertyId);
  if (!(await workablePropertyIds(db, user)).includes(propertyId)) throw notFound("Không tìm thấy cơ sở");
}

function view(area: Area, row: typeof areaChecks.$inferSelect | undefined, template: ChecklistItem[], names: Map<string, string>): AreaCheckView {
  const checklist = row ? (row.results as ChecklistItem[]) : template;
  const need = checklist.filter((c) => c.needPhoto);
  const ticks = checklist.filter((c) => c.done).length;
  const state: AreaState = row?.completedAt ? "done" : ticks || checklist.some((c) => c.photo) ? "doing" : "todo";
  return {
    area, ...AREA_INFO[area], id: row?.id ?? null, checklist, state,
    ticks, total: checklist.length, photos: need.filter((c) => c.photo).length, photoNeed: need.length,
    completedAt: row?.completedAt ?? null, completedBy: row?.completedById ? names.get(row.completedById) ?? null : null,
    blocker: row?.completedAt ? null : completionBlocker("AREA", row?.photoUrls ?? [], checklist),
  };
}

/** Ba khu công việc chung của một cơ sở trong ngày. */
export async function areaChecksFor(db: DB, user: SessionUser, propertyId: string, date = D.todayVN()): Promise<AreaCheckView[]> {
  await assertCanWork(db, user, propertyId);
  const rows = await db.select().from(areaChecks).where(and(eq(areaChecks.propertyId, propertyId), eq(areaChecks.date, date)));
  const by = new Map(rows.map((r) => [r.area, r]));
  const ids = rows.map((r) => r.completedById).filter((x): x is string => !!x);
  const names = new Map((ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : []).map((u) => [u.id, u.name]));
  return Promise.all(AREAS.map(async (a) => {
    const row = by.get(a);
    const tpl = row ? [] : stepsToChecklist((await effectiveTemplate(db, propertyId, areaTemplateType(a))).steps);
    return view(a, row, tpl, names);
  }));
}

/** Một khu, kèm tên cơ sở, để mở checklist. */
export async function areaCheck(db: DB, user: SessionUser, propertyId: string, area: string, date = D.todayVN()) {
  if (!isArea(area)) throw notFound("Không có khu này");
  const all = await areaChecksFor(db, user, propertyId, date);
  const [p] = await db.select({ name: properties.name }).from(properties).where(eq(properties.id, propertyId)).limit(1);
  return { propertyName: p?.name ?? "", check: all.find((c) => c.area === area)! };
}

/** Lấy (hoặc tạo từ mẫu) checklist hôm nay của khu để ghi. */
async function openRow(db: DB, user: SessionUser, propertyId: string, area: string) {
  if (!isArea(area)) throw notFound("Không có khu này");
  await assertCanWork(db, user, propertyId);
  const date = D.todayVN();
  const where = and(eq(areaChecks.propertyId, propertyId), eq(areaChecks.date, date), eq(areaChecks.area, area));
  let [row] = await db.select().from(areaChecks).where(where).limit(1);
  if (!row) {
    const results = stepsToChecklist((await effectiveTemplate(db, propertyId, areaTemplateType(area))).steps);
    await db.insert(areaChecks).values({ propertyId, date, area, results, startedById: user.id, updatedAt: new Date() }).onConflictDoNothing();
    [row] = await db.select().from(areaChecks).where(where).limit(1);
  }
  if (row.completedAt) throw badRequest("Khu này đã hoàn thành hôm nay");
  return row;
}

function at(list: ChecklistItem[], index: number) {
  if (!Number.isInteger(index) || !list[index]) throw badRequest("Không có mục này");
  return [...list];
}

export async function toggleAreaItem(db: DB, user: SessionUser, propertyId: string, area: string, index: number, done: boolean) {
  const row = await openRow(db, user, propertyId, area);
  const list = at(row.results as ChecklistItem[], index);
  list[index] = { ...list[index], done };
  await db.update(areaChecks).set({ results: list, updatedAt: new Date() }).where(eq(areaChecks.id, row.id));
}

/** Kiểm tra trước khi cấp link tải ảnh thẳng lên kho: được làm ở cơ sở này, khu chưa hoàn thành, mục có tồn tại. */
export async function assertCanAttachAreaPhoto(db: DB, user: SessionUser, propertyId: string, area: string, index: number) {
  const row = await openRow(db, user, propertyId, area);
  at(row.results as ChecklistItem[], index);
}

/** Gắn ảnh cho một mục (chụp lại thì thay ảnh); có ảnh thì tick luôn. */
export async function setAreaPhoto(db: DB, user: SessionUser, propertyId: string, area: string, index: number, url: string) {
  const row = await openRow(db, user, propertyId, area);
  const list = at(row.results as ChecklistItem[], index);
  list[index] = { ...list[index], photo: url, done: true };
  await db.update(areaChecks).set({ results: list, photoUrls: [...row.photoUrls, url], updatedAt: new Date() }).where(eq(areaChecks.id, row.id));
}

/** Hoàn thành khu: đủ tick và đủ ảnh bắt buộc. */
export async function completeArea(db: DB, user: SessionUser, propertyId: string, area: string) {
  const row = await openRow(db, user, propertyId, area);
  const blocker = completionBlocker("AREA", row.photoUrls, row.results as ChecklistItem[]);
  if (blocker) throw badRequest(blocker);
  await db.update(areaChecks).set({ completedAt: new Date(), completedById: user.id, updatedAt: new Date() }).where(eq(areaChecks.id, row.id));
}
