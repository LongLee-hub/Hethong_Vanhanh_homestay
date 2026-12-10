// Mẫu checklist dọn phòng sửa được trên web: thêm, bớt, sửa, xoá mục, đổi thứ tự, ảnh mẫu cho từng mục.
// Một mẫu mặc định cho mọi cơ sở (Admin hoặc Quản lý sửa). Admin hoặc Quản lý cơ sở sửa thẳng checklist của cơ sở: lần sửa đầu
// tự chép mẫu mặc định thành mẫu riêng của cơ sở rồi sửa trên bản đó, nên không ảnh hưởng cơ sở khác.
// Cùng cơ chế cho checklist công việc chung (khu vực chung, giặt sấy, kho amenities): type = "AREA_<khu>".
// Việc dọn mới lấy checklist từ mẫu lúc tạo. Sửa mẫu thì các phòng chưa bắt đầu dọn (chưa tick, chưa chụp mục nào)
// được đổi sang checklist mới; phòng đang dọn dở hoặc đã xong giữ nguyên để không mất ảnh, mất tick.
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "../db";
import { areaChecks, checklistResults, checklistTemplates, properties, tasks } from "../db/schema";
import { assertPropertyAccess, badRequest, can, notFound, requirePermission, type SessionUser } from "../auth/access";
import { CLEANING_CHECKLIST, type ChecklistItem } from "./tasks";
import { AREA_CHECKLIST, AREA_INFO, AREAS, areaTemplateType, type Area } from "./areas";
import * as D from "../domain";

/** Một mục trong mẫu. hint: hướng dẫn ngắn hiện dưới tên việc; sample: ảnh mẫu (dạng "bucket/đường-dẫn"). */
export interface ChecklistStep {
  id: string;
  item: string;
  needPhoto: boolean;
  /** Cho phép quay video thay ảnh cho mục này (chỉ checklist dọn phòng). */
  allowVideo?: boolean;
  hint?: string | null;
  sample?: string | null;
}

export const MAX_STEPS = 40;
/** Loại checklist: dọn phòng hoặc một khu của công việc chung. */
export const CHECKLIST_TYPES = ["CLEANING", ...AREAS.map(areaTemplateType)] as const;
export type ChecklistType = (typeof CHECKLIST_TYPES)[number];
export const isChecklistType = (v: unknown): v is ChecklistType => typeof v === "string" && (CHECKLIST_TYPES as readonly string[]).includes(v);
const areaOf = (type: ChecklistType): Area | null => (type === "CLEANING" ? null : (type.slice(5) as Area));
export const checklistTypeName = (type: ChecklistType) => { const a = areaOf(type); return a ? AREA_INFO[a].name : "Dọn phòng"; };
const TYPE: ChecklistType = "CLEANING";
/** Thư mục chứa ảnh mẫu. Ảnh mẫu không có thông tin riêng tư nên ai làm việc dọn phòng cũng xem được. */
export const SAMPLE_FOLDER = "checklist-samples";

const newId = () => crypto.randomUUID().slice(0, 8);

/** Mẫu có sẵn trong code, dùng khi chưa ai lưu mẫu mặc định. */
export const builtinSteps = (type: ChecklistType = TYPE): ChecklistStep[] => {
  const a = areaOf(type);
  return (a ? AREA_CHECKLIST[a] : CLEANING_CHECKLIST).map((c, i) => ({ id: `b${i + 1}`, item: c.item, needPhoto: !!c.needPhoto, ...(c.allowVideo ? { allowVideo: true } : {}), hint: c.hint ?? null, sample: null }));
};

/** Checklist cho một việc dọn mới từ các mục của mẫu. */
export const stepsToChecklist = (steps: ChecklistStep[]): ChecklistItem[] =>
  steps.map((s) => ({ item: s.item, done: false, needPhoto: s.needPhoto, ...(s.allowVideo ? { allowVideo: true } : {}), ...(s.hint ? { hint: s.hint } : {}), ...(s.sample ? { sample: s.sample } : {}) }));

async function row(db: DB, propertyId: string | null, type: ChecklistType) {
  const [r] = await db.select().from(checklistTemplates)
    .where(and(eq(checklistTemplates.type, type), propertyId ? eq(checklistTemplates.propertyId, propertyId) : isNull(checklistTemplates.propertyId)))
    .limit(1);
  return r ?? null;
}

export interface TemplateView {
  /** null = mẫu mặc định */
  propertyId: string | null;
  /** Cơ sở này có mẫu riêng (với mẫu mặc định: luôn true). */
  own: boolean;
  steps: ChecklistStep[];
  updatedAt: Date | null;
}

/** Mẫu đang áp dụng cho cơ sở (mẫu riêng nếu có, không thì mẫu mặc định). propertyId null = mẫu mặc định. */
export async function effectiveTemplate(db: DB, propertyId: string | null, type: ChecklistType = TYPE): Promise<TemplateView> {
  if (propertyId) {
    const own = await row(db, propertyId, type);
    if (own) return { propertyId, own: true, steps: own.steps as ChecklistStep[], updatedAt: own.updatedAt };
  }
  const def = await row(db, null, type);
  return { propertyId, own: !propertyId, steps: def ? (def.steps as ChecklistStep[]) : builtinSteps(type), updatedAt: def?.updatedAt ?? null };
}

