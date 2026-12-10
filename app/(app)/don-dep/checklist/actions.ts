"use server";
// Sửa mẫu checklist dọn phòng. Kiểm tra quyền nằm trong lib/services/checklists.ts.
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { action, requireUser } from "@/lib/server";
import { uploadPhoto } from "@/lib/storage";
import { addStep, createOwnTemplate, deleteOwnTemplate, isChecklistType, moveStep, removeStep, SAMPLE_FOLDER, updateStep, type ChecklistType } from "@/lib/services/checklists";

type State = { ok: boolean; error?: string; info?: string } | null;
const scope = (f: FormData) => String(f.get("propertyId") || "") || null;
/** Loại checklist đang sửa: dọn phòng (mặc định) hoặc một khu công việc chung. */
const kind = (f: FormData): ChecklistType => { const t = f.get("type"); return isChecklistType(t) ? t : "CLEANING"; };
const file = (f: FormData, name: string) => {
  const v = f.get(name);
  return v instanceof File && v.size > 0 ? v : null;
};
const refresh = () => {
  revalidatePath("/don-dep", "layout");
  revalidatePath("/tasks");
};
const applied = (n: number, t: ChecklistType) => (n ? `Đã lưu, cập nhật ${n} ${t === "CLEANING" ? "phòng" : "khu"} chưa bắt đầu làm` : "Đã lưu");

async function fields(f: FormData) {
  const photo = file(f, "sample");
  return {
    item: String(f.get("item") ?? ""),
    hint: String(f.get("hint") ?? ""),
    needPhoto: f.get("needPhoto") === "1",
    allowVideo: f.get("allowVideo") === "1",
    sample: photo ? await uploadPhoto(photo, SAMPLE_FOLDER) : f.get("removeSample") === "1" ? null : undefined,
  };
}

export async function addStepAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  let n = 0;
  const r = await action(async () => { const v = await fields(f); n = await addStep(getDb(), user, scope(f), { ...v, sample: v.sample ?? null }, kind(f)); });
  refresh();
  return r.ok ? { ok: true, info: applied(n, kind(f)) } : r;
}

export async function updateStepAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  let n = 0;
  const r = await action(async () => { n = await updateStep(getDb(), user, scope(f), String(f.get("stepId")), await fields(f), kind(f)); });
  refresh();
  return r.ok ? { ok: true, info: applied(n, kind(f)) } : r;
}

export async function removeStepAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(() => removeStep(getDb(), user, scope(f), String(f.get("stepId")), kind(f)));
  refresh();
  return r;
}

export async function moveStepAction(f: FormData) {
  const user = await requireUser();
  await moveStep(getDb(), user, scope(f), String(f.get("stepId")), f.get("dir") === "up" ? -1 : 1, kind(f));
  refresh();
}

export async function createOwnAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(() => createOwnTemplate(getDb(), user, String(f.get("propertyId")), kind(f)));
  refresh();
  return r;
}

export async function deleteOwnAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(() => deleteOwnTemplate(getDb(), user, String(f.get("propertyId")), kind(f)));
  refresh();
  return r;
}
