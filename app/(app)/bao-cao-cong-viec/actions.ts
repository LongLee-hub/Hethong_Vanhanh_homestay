"use server";
// Server action cho Báo cáo công việc. Kiểm tra quyền và vị trí nằm trong lib/services/work-reports.ts.
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { action, requireUser } from "@/lib/server";
import { uploadPhoto } from "@/lib/storage";
import { badRequest } from "@/lib/auth/access";
import {
  acceptTicket, arriveTicket, closeTicket, createIncident, createTicket, resolveIncident, saveInspection, submitShiftReport, tagCancellation,
  INSPECTION_ITEMS, type InspectionKey,
} from "@/lib/services/work-reports";

type State = { ok: boolean; error?: string } | null;
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => {
  const v = s(f, k).replace(/[.,\s]/g, "");
  return v === "" ? null : Number(v);
};
const file = (f: FormData, name: string) => {
  const v = f.get(name);
  return v instanceof File && v.size > 0 ? v : null;
};
const photo = async (f: FormData, name: string) => {
  const p = file(f, name);
  return p ? uploadPhoto(p, "work-reports") : null;
};
/** "HH:MM" hôm nay (giờ VN) thành Date; rỗng thì null. Giờ sau hiện tại quá 5 phút coi là hôm qua (ca đêm). */
const timeToday = (f: FormData, k: string) => {
  const v = s(f, k);
  if (!/^\d{1,2}:\d{2}$/.test(v)) return null;
  const now = new Date();
  const day = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  let d = new Date(`${day}T${v.padStart(5, "0")}:00+07:00`);
  if (d.getTime() > now.getTime() + 5 * 60_000) d = new Date(d.getTime() - 86_400_000);
  return d;
};

async function run(fn: () => Promise<unknown>): Promise<State> {
  const r = await action(async () => { await fn(); });
  revalidatePath("/bao-cao-cong-viec", "layout");
  return r;
}

export async function shiftReportAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => submitShiftReport(getDb(), user, {
    propertyId: s(f, "propertyId") || null, unfinished: s(f, "unfinished"), supplies: s(f, "supplies"), lostItems: s(f, "lostItems"),
    handover: s(f, "handover"), msgResponseDayMin: num(f, "msgDay"), msgResponseNightMin: num(f, "msgNight"),
  }));
}

export async function inspectionAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(async () => {
    const scores = Object.fromEntries(INSPECTION_ITEMS.map((it) => [it.key, Number(s(f, `score_${it.key}`) || 0)])) as Record<InspectionKey, number>;
    await saveInspection(getDb(), user, {
      propertyId: s(f, "propertyId"), roomId: s(f, "roomId") || null, taskId: s(f, "taskId") || null,
      kind: s(f, "kind") === "SPOT" ? "SPOT" : "ACCEPT", scores, fatal: f.getAll("fatal").map(String), note: s(f, "note"),
      photoUrl: await photo(f, "photo"),
    });
  });
}

export async function incidentAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const h = s(f, "handler");
  return run(() => createIncident(getDb(), user, {
    propertyId: s(f, "propertyId"), roomId: s(f, "roomId") || null, category: s(f, "category"), description: s(f, "description"),
    guestReportedAt: timeToday(f, "reportedAt"), handler: h === "TECH" || h === "SUPERVISOR" ? h : "SELF",
  }));
}

export async function resolveIncidentAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => resolveIncident(getDb(), user, s(f, "id"), { roomChanged: f.get("roomChanged") === "1", note: s(f, "note"), resolvedAt: timeToday(f, "resolvedAt") }));
}

export async function tagCancelAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => tagCancellation(getDb(), user, s(f, "bookingId"), s(f, "byWhom"), s(f, "reason")));
}

export async function ticketAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => createTicket(getDb(), user, {
    propertyId: s(f, "propertyId"), roomId: s(f, "roomId") || null, title: s(f, "title"), category: s(f, "category"),
    urgent: f.get("urgent") === "1", source: "STAFF", assigneeId: s(f, "assigneeId") || null,
  }));
}

export async function acceptTicketAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => acceptTicket(getDb(), user, s(f, "id")));
}

export async function arriveTicketAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(async () => {
    const p = await photo(f, "photo");
    if (!p) throw badRequest("Chụp một ảnh tại phòng");
    await arriveTicket(getDb(), user, s(f, "id"), p);
  });
}

export async function closeTicketAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(async () => {
    const [before, after, invoice] = [await photo(f, "before"), await photo(f, "after"), await photo(f, "invoice")];
    await closeTicket(getDb(), user, s(f, "id"), {
      cause: s(f, "cause"), fixNote: s(f, "fixNote"), cost: num(f, "cost") ?? 0, needRevisit: f.get("needRevisit") === "1",
      beforePhotoUrl: before, afterPhotoUrl: after, invoicePhotoUrl: invoice,
    });
  });
}