/** Checklist cho việc dọn mới tạo ở cơ sở này. */
export async function cleaningChecklistFor(db: DB, propertyId: string): Promise<ChecklistItem[]> {
  return stepsToChecklist((await effectiveTemplate(db, propertyId)).steps);
}

/** Ai được sửa: mẫu mặc định: Admin hoặc Quản lý; mẫu riêng của cơ sở: Admin hoặc Quản lý được giao cơ sở đó. */
export async function assertCanEdit(db: DB, user: SessionUser, propertyId: string | null) {
  requirePermission(user, "editChecklist");
  if (!propertyId) return;
  await assertPropertyAccess(db, user, propertyId);
}

export const canEditDefault = (user: SessionUser) => can(user, "editChecklist");
export const canEditChecklist = (user: SessionUser) => can(user, "editChecklist");

function clean(steps: ChecklistStep[]): ChecklistStep[] {
  if (!steps.length) throw badRequest("Checklist cần ít nhất một mục");
  if (steps.length > MAX_STEPS) throw badRequest(`Checklist tối đa ${MAX_STEPS} mục`);
  return steps.map((s) => {
    const item = s.item.trim().replace(/\s+/g, " ").slice(0, 160);
    if (!item) throw badRequest("Nhập tên việc");
    const hint = s.hint?.trim().slice(0, 300) || null;
    return { id: s.id || newId(), item, needPhoto: !!s.needPhoto, ...(s.allowVideo ? { allowVideo: true } : {}), hint, sample: s.sample || null };
  });
}

/** Lưu mẫu rồi đổi checklist cho các phòng (hoặc khu) chưa bắt đầu làm. Trả số việc được cập nhật. */
async function save(db: DB, user: SessionUser, propertyId: string | null, raw: ChecklistStep[], type: ChecklistType): Promise<number> {
  const steps = clean(raw);
  const ex = await row(db, propertyId, type);
  const values = { steps, updatedAt: new Date(), updatedById: user.id };
  const label = `Checklist ${checklistTypeName(type).toLowerCase()}`;
  if (ex) await db.update(checklistTemplates).set(values).where(eq(checklistTemplates.id, ex.id));
  else await db.insert(checklistTemplates).values({ name: propertyId ? `${label} (riêng cơ sở)` : `${label} mặc định`, type, propertyId, ...values });
  return refreshOpen(db, propertyId, type);
}

/** Cơ sở áp dụng mẫu này: cơ sở có mẫu riêng, hoặc (mẫu mặc định) mọi cơ sở chưa có mẫu riêng. */
async function propsUsing(db: DB, propertyId: string | null, type: ChecklistType) {
  if (propertyId) return [propertyId];
  const own = new Set((await db.select({ p: checklistTemplates.propertyId }).from(checklistTemplates).where(eq(checklistTemplates.type, type))).map((r) => r.p).filter(Boolean));
  return (await db.select({ id: properties.id }).from(properties)).map((p) => p.id).filter((id) => !own.has(id));
}

const refreshOpen = (db: DB, propertyId: string | null, type: ChecklistType) =>
  type === "CLEANING" ? refreshOpenTasks(db, propertyId) : refreshOpenAreaChecks(db, propertyId, type);

/** Công việc chung hôm nay chưa bắt đầu (chưa tick, chưa có ảnh): đổi sang checklist mới của khu. */
async function refreshOpenAreaChecks(db: DB, propertyId: string | null, type: ChecklistType): Promise<number> {
  const area = areaOf(type)!;
  const propIds = await propsUsing(db, propertyId, type);
  if (!propIds.length) return 0;
  const open = await db.select().from(areaChecks)
    .where(and(eq(areaChecks.area, area), eq(areaChecks.date, D.todayVN()), isNull(areaChecks.completedAt), inArray(areaChecks.propertyId, propIds)));
  let n = 0;
  for (const c of open) {
    if (c.photoUrls.length || (c.results as ChecklistItem[]).some((r) => r.done || r.photo)) continue;
    const results = stepsToChecklist((await effectiveTemplate(db, c.propertyId, type)).steps);
    await db.update(areaChecks).set({ results }).where(eq(areaChecks.id, c.id));
    n++;
  }
  return n;
}

