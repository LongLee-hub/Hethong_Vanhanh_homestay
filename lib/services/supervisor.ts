// Màn làm việc của giám sát buồng phòng (/giam-sat): mọi phòng cần để ý xếp theo giờ khách vào, nghiệm thu kèm ảnh,
// gọi người vào dọn phòng sắp trễ, báo CSKH, tiến độ từng cơ sở và cơ sở chưa kiểm đột xuất trong tuần.
import { and, asc, desc, eq, inArray, like } from "drizzle-orm";
import * as D from "../domain";
import type { DB } from "../db";
import { attendance, notifications, properties, roomInspections, userPropertyAccess, users } from "../db/schema";
import { allowedPropertyIds, badRequest, forbidden, notFound, type SessionUser } from "../auth/access";
import { kindOf, workPosition } from "../auth/kinds";
import { boardFor, cleaningTask, hmVN, roomShort, urgentMinutes, type BoardRoom } from "./cleaning";
import { defaultSender, notifyUsers, type PushSender } from "./notify";
import { FATAL_ERRORS, INSPECTION_ITEMS, listIncidents, saveInspection, spotCoverage, type InspectionInput, type InspectionKey } from "./work-reports";
import type { ChecklistItem } from "./tasks";

const MIN = 60_000;
/** Thời gian dọn một phòng để ước lượng giờ xong (giữa mốc KPI 30–45 phút). */
export const CLEAN_MIN = 35;
/** Gọi lại cùng một người cho cùng một phòng thì cách nhau ít nhất chừng này phút. */
export const RECALL_MIN = 5;

/** Admin, giám sát và quản lý cơ sở (cùng nhóm được lập phiếu kiểm phòng). */
export function canSupervise(u: SessionUser) {
  if (u.role === "ADMIN") return true;
  const p = workPosition(u.role, u.position);
  return p === "SUPERVISOR" || p === "MANAGER";
}
const assertSupervise = (u: SessionUser) => { if (!canSupervise(u)) throw forbidden(); };

/** late: phải xử ngay; todo: chưa dọn; doing: đang dọn; wait: chờ nghiệm thu; recheck: đã trả lại, chờ kiểm lại. */
export type QueueKind = "late" | "todo" | "doing" | "wait" | "recheck";

export interface QueueItem {
  taskId: string;
  room: string;
  propertyId: string;
  propertyName: string;
  kind: QueueKind;
  /** Giờ khách kế tiếp vào; null = hôm nay chưa có khách mới. */
  at: Date | null;
  minutes: number | null;
  hourly: boolean;
  line: string;
}
export interface PropertyProgress { id: string; name: string; staff: string[]; total: number; done: number; accepted: number; waiting: number; doing: number; todo: number; late: string[]; spotChecked: boolean }

/** Trước hạn dọn xong mà bắt đầu ngay cũng không kịp: khách cũ đã trả phòng, chưa ai dọn. */
export function isLate(r: Pick<BoardRoom, "state" | "minutesToCheckIn" | "checkoutAt">, urgent: number, now: Date) {
  if (r.state === "urgent") return true;
  if (r.state !== "todo" || r.minutesToCheckIn === null) return false;
  if (r.checkoutAt && r.checkoutAt > now) return false;
  return r.minutesToCheckIn - urgent < CLEAN_MIN;
}

async function supervisedProps(db: DB, user: SessionUser) {
  const ids = await allowedPropertyIds(db, user);
  return ids.length
    ? db.select({ id: properties.id, name: properties.name }).from(properties).where(and(inArray(properties.id, ids), eq(properties.active, true))).orderBy(asc(properties.name))
    : [];
}

/** Phiếu nghiệm thu của các lượt dọn, mới nhất trước. */
async function acceptances(db: DB, taskIds: string[]) {
  if (!taskIds.length) return [];
  return db.select({
    id: roomInspections.id, taskId: roomInspections.taskId, passed: roomInspections.passed, total: roomInspections.total, fatal: roomInspections.fatal,
    note: roomInspections.note, photoUrl: roomInspections.photoUrl, createdAt: roomInspections.createdAt, inspector: users.name,
  }).from(roomInspections).innerJoin(users, eq(users.id, roomInspections.inspectorId))
    .where(and(eq(roomInspections.kind, "ACCEPT"), inArray(roomInspections.taskId, taskIds))).orderBy(desc(roomInspections.createdAt));
}

