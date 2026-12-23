"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { action, requireUser } from "@/lib/server";
import { resolveReview } from "@/lib/services/cskh-home";

type State = { ok: boolean; error?: string } | null;

export async function resolveReviewAction(_: State, f: FormData): Promise<State> {
  const user = await requireUser();
  const r = await action(() => resolveReview(getDb(), user, String(f.get("id") ?? ""), String(f.get("note") ?? "")));
  revalidatePath("/cskh");
  revalidatePath("/tasks");
  revalidatePath("/giam-sat", "layout");
  return r;
}