/** Đổi checklist của các việc dọn chưa bắt đầu (TODO, chưa tick, chưa có ảnh) theo mẫu đang áp dụng. */
export async function refreshOpenTasks(db: DB, propertyId: string | null): Promise<number> {
  const propIds = await propsUsing(db, propertyId, TYPE);
  if (!propIds.length) return 0;
  const open = await db.select({ id: tasks.id, propertyId: tasks.propertyId, photos: tasks.photoUrls }).from(tasks)
    .where(and(eq(tasks.type, "CLEANING"), eq(tasks.status, "TODO"), inArray(tasks.propertyId, propIds)));
  if (!open.length) return 0;
  const cls = new Map((await db.select().from(checklistResults).where(inArray(checklistResults.taskId, open.map((t) => t.id)))).map((c) => [c.taskId, c.results as ChecklistItem[]]));
  const byProp = new Map<string, ChecklistItem[]>();
  let n = 0;
  for (const t of open) {
    const cur = cls.get(t.id) ?? [];
    if (t.photos.length || cur.some((c) => c.done || c.photo)) continue;
    if (!byProp.has(t.propertyId)) byProp.set(t.propertyId, await cleaningChecklistFor(db, t.propertyId));
    const results = byProp.get(t.propertyId)!;
    await db.insert(checklistResults).values({ taskId: t.id, results }).onConflictDoUpdate({ target: checklistResults.taskId, set: { results } });
    n++;
  }
  return n;
}

async function editable(db: DB, user: SessionUser, propertyId: string | null, type: ChecklistType) {
  await assertCanEdit(db, user, propertyId);
  // Cơ sở đang dùng mẫu mặc định: sửa trên bản chép (giữ id mục để tìm đúng mục đang sửa), lưu thành mẫu riêng
  const t = await effectiveTemplate(db, propertyId, type);
  return t.steps.map((s) => ({ ...s }));
}

const find = (steps: ChecklistStep[], stepId: string) => {
  const i = steps.findIndex((s) => s.id === stepId);
  if (i < 0) throw notFound("Không tìm thấy mục này, tải lại trang");
  return i;
};

export async function addStep(db: DB, user: SessionUser, propertyId: string | null, s: { item: string; needPhoto: boolean; allowVideo?: boolean; hint?: string | null; sample?: string | null }, type: ChecklistType = TYPE) {
  const steps = await editable(db, user, propertyId, type);
  steps.push({ id: newId(), item: s.item, needPhoto: s.needPhoto, allowVideo: type === TYPE && !!s.allowVideo, hint: s.hint ?? null, sample: s.sample ?? null });
  return save(db, user, propertyId, steps, type);
}

/** Sửa tên, hướng dẫn, bắt buộc ảnh; sample: chuỗi = ảnh mới, null = xoá ảnh mẫu, undefined = giữ nguyên. */
export async function updateStep(db: DB, user: SessionUser, propertyId: string | null, stepId: string, s: { item: string; needPhoto: boolean; allowVideo?: boolean; hint?: string | null; sample?: string | null }, type: ChecklistType = TYPE) {
  const steps = await editable(db, user, propertyId, type);
  const i = find(steps, stepId);
  steps[i] = { ...steps[i], item: s.item, needPhoto: s.needPhoto, allowVideo: type === TYPE && !!s.allowVideo, hint: s.hint ?? null, ...(s.sample !== undefined ? { sample: s.sample } : {}) };
  return save(db, user, propertyId, steps, type);
}

export async function removeStep(db: DB, user: SessionUser, propertyId: string | null, stepId: string, type: ChecklistType = TYPE) {
  const steps = await editable(db, user, propertyId, type);
  steps.splice(find(steps, stepId), 1);
  return save(db, user, propertyId, steps, type);
}

export async function moveStep(db: DB, user: SessionUser, propertyId: string | null, stepId: string, dir: -1 | 1, type: ChecklistType = TYPE) {
  const steps = await editable(db, user, propertyId, type);
  const i = find(steps, stepId);
  const j = i + dir;
  if (j < 0 || j >= steps.length) return 0;
  [steps[i], steps[j]] = [steps[j], steps[i]];
  return save(db, user, propertyId, steps, type);
}

/** Tạo checklist riêng cho cơ sở, chép từ mẫu mặc định để sửa tiếp. */
export async function createOwnTemplate(db: DB, user: SessionUser, propertyId: string, type: ChecklistType = TYPE) {
  await assertCanEdit(db, user, propertyId);
  if (await row(db, propertyId, type)) throw badRequest("Cơ sở này đã có checklist riêng");
  const def = await effectiveTemplate(db, null, type);
  return save(db, user, propertyId, def.steps.map((s) => ({ ...s, id: newId() })), type);
}

/** Xoá checklist riêng, cơ sở quay về dùng mẫu mặc định. */
export async function deleteOwnTemplate(db: DB, user: SessionUser, propertyId: string, type: ChecklistType = TYPE) {
  await assertCanEdit(db, user, propertyId);
  const ex = await row(db, propertyId, type);
  if (!ex) return 0;
  await db.delete(checklistTemplates).where(eq(checklistTemplates.id, ex.id));
  return refreshOpen(db, propertyId, type);
}

/** Cơ sở có checklist riêng (để hiện nhãn trong danh sách). */
export async function propertiesWithOwnTemplate(db: DB, type: ChecklistType = TYPE): Promise<Set<string>> {
  const rows = await db.select({ p: checklistTemplates.propertyId }).from(checklistTemplates).where(eq(checklistTemplates.type, type));
  return new Set(rows.map((r) => r.p).filter((p): p is string => !!p));
}
