"use server";
// Server action cho màn Dọn phòng và Daily report. Kiểm tra quyền nằm trong lib/services/cleaning.ts.
import { revalidatePath } from "next/cache";
import { badRequest } from "@/lib/auth/access";
import { getDb } from "@/lib/db";
import { action, requireUser } from "@/lib/server";
import { BUCKET, createPhotoUpload, createVideoUpload, isDirectPhotoPath, storedObjectExists, uploadPhoto, type DirectPhotoFolder } from "@/lib/storage";
import { shotFileLabel } from "@/lib/checklist-shoot";
import { CLEANING_VIDEO_FOLDER, MAX_VIDEO_BYTES, MAX_VIDEO_MB, VIDEO_TYPES } from "@/lib/video";
import { defaultSender, markNotificationsRead, notifyUsers } from "@/lib/services/notify";
import { assertCanAttachAreaPhoto, completeArea, setAreaPhoto, toggleAreaItem } from "@/lib/services/area-checks";
import { assertCanAttachPhoto, assertCanAttachVideo, assertCanQuickReport, assignIssue, completeCleaning, quickCompleteCleaning, reportIssue, resolveIssue, setChecklistPhoto, setChecklistPhotos, startCleaning, toggleChecklistItem } from "@/lib/services/cleaning";

type State = { ok: boolean; error?: string } | null;
const file = (f: FormData, name: string) => {
  const v = f.get(name);
  return v instanceof File && v.size > 0 ? v : null;
};
const refresh = (taskId?: string) => {
  revalidatePath("/don-dep", "layout");
  if (taskId) revalidatePath(`/don-dep/${taskId}`);
  revalidatePath("/daily-report");
  revalidatePath("/tasks");
};

export async function toggleItemAction(f: FormData) {
  const user = await requireUser();
  const taskId = String(f.get("taskId"));
  await toggleChecklistItem(getDb(), user, taskId, Number(f.get("index")), f.get("done") === "1");
  refresh(taskId);
}

export async function itemPhotoAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const taskId = String(f.get("taskId"));
  const r = await action(async () => {
    const photo = file(f, "photo");
    if (!photo) throw badRequest("Chưa có ảnh");
    await setChecklistPhoto(getDb(), user, taskId, Number(f.get("index")), await uploadPhoto(photo, "cleaning"));
  });
  refresh(taskId);
  return r;
}

// ---------- Ảnh checklist tải thẳng lên kho (nhanh) ----------
// Điện thoại nén ảnh, xin link có chữ ký, PUT ảnh gốc + ảnh nhỏ thẳng lên Supabase, rồi báo máy chủ gắn vào mục.
// itemPhotoAction / areaPhotoAction ở trên vẫn giữ làm đường dự phòng khi mạng chặn tải thẳng.

/** Mục checklist cần gắn ảnh: việc dọn phòng (taskId) hoặc khu vực chung (propertyId + area). */
export type PhotoTarget = { index: number; taskId?: string; propertyId?: string; area?: string };
export type PhotoUpload = { ok: true; stored: string; uploadUrl: string; thumbUploadUrl: string } | { ok: false; error: string };

const photoFolder = (t: PhotoTarget): DirectPhotoFolder => (t.taskId ? "cleaning" : "area-checks");

export async function photoUploadUrlAction(t: PhotoTarget): Promise<PhotoUpload> {
  const user = await requireUser();
  let out: Extract<PhotoUpload, { ok: true }> | null = null;
  const r = await action(async () => {
    const index = Number(t.index);
    // Kiểm tra quyền và xin link song song để bớt một vòng chờ
    if (t.taskId) {
      // Ảnh dọn phòng: kiểm tra quyền trước để lấy tên mục, đặt tên tệp theo mục ("…-m03-long-bon-cau.jpg")
      const it = await assertCanAttachPhoto(getDb(), user, String(t.taskId), index);
      out = { ok: true, ...(await createPhotoUpload("cleaning", shotFileLabel(it.order, it.item))) };
      return;
    }
    // Khu vực chung: kiểm tra quyền và xin link song song để bớt một vòng chờ
    const [, up] = await Promise.all([
      assertCanAttachAreaPhoto(getDb(), user, String(t.propertyId), String(t.area), index),
      createPhotoUpload(photoFolder(t)),
    ]);
    out = { ok: true, ...up };
  });
  return r.ok && out ? out : { ok: false, error: r.error ?? "Không tạo được link tải ảnh" };
}

