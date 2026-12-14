import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { computeCleaningAlerts } from "@/lib/services/cleaning";
import { runPricingAlerts } from "@/lib/services/pricing";
import { scheduledAuthorized } from "@/lib/server";

// Cảnh báo dọn phòng: phòng sắp có khách mà chưa dọn xong, sự cố cơ sở vật chất mở quá 24 giờ.
// Kèm nhắc giá: báo hotline tăng giá OTA trước dịp lễ / mùa, phòng trống trước khung bán để giảm giá.
// Gọi 5 phút một lần từ pg_cron của Supabase (drizzle/0025_supabase_cron.sql); GitHub Actions
// (.github/workflows/cleaning-alerts.yml, Bearer CLEANING_CRON_TOKEN) giữ làm dự phòng.
export async function GET(req: Request) {
  if (!(await scheduledAuthorized(req, ["CLEANING_CRON_TOKEN"]))) return NextResponse.json({ error: "Không có quyền" }, { status: 401 });
  const db = getDb();
  const cleaning = await computeCleaningAlerts(db);
  // Nhắc giá (lib/services/pricing.ts) chạy cùng lịch 5 phút; lỗi ở đây không làm hỏng cảnh báo dọn phòng.
  let pricing: unknown;
  try {
    pricing = await runPricingAlerts(db);
  } catch (e) {
    console.error("Nhắc giá lỗi", e);
    pricing = { error: (e as Error).message };
  }
  return NextResponse.json({ ...cleaning, pricing });
}