const CALL = (taskId: string) => `call:${taskId}:`;
const LATE = (taskId: string) => `late:${taskId}`;
/** Tiền tố khóa thông báo giám sát gửi cho CSKH, để trang CSKH lọc ra. */
export const LATE_PREFIX = "late:";

/** Ai đã được gọi vào dọn, theo từng phòng, mới nhất trước. */
async function callsFor(db: DB, taskIds: string[]) {
  const out = new Map<string, { name: string; userId: string; at: Date }[]>();
  if (!taskIds.length) return out;
  const today = new Date(Date.now() - 36 * 60 * MIN);
  const rows = await db.select({ key: notifications.key, userId: notifications.userId, name: users.name, at: notifications.createdAt }).from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId)).where(like(notifications.key, "call:%")).orderBy(desc(notifications.createdAt)).limit(300);
  const want = new Set(taskIds);
  for (const r of rows) {
    const id = r.key.split(":")[1];
    if (want.has(id) && r.at > today) out.set(id, [...(out.get(id) ?? []), { name: r.name, userId: r.userId, at: r.at }]);
  }
  return out;
}

export async function supervisorHome(db: DB, user: SessionUser, now = new Date()) {
  assertSupervise(user);
  const today = D.todayVN(now);
  const props = await supervisedProps(db, user);
  const ids = props.map((p) => p.id);
  const [boards, urgent, incidents, coverage, shifts] = await Promise.all([
    boardFor(db, ids, today, now), urgentMinutes(db), listIncidents(db, user, { openOnly: true }, now), spotCoverage(db, user, today),
    ids.length ? db.select({ propertyId: attendance.propertyId, name: users.name, outAt: attendance.checkOutAt, support: attendance.support }).from(attendance)
      .innerJoin(users, eq(users.id, attendance.userId)).where(and(eq(attendance.date, today), inArray(attendance.propertyId, ids), eq(users.role, "HOUSEKEEPER"))) : Promise.resolve([]),
  ]);
  const all = props.flatMap((p) => (boards.get(p.id) ?? []).filter((r) => r.state !== "missed").map((r) => ({ p, r })));
  const doneIds = all.filter((x) => x.r.state === "done").map((x) => x.r.taskId);
  const openIds = all.filter((x) => x.r.state !== "done").map((x) => x.r.taskId);
  const byIds = [...new Set(all.map((x) => x.r.completedById).filter(Boolean) as string[])];
  const [accs, calls, people] = await Promise.all([
    acceptances(db, doneIds), callsFor(db, openIds),
    byIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, byIds)) : Promise.resolve([]),
  ]);
  const passed = new Set(accs.filter((a) => a.passed).map((a) => a.taskId));
  const nameOf = new Map(people.map((u) => [u.id, u.name]));

  const queue: QueueItem[] = [];
  const later: QueueItem[] = [];
  const progress: PropertyProgress[] = props.map((p) => ({
    id: p.id, name: p.name, staff: [...new Set(shifts.filter((s) => s.propertyId === p.id && !s.outAt).map((s) => s.name))],
    total: 0, done: 0, accepted: 0, waiting: 0, doing: 0, todo: 0, late: [], spotChecked: !!coverage.find((c) => c.id === p.id)?.checked,
  }));
  for (const { p, r } of all) {
    const g = progress.find((x) => x.id === p.id)!;
    const room = roomShort(r.roomName);
    const late = isLate(r, urgent, now);
    const started = r.startedAt !== null || r.ticks > 0;
    g.total++;
    if (r.state === "done") { g.done++; if (passed.has(r.taskId)) g.accepted++; else g.waiting++; }
    else if (r.state === "doing" || (r.state === "urgent" && started)) g.doing++;
    else g.todo++;
    if (late) g.late.push(room);
    if (r.state === "done" && passed.has(r.taskId)) continue;
    const base = { taskId: r.taskId, room, propertyId: p.id, propertyName: p.name, at: r.nextCheckInAt, minutes: r.minutesToCheckIn, hourly: r.nextHourly };
    if (r.state === "done") {
      const back = accs.find((a) => a.taskId === r.taskId);
      const who = (r.completedById && nameOf.get(r.completedById)) || null;
      const item: QueueItem = back
        ? { ...base, kind: "recheck", line: `Trả lại lúc ${hmVN(back.createdAt)}, ${back.total} điểm` }
        : { ...base, kind: "wait", line: `${who ? `${who} dọn` : "Dọn"} xong ${r.completedAt ? hmVN(r.completedAt) : ""}, ${r.quickPhoto ? "báo cáo nhanh" : r.missingPhotos ? `thiếu ${Math.max(1, r.photoNeed - r.photos)} ảnh` : "đủ ảnh"}` };
      (item.at && item.at > now ? queue : later).push(item);
      continue;
    }
    if (!r.nextCheckInAt) continue; // chưa có khách mới: chỉ tính vào tiến độ cơ sở
    const called = calls.get(r.taskId)?.[0];
    const due = new Date(r.nextCheckInAt.getTime() - urgent * MIN);
    const line = started ? `Đang dọn${r.startedAt ? ` từ ${hmVN(r.startedAt)}` : ""}, xong ${r.ticks}/${r.total} việc`
      : r.checkoutAt && r.checkoutAt > now ? `Khách cũ trả phòng lúc ${hmVN(r.checkoutAt)}`
        : `Chưa ai dọn, ${due > now ? "phải xong trước" : "đã quá hạn"} ${hmVN(due)}`;
    queue.push({ ...base, kind: late ? "late" : started ? "doing" : "todo", line: called ? `${line}. Đã gọi ${called.name} lúc ${hmVN(called.at)}` : line });
  }
  // Giờ khách vào là thứ tự chính; cùng giờ thì phòng phải xử ngay đứng trước
  const rank: Record<QueueKind, number> = { late: 0, recheck: 1, wait: 1, doing: 2, todo: 2 };
  queue.sort((a, b) => a.at!.getTime() - b.at!.getTime() || rank[a.kind] - rank[b.kind] || a.propertyName.localeCompare(b.propertyName, "vi"));
  const sum = (k: "total" | "done" | "accepted" | "waiting" | "doing" | "todo") => progress.reduce((n, g) => n + g[k], 0);
  const need = (g: PropertyProgress) => (g.late.length ? 0 : g.waiting ? 1 : g.todo + g.doing ? 2 : 3);
  progress.sort((a, b) => need(a) - need(b) || b.total - b.done - (a.total - a.done) || a.name.localeCompare(b.name, "vi"));
  return {
    totals: { total: sum("total"), done: sum("done"), accepted: sum("accepted"), waiting: sum("waiting"), doing: sum("doing"), todo: sum("todo") },
    queue, later, properties: progress,
    incidents: incidents.filter((i) => i.handler === "SUPERVISOR" && ids.includes(i.propertyId)),
    spotDone: progress.filter((g) => g.spotChecked).length,
  };
}