export async function itemPhotoDoneAction(t: PhotoTarget & { stored: string }): Promise<State> {
  const user = await requireUser();
  const stored = String(t.stored);
  const r = await action(async () => {
    // Không hỏi lại kho xem ảnh có chưa: điện thoại chỉ gọi bước này sau khi kho đã trả 200 cho link có chữ ký,
    // và đường dẫn phải đúng dạng link máy chủ cấp. Bỏ vòng hỏi này để bước "Đang lưu…" không phụ thuộc mạng tới kho.
    if (!isDirectPhotoPath(stored, photoFolder(t))) throw badRequest("Đường dẫn ảnh không hợp lệ");
    if (t.taskId) await setChecklistPhoto(getDb(), user, String(t.taskId), Number(t.index), stored);
    else await setAreaPhoto(getDb(), user, String(t.propertyId), String(t.area), Number(t.index), stored);
  });
  if (t.taskId) refresh(String(t.taskId));
  else revalidatePath("/don-dep", "layout");
  return r;
}

/**
 * Luồng "Chụp liền": điện thoại đã tải thẳng từng ảnh lên kho trong lúc chụp, nhân viên xem lại rồi bấm Lưu.
 * Gắn cả lượt vào checklist trong một lần ghi (gửi từng ảnh song song sẽ ghi đè lẫn nhau).
 */
export async function itemPhotosDoneAction(input: { taskId: string; photos: { index: number; stored: string }[] }): Promise<State> {
  const user = await requireUser();
  const taskId = String(input.taskId);
  const r = await action(async () => {
    const photos = (Array.isArray(input.photos) ? input.photos : []).slice(0, 60).map((p) => ({ index: Number(p.index), url: String(p.stored) }));
    if (!photos.length) throw badRequest("Chưa có ảnh");
    if (photos.some((p) => !isDirectPhotoPath(p.url, "cleaning"))) throw badRequest("Đường dẫn ảnh không hợp lệ");
    await setChecklistPhotos(getDb(), user, taskId, photos);
  });
  refresh(taskId);
  return r;
}

/**
 * Bước 1 quay video cho mục checklist: kiểm tra quyền rồi cấp link để điện thoại tải video thẳng lên kho lưu
 * (không qua máy chủ app vì video lớn hơn giới hạn request của Vercel).
 */
export async function videoUploadUrlAction(input: { taskId: string; index: number; type: string; size: number }): Promise<{ ok: true; uploadUrl: string; stored: string } | { ok: false; error: string }> {
  const user = await requireUser();
  let out: { uploadUrl: string; stored: string } | null = null;
  const r = await action(async () => {
    if (!(input.size > 0)) throw badRequest("Chưa có video");
    if (input.size > MAX_VIDEO_BYTES) throw badRequest(`Video quá ${MAX_VIDEO_MB}MB, quay ngắn lại khoảng 10–15 giây`);
    const type = VIDEO_TYPES[input.type] ? input.type : "video/mp4";
    await assertCanAttachVideo(getDb(), user, String(input.taskId), Number(input.index));
    out = await createVideoUpload(CLEANING_VIDEO_FOLDER, type);
  });
  return r.ok && out ? { ok: true, ...(out as { uploadUrl: string; stored: string }) } : { ok: false, error: r.error ?? "Không tạo được link tải video" };
}

/** Bước 2: điện thoại báo đã tải xong, máy chủ kiểm tra file có thật rồi gắn video vào mục checklist (tự tick mục đó). */
export async function itemVideoAction(input: { taskId: string; index: number; stored: string }): Promise<State> {
  const user = await requireUser();
  const taskId = String(input.taskId);
  const r = await action(async () => {
    const stored = String(input.stored);
    if (!stored.startsWith(`${BUCKET}/${CLEANING_VIDEO_FOLDER}/`) || !/^[\w-]+\/[\w./-]+$/.test(stored) || stored.includes("..")) throw badRequest("Đường dẫn video không hợp lệ");
    if (!(await storedObjectExists(stored))) throw badRequest("Chưa thấy video trên kho lưu, thử tải lại");
    await setChecklistPhoto(getDb(), user, taskId, Number(input.index), stored);
  });
  refresh(taskId);
  return r;
}

export async function startCleaningAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const taskId = String(f.get("taskId"));
  const r = await action(() => startCleaning(getDb(), user, taskId));
  refresh(taskId);
  return r;
}

// ---------- Báo cáo nhanh: một ảnh toàn cảnh để hoàn thành phòng ----------
/** Bước 1: kiểm tra quyền rồi cấp link để điện thoại tải ảnh toàn cảnh thẳng lên kho. */
export async function quickPhotoUploadUrlAction(input: { taskId: string }): Promise<PhotoUpload> {
  const user = await requireUser();
  let out: Extract<PhotoUpload, { ok: true }> | null = null;
  const r = await action(async () => {
    await assertCanQuickReport(getDb(), user, String(input.taskId));
    out = { ok: true, ...(await createPhotoUpload("cleaning", "m00-bao-cao-nhanh-toan-canh")) };
  });
  return r.ok && out ? out : { ok: false, error: r.error ?? "Không tạo được link tải ảnh" };
}

