// Ca trực của CSKH: báo cáo cuối ca ghi ngay lúc kết thúc ca ở mục Chấm công (anh Long chốt 23/12/2026).
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import type { DB } from "../db";
import { attendance, shiftReports, users } from "../db/schema";
import { badRequest, forbidden, type SessionUser } from "../auth/access";
import { isCskh } from "../auth/kinds";
import * as D from "../domain";
import { clockOut, type ClockOutInput } from "./tasks";
import { myShiftReport, shiftSummary, submitShiftReport, type ShiftReportInput } from "./work-reports";

/** Ca tối 17:00–8:00 qua nửa đêm: ca của hôm qua vẫn tính là đang mở trong chừng này giờ từ lúc vào ca. */
export const NIGHT_CARRY_H = 20;

export type OpenShift = typeof attendance.$inferSelect;

/** Ca đang mở của CSKH: ca hôm nay, hoặc ca tối / tăng ca vào từ hôm qua chưa kết thúc. */
export async function openCskhShift(db: DB, user: SessionUser, now = new Date()): Promise<OpenShift | null> {
  if (!isCskh(user)) return null;
  const today = D.todayVN(now);
  const rows = await db.select().from(attendance)
    .where(and(eq(attendance.userId, user.id), isNull(attendance.checkOutAt), gte(attendance.date, D.addDays(today, -1))))
    .orderBy(desc(attendance.checkInAt));
  return rows.find((r) => r.date === today || (r.shift !== "MORNING" && now.getTime() - r.checkInAt.getTime() < NIGHT_CARRY_H * 3600_000)) ?? null;
}

/** Số liệu app tự điền cho báo cáo: từ lúc vào ca đầu tiên của ngày công đó tới bây giờ (ca tối tính cả sau nửa đêm). */
export async function cskhShiftDraft(db: DB, user: SessionUser, shift: OpenShift, now = new Date()) {
  const [first] = await db.select({ at: attendance.checkInAt }).from(attendance)
    .where(and(eq(attendance.userId, user.id), eq(attendance.date, shift.date))).orderBy(attendance.checkInAt).limit(1);
  const window = { from: first?.at ?? shift.checkInAt, to: new Date(now.getTime() + 1) };
  const [summary, report] = await Promise.all([shiftSummary(db, user, "CSKH", shift.date, window), myShiftReport(db, user, shift.date)]);
  return { window, summary, report };
}

/** Kết thúc ca kèm báo cáo, lưu cùng lúc: thiếu báo cáo thì ca vẫn mở. Báo cáo ghi vào ngày vào ca. */
export async function endCskhShift(db: DB, user: SessionUser, out: ClockOutInput, report: ShiftReportInput, now = new Date()) {
  if (!isCskh(user)) throw forbidden();
  const shift = await openCskhShift(db, user, now);
  if (!shift || (out.attendanceId && out.attendanceId !== shift.id)) throw badRequest("Không có ca nào đang mở");
  if (!report.handover?.trim()) throw badRequest("Ghi phần bàn giao cho ca sau trước khi kết thúc ca");
  const draft = await cskhShiftDraft(db, user, shift, now);
  return db.transaction(async (tx) => {
    const t = tx as unknown as DB;
    // Mỗi ca chỉ hỏi phút phản hồi của ca đó; ngày làm hai ca thì giữ số của ca trước
    await submitShiftReport(t, user, {
      ...report, propertyId: report.propertyId ?? draft.report?.propertyId ?? null,
      msgResponseDayMin: report.msgResponseDayMin ?? draft.report?.msgResponseDayMin ?? null,
      msgResponseNightMin: report.msgResponseNightMin ?? draft.report?.msgResponseNightMin ?? null,
    }, now, { date: shift.date, window: draft.window });
    return clockOut(t, user, { ...out, attendanceId: shift.id }, now);
  });
}

/** Phần bàn giao của báo cáo CSKH gần nhất trong 24 giờ, để ca sau đọc ở Trang chính. */
export async function lastHandover(db: DB, user: SessionUser, now = new Date()) {
  if (!isCskh(user) && user.role !== "ADMIN") return null;
  const [r] = await db.select({ text: shiftReports.handover, unfinished: shiftReports.unfinished, at: shiftReports.submittedAt, by: users.name })
    .from(shiftReports).innerJoin(users, eq(users.id, shiftReports.userId))
    .where(and(eq(shiftReports.position, "CSKH"), gte(shiftReports.submittedAt, new Date(now.getTime() - 24 * 3600_000))))
    .orderBy(desc(shiftReports.submittedAt)).limit(1);
  return r?.text ? r : null;
}