// ---------- Nghiệm thu ----------

export type PhotoGroup = InspectionKey | "other";
/** Mục checklist thuộc mục chấm điểm nào, nhận theo chữ vì checklist sửa được trên web. Không nhận ra thì vào nhóm "Ảnh khác". */
export function photoGroup(item: string): PhotoGroup {
  const s = item.normalize("NFC").toLowerCase();
  if (/tắm|bồn|nước nóng|vệ sinh|toilet|dầu gội|bàn chải|lavabo/.test(s)) return "bath";
  if (/chăn|gối|giường|drap|nệm/.test(s)) return "bed";
  if (/bếp|tủ lạnh|ấm siêu tốc|amenit|cốc|ly |nước uống|trà|setup/.test(s)) return "amenity";
  if (/điều h(òa|oà)|wifi|tivi|\btv\b|máy chiếu|kho[áa]|đèn|remote/.test(s)) return "device";
  if (/bụi|bề mặt|gương|kính|mặt bàn/.test(s)) return "dust";
  if (/sàn|thảm/.test(s)) return "floor";
  return "other";
}

export async function inspectionView(db: DB, user: SessionUser, taskId: string, now = new Date()) {
  assertSupervise(user);
  const v = await cleaningTask(db, user, taskId, now);
  const [history, doer] = await Promise.all([
    acceptances(db, [taskId]),
    v.task.completedById ? db.select({ name: users.name }).from(users).where(eq(users.id, v.task.completedById)).limit(1) : Promise.resolve([]),
  ]);
  const photos: { group: PhotoGroup; item: string; url: string | null }[] = (v.checklist as ChecklistItem[])
    .filter((c) => c.needPhoto || c.photo).map((c) => ({ group: photoGroup(c.item), item: c.item, url: c.photo ?? null }));
  const used = new Set([...photos.map((p) => p.url), v.task.quickPhotoUrl]);
  // Ảnh nghiệm thu không gắn mục nào (việc cũ, hoặc ảnh chụp thêm)
  for (const u of v.task.photoUrls) if (!used.has(u)) photos.push({ group: "other", item: "Ảnh chụp thêm", url: u });
  return { ...v, history, cleaner: doer[0]?.name ?? null, photos };
}