/** Bước 2: ảnh đã lên kho, gắn vào việc và hoàn thành phòng. */
export async function quickCompleteAction(input: { taskId: string; stored: string }): Promise<State> {
  const user = await requireUser();
  const taskId = String(input.taskId);
  const r = await action(async () => {
    const stored = String(input.stored);
    if (!isDirectPhotoPath(stored, "cleaning")) throw badRequest("Đường dẫn ảnh không hợp lệ");
    await quickCompleteCleaning(getDb(), user, taskId, stored);
  });
  refresh(taskId);
  return r;
}

/** Dự phòng khi mạng chặn tải thẳng: gửi ảnh qua máy chủ app. */
export async function quickCompleteUploadAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const taskId = String(f.get("taskId"));
  const r = await action(async () => {
    const photo = file(f, "photo");
    if (!photo) throw badRequest("Chưa có ảnh toàn cảnh");
    await assertCanQuickReport(getDb(), user, taskId);
    await quickCompleteCleaning(getDb(), user, taskId, await uploadPhoto(photo, "cleaning"));
  });
  refresh(taskId);
  return r;
}

export async function completeCleaningAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const taskId = String(f.get("taskId"));
  const r = await action(() => completeCleaning(getDb(), user, taskId));
  refresh(taskId);
  return r;
}

export async function reportIssueAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(async () => {
    const photo = file(f, "photo");
    await reportIssue(getDb(), user, {
      propertyId: String(f.get("propertyId")), roomId: String(f.get("roomId") || "") || null, category: String(f.get("category") ?? ""),
      description: String(f.get("description") ?? ""), photoUrl: photo ? await uploadPhoto(photo, "issues") : null,
    });
  });
  refresh();
  revalidatePath("/don-dep/su-co");
  return r;
}

export async function assignIssueAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(() => assignIssue(getDb(), user, String(f.get("issueId")), String(f.get("assigneeId") || "") || null));
  refresh();
  revalidatePath("/don-dep/su-co");
  return r;
}

export async function resolveIssueAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(() => resolveIssue(getDb(), user, String(f.get("issueId")), String(f.get("note") ?? "")));
  refresh();
  revalidatePath("/don-dep/su-co");
  return r;
}

export async function markReadAction(f: FormData) {
  const user = await requireUser();
  await markNotificationsRead(getDb(), user, String(f.get("id") || "") || undefined);
  revalidatePath("/don-dep");
  revalidatePath("/cskh");
}

/** Gửi một thông báo thử tới các máy đã bật nhận của chính mình. */
export async function testPushAction(): Promise<{ ok: boolean; error?: string; info?: string }> {
  const user = await requireUser();
  const sender = defaultSender();
  if (!sender) return { ok: false, error: "Máy chủ chưa cấu hình khóa VAPID nên chưa gửi được thông báo đẩy" };
  const r = await notifyUsers(getDb(), [user.id], { key: `TEST:${Date.now()}`, title: "Thông báo thử", body: "Điện thoại này sẽ nhận cảnh báo dọn phòng.", url: "/don-dep" }, sender);
  revalidatePath("/don-dep");
  return r.pushed ? { ok: true, info: "Đã gửi, kiểm tra thông báo trên điện thoại" } : { ok: false, error: "Chưa có máy nào bật nhận thông báo cho tài khoản này" };
}

// ---------- Công việc chung: khu vực chung, giặt sấy, kho amenities ----------
const areaArgs = (f: FormData) => [String(f.get("propertyId")), String(f.get("area"))] as const;

export async function toggleAreaItemAction(f: FormData) {
  const user = await requireUser();
  const [p, a] = areaArgs(f);
  await toggleAreaItem(getDb(), user, p, a, Number(f.get("index")), f.get("done") === "1");
  revalidatePath("/don-dep", "layout");
}

export async function areaPhotoAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const [p, a] = areaArgs(f);
  const r = await action(async () => {
    const photo = file(f, "photo");
    if (!photo) throw badRequest("Chưa có ảnh");
    await setAreaPhoto(getDb(), user, p, a, Number(f.get("index")), await uploadPhoto(photo, "area-checks"));
  });
  revalidatePath("/don-dep", "layout");
  return r;
}

export async function completeAreaAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const [p, a] = areaArgs(f);
  const r = await action(() => completeArea(getDb(), user, p, a));
  revalidatePath("/don-dep", "layout");
  revalidatePath("/daily-report");
  return r;
}
