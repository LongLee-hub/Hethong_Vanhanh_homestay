"use server";
// Server action cho màn giám sát buồng phòng. Kiểm tra quyền nằm trong lib/services/supervisor.ts.
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { action, requireUser } from "@/lib/server";
import { uploadPhoto } from "@/lib/storage";
import { callCleaner, inspectRoom, warnCskh } from "@/lib/services/supervisor";
import { INSPECTION_ITEMS, type InspectionKey } from "@/lib/services/work-reports";

type State = { ok: boolean; error?: string; info?: string } | null;
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const refresh = () => {
  revalidatePath("/giam-sat", "layout");
  revalidatePath("/bao-cao-cong-viec", "layout");
  revalidatePath("/don-dep", "layout");
  revalidatePath("/cskh");
};

export async function inspectAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  let info = "";
  const r = await action(async () => {
    const photo = f.get("photo");
    const row = await inspectRoom(getDb(), user, {
      propertyId: s(f, "propertyId"), roomId: s(f, "roomId") || null, taskId: s(f, "taskId") || null,
      kind: s(f, "kind") === "SPOT" ? "SPOT" : "ACCEPT",
      scores: Object.fromEntries(INSPECTION_ITEMS.map((it) => [it.key, Number(s(f, `score_${it.key}`) || 0)])) as Record<InspectionKey, number>,
      fatal: f.getAll("fatal").map(String), note: s(f, "note"),
      photoUrl: photo instanceof File && photo.size > 0 ? await uploadPhoto(photo, "work-reports") : null,
    });
    info = `Đã lưu: ${row.total} điểm, ${row.passed ? "đạt" : "không đạt"}`;
  });
  refresh();
  return r.ok ? { ok: true, info } : r;
}

export async function callAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  let info = "";
  const r = await action(async () => {
    const x = await callCleaner(getDb(), user, s(f, "taskId"), s(f, "helperId"));
    info = x.pushed ? `Đã báo lên điện thoại của ${x.name}` : `Đã gửi vào app của ${x.name}, nhưng máy chưa bật thông báo. Nên gọi điện thêm`;
  });
  refresh();
  return r.ok ? { ok: true, info } : r;
}

export async function warnCskhAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(() => warnCskh(getDb(), user, s(f, "taskId")));
  refresh();
  return r;
}