/** Lưu phiếu. Nghiệm thu không đạt thì báo ngay cho người đã dọn phòng, kèm mục bị trừ điểm. */
export async function inspectRoom(db: DB, user: SessionUser, input: InspectionInput, sender: PushSender | null = defaultSender()) {
  assertSupervise(user);
  if (input.kind === "ACCEPT") {
    if (!input.taskId) throw badRequest("Thiếu lượt dọn cần nghiệm thu");
    const { task } = await cleaningTask(db, user, input.taskId);
    if (task.status !== "DONE") throw badRequest("Phòng chưa dọn xong, chưa nghiệm thu được");
    if ((await acceptances(db, [input.taskId])).some((a) => a.passed)) throw badRequest("Phòng này đã được duyệt rồi");
  }
  const row = await saveInspection(db, user, input);
  if (row.kind === "ACCEPT" && !row.passed && row.cleanerId && row.taskId) {
    const { task, propertyName } = await cleaningTask(db, user, row.taskId);
    const scores = row.scores as Record<string, number>;
    const why = [
      ...row.fatal.map((f) => FATAL_ERRORS[f]),
      ...INSPECTION_ITEMS.filter((it) => (scores[it.key] ?? 0) < it.max).map((it) => `${it.label} ${scores[it.key] ?? 0}/${it.max}`),
    ].join(", ");
    await notifyUsers(db, [row.cleanerId], {
      key: `return:${row.id}`, propertyId: row.propertyId, urgent: true, url: `/don-dep/${row.taskId}`,
      title: `Cần dọn lại · ${propertyName}`, body: `${task.title}: ${row.total} điểm. ${why}${row.note ? `. ${row.note}` : ""}`.slice(0, 400),
    }, sender);
  }
  return row;
}

// ---------- Gọi người vào dọn, báo CSKH ----------

export interface Helper { id: string; name: string; onShift: boolean; here: boolean; where: string; open: number }

export async function dispatchView(db: DB, user: SessionUser, taskId: string, now = new Date()) {
  assertSupervise(user);
  const v = await cleaningTask(db, user, taskId, now);
  const today = D.todayVN(now);
  const props = await supervisedProps(db, user);
  const ids = props.map((p) => p.id);
  const nameOf = new Map(props.map((p) => [p.id, p.name]));
  const [boards, shifts, owners, calls, warned, urgent] = await Promise.all([
    boardFor(db, ids, today, now),
    db.select({ userId: attendance.userId, name: users.name, position: users.position, role: users.role, propertyId: attendance.propertyId, support: attendance.support, outAt: attendance.checkOutAt })
      .from(attendance).innerJoin(users, eq(users.id, attendance.userId))
      .where(and(eq(attendance.date, today), eq(users.active, true), eq(users.role, "HOUSEKEEPER"), inArray(attendance.propertyId, ids))),
    db.select({ userId: users.id, name: users.name, position: users.position, role: users.role }).from(users)
      .innerJoin(userPropertyAccess, eq(userPropertyAccess.userId, users.id))
      .where(and(eq(users.active, true), eq(users.role, "HOUSEKEEPER"), eq(userPropertyAccess.propertyId, v.task.propertyId))),
    callsFor(db, [taskId]),
    db.select({ at: notifications.createdAt }).from(notifications).where(eq(notifications.key, LATE(taskId))).limit(1),
    urgentMinutes(db),
  ]);
  const cleaner = (u: { role: "HOUSEKEEPER" | string; position: string | null }) => kindOf("HOUSEKEEPER", u.position) === "CLEANER";
  const openAt = (pid: string) => (boards.get(pid) ?? []).filter((r) => r.taskId !== taskId && r.state !== "done" && r.state !== "missed" && !(r.checkoutAt && r.checkoutAt > now)).length;
  const own = new Set(owners.map((o) => o.userId));
  const helpers: Helper[] = [];
  for (const s of shifts.filter((x) => !x.outAt && cleaner(x))) {
    if (helpers.some((h) => h.id === s.userId)) continue;
    const open = openAt(s.propertyId);
    helpers.push({ id: s.userId, name: s.name, onShift: true, here: s.propertyId === v.task.propertyId || own.has(s.userId), open, where: `${s.support ? "Ca hỗ trợ" : "Ca chính"} ${nameOf.get(s.propertyId) ?? ""}` });
  }
  for (const o of owners.filter(cleaner)) if (!helpers.some((h) => h.id === o.userId)) helpers.push({ id: o.userId, name: o.name, onShift: false, here: true, open: 0, where: `Phụ trách ${v.propertyName}` });
  // Người đang trong ca và cơ sở của họ ít phòng dở nhất đứng đầu
  helpers.sort((a, b) => Number(b.onShift) - Number(a.onShift) || a.open - b.open || Number(b.here) - Number(a.here) || a.name.localeCompare(b.name, "vi"));
  const next = v.room?.nextCheckInAt ?? null;
  const start = new Date(Math.max(now.getTime(), v.room?.checkoutAt?.getTime() ?? 0));
  return {
    ...v, helpers, calls: calls.get(taskId) ?? [], cskhWarnedAt: warned[0]?.at ?? null, next,
    due: next ? new Date(next.getTime() - urgent * MIN) : null, finish: new Date(start.getTime() + CLEAN_MIN * MIN), start,
  };
}

