"use server";
// Server action cho trang Quy tắc giá. Quyền kiểm tra trong lib/services/pricing.ts.
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { action, requireUser } from "@/lib/server";
import {
  createPricingRule, deletePricingRule, markOtaDone, markSlotDone, setPricingRuleActive, updatePricingRule, type PricingRuleInput,
} from "@/lib/services/pricing";
import type { PricingKind } from "@/lib/domain/pricing";

type State = { ok: boolean; error?: string; info?: string } | null;
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
/** Số có thể âm, dấu phẩy thập phân; rỗng = null. "−7" (dấu trừ Unicode) cũng đọc được. */
const num = (f: FormData, k: string) => {
  const v = s(f, k).replace(/[−–]/g, "-").replace(/\s|%/g, "").replace(",", ".");
  return v === "" ? null : Number(v);
};

function readRule(f: FormData): PricingRuleInput {
  return {
    kind: s(f, "kind") as PricingKind,
    name: s(f, "name"),
    propertyIds: f.getAll("propertyIds").map(String).filter(Boolean),
    startOn: s(f, "startOn") || null,
    endOn: s(f, "endOn") || s(f, "startOn") || null,
    nightPct: num(f, "nightPct"),
    hourlyPct: num(f, "hourlyPct"),
    priceNote: s(f, "priceNote") || null,
    notifyDaysBefore: num(f, "notifyDaysBefore") ?? 14,
    slotLabel: s(f, "slotLabel") || null,
    slotStart: s(f, "slotStart") || null,
    slotEnd: s(f, "slotEnd") || null,
    hoursBefore: num(f, "hoursBefore") ?? 2,
    discountPct: num(f, "discountPct"),
    floorPrice: num(f, "floorPrice"),
    minEmptyPct: num(f, "minEmptyPct") ?? 0,
    weekdays: f.getAll("weekdays").map(Number),
    active: f.get("active") != null,
    note: s(f, "note") || null,
  };
}

async function run(fn: () => Promise<unknown>, info: string): Promise<State> {
  const r = await action(fn);
  revalidatePath("/gia");
  revalidatePath("/tasks");
  revalidatePath("/cskh");
  return r.ok ? { ok: true, info } : r;
}

export async function createRuleAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => createPricingRule(getDb(), user, readRule(f)), "Đã thêm quy tắc");
}

export async function updateRuleAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => updatePricingRule(getDb(), user, s(f, "id"), readRule(f)), "Đã lưu");
}

export async function deleteRuleAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  return run(() => deletePricingRule(getDb(), user, s(f, "id")), "Đã xóa");
}

export async function toggleRuleAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const on = s(f, "active") === "1";
  return run(() => setPricingRuleActive(getDb(), user, s(f, "id"), on), on ? "Đã bật" : "Đã tắt");
}

export async function otaDoneAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const done = s(f, "done") !== "0";
  return run(() => markOtaDone(getDb(), user, s(f, "id"), done), done ? "Đã ghi nhận" : "Đã bỏ xác nhận");
}

export async function slotDoneAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const done = s(f, "done") !== "0";
  return run(() => markSlotDone(getDb(), user, s(f, "id"), s(f, "date"), f.getAll("propertyId").map(String), done), done ? "Đã ghi nhận" : "Đã bỏ xác nhận");
}
