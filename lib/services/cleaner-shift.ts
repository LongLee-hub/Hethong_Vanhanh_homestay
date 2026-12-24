// Ca của nhân viên dọn dẹp: báo cáo cuối ca nằm trong form kết thúc ca ở mục Chấm công (anh Long chốt 24/12/2026).
// Các ô ghi chú không bắt buộc; bấm kết thúc ca là báo cáo được nộp kèm, số phòng đã dọn app tự điền.
import { and, eq } from "drizzle-orm";
import type { DB } from "../db";
import { attendance } from "../db/schema";
import { forbidden, type SessionUser } from "../auth/access";
import { isCleaner } from "../auth/kinds";
import * as D from "../domain";
import { clockOut, type ClockOutInput } from "./tasks";
import { myShiftReport, shiftSummary, submitShiftReport, type ShiftReportInput } from "./work-reports";

/** Số phòng đã dọn trong ngày và báo cáo của ca trước cùng ngày (nếu có) để viết tiếp. */
export async function cleanerShiftDraft(db: DB, user: SessionUser, date: string) {
  const [summary, report] = await Promise.all([shiftSummary(db, user, "CLEANER", date), myShiftReport(db, user, date)]);
  return { summary, report };
}

/** Kết thúc ca kèm báo cáo, lưu cùng lúc. Cơ sở lấy từ ca: cả ngày làm một cơ sở thì ghi cơ sở đó, nhiều cơ sở thì để trống. */
export async function endCleanerShift(db: DB, user: SessionUser, out: ClockOutInput, report: Pick<ShiftReportInput, "unfinished" | "supplies" | "lostItems" | "handover">, now = new Date()) {
  if (!isCleaner(user)) throw forbidden();
  return db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const row = await clockOut(t, user, out, now);
    const day = await t.select({ p: attendance.propertyId }).from(attendance).where(and(eq(attendance.userId, user.id), eq(attendance.date, row.date)));
    const places = [...new Set(day.map((r) => r.p))];
    await submitShiftReport(t, user, report, now, {
      date: row.date, propertyId: places.length === 1 ? places[0] : null,
      window: { from: new Date(`${row.date}T00:00:00+07:00`), to: new Date(`${D.addDays(row.date, 1)}T00:00:00+07:00`) },
    });
    return row;
  });
}