export async function callCleaner(db: DB, user: SessionUser, taskId: string, helperId: string, sender: PushSender | null = defaultSender(), now = new Date()) {
  const v = await dispatchView(db, user, taskId, now);
  if (v.task.status === "DONE" || v.task.status === "CANCELLED") throw badRequest("Phòng này không còn cần dọn");
  const h = v.helpers.find((x) => x.id === helperId);
  if (!h) throw notFound("Người này không còn trong ca, tải lại trang rồi chọn người khác");
  const last = v.calls.find((c) => c.userId === h.id);
  if (last && now.getTime() - last.at.getTime() < RECALL_MIN * MIN) throw badRequest(`Vừa gọi ${h.name} lúc ${hmVN(last.at)}, đợi ${RECALL_MIN} phút rồi gọi lại`);
  const room = roomShort(v.room?.roomName ?? v.task.title);
  // Người cơ sở khác phải vào ca hỗ trợ ở đây thì mới mở được checklist của phòng
  const r = await notifyUsers(db, [h.id], {
    key: `${CALL(taskId)}${h.id}:${now.getTime()}`, propertyId: v.task.propertyId, urgent: true, url: h.here ? `/don-dep/${taskId}` : "/attendance",
    title: `Vào dọn phòng ${room} · ${v.propertyName}`,
    body: `${v.next ? `Khách vào ${hmVN(v.next)}. ` : ""}${h.here ? "Bấm Bắt đầu dọn phòng khi tới nơi." : `Vào ca hỗ trợ ở ${v.propertyName} rồi mở phòng ${room}.`} ${user.name} gọi.`,
  }, sender);
  return { name: h.name, pushed: r.pushed > 0 };
}

export async function warnCskh(db: DB, user: SessionUser, taskId: string, sender: PushSender | null = defaultSender(), now = new Date()) {
  const v = await dispatchView(db, user, taskId, now);
  if (v.task.status === "DONE" || v.task.status === "CANCELLED") throw badRequest("Phòng này không còn cần dọn");
  if (!v.next) throw badRequest("Hôm nay phòng này chưa có khách mới, không cần báo CSKH");
  if (v.cskhWarnedAt) throw badRequest(`Đã báo CSKH lúc ${hmVN(v.cskhWarnedAt)}`);
  const list = await db.selectDistinct({ id: users.id }).from(users).innerJoin(userPropertyAccess, eq(userPropertyAccess.userId, users.id))
    .where(and(eq(users.active, true), eq(users.position, "CSKH"), eq(userPropertyAccess.propertyId, v.task.propertyId)));
  if (!list.length) throw badRequest(`Chưa có tài khoản CSKH nào được giao cơ sở ${v.propertyName}`);
  const room = roomShort(v.room?.roomName ?? v.task.title);
  return notifyUsers(db, list.map((u) => u.id), {
    key: LATE(taskId), propertyId: v.task.propertyId, urgent: true, url: `/cskh?p=${v.task.propertyId}#khach`,
    title: `Phòng ${room} ${v.propertyName} có thể trễ`,
    body: `Khách vào ${hmVN(v.next)}, dự kiến dọn xong khoảng ${hmVN(v.finish)}. ${user.name} báo.`,
  }, sender);
}
