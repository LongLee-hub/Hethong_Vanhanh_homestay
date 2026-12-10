import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server";
import { homeFor } from "@/lib/nav";

// Trang Tổng quan đã bỏ: vào "/" thì chuyển tới trang chính của vai trò.
export default async function Home() {
  const user = await requireUser();
  redirect(homeFor(user));
}
