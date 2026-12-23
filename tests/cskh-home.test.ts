// Trang chính CSKH: tình trạng phòng của khách sắp vào, đánh giá thấp chờ xử lý, khách quen kèm số điện thoại, trang chính theo vai trò.
import { beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../lib/db/schema";
import type { DB } from "../lib/db";
import type { SessionUser } from "../lib/auth/access";
import { homeOf } from "../lib/auth/kinds";
import { canViewCskhHome, cleanGroup, cskhCleaning, flowEnd, guestFlow, openReviews, resolveReview } from "../lib/services/cskh-home";
import { guestsToCall } from "../lib/services/guest-returns";

const at = (s: string) => new Date(`${s}:00+07:00`);
const NOW = at("2026-12-23T13:00");
const cskh: SessionUser = { id: "k", name: "Toàn", role: "MANAGER", position: "CSKH" };
const mgr: SessionUser = { id: "m", name: "Quản lý", role: "MANAGER", position: "MANAGER" };
let db: DB;

beforeAll(async () => {
  const pg = new PGlite();
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
  }
  db = drizzle(pg, { schema }) as unknown as DB;
  const s = schema;
  await db.insert(s.users).values([cskh, mgr].map((u) => ({ id: u.id, name: u.name, role: u.role, position: u.position, passwordHash: "x" })));
  await db.insert(s.investors).values({ id: "inv", name: "NĐT" });
  await db.insert(s.properties).values([{ id: "A", investorId: "inv", name: "Vạn Phúc" }, { id: "B", investorId: "inv", name: "Đỗ Quang" }]);
  await db.insert(s.rooms).values(["1", "2", "3", "4", "5"].map((r) => ({ id: `A${r}`, propertyId: "A", name: `A${r}`, openedOn: "2026-01-01" })).concat({ id: "B1", propertyId: "B", name: "B1", openedOn: "2026-01-01" }));
  await db.insert(s.userPropertyAccess).values([cskh, mgr].map((u) => ({ userId: u.id, propertyId: "A" })));
  const b = (id: string, roomId: string, guestName: string, i: string, o: string, extra: object = {}) => ({
    id, source: "MANUAL" as const, propertyId: roomId[0], roomId, channel: "Dayladau", guestName, status: "CONFIRMED" as const,
    checkIn: i.slice(0, 10), checkOut: o.slice(0, 10), checkInAt: at(i), checkOutAt: at(o), ...extra,
  });
  const old = (n: number, m: string, phone: string) => b(`old${n}`, "A5", "Lan", `2026-${m}-01T14:00`, `2026-${m}-02T12:00`, { rawPayload: { guest_id: "g1", guest: { phone } } });
  await db.insert(s.bookings).values([
    b("p1", "A1", "Trước 1", "2026-12-22T14:00", "2026-12-23T11:00"), b("n1", "A1", "Sau 1", "2026-12-23T14:00", "2026-12-24T12:00"),
    b("p2", "A2", "Trước 2", "2026-12-22T14:00", "2026-12-23T11:00"), b("n2", "A2", "Sau 2", "2026-12-23T14:30", "2026-12-24T12:00"),
    b("p3", "A3", "Trước 3", "2026-12-22T14:00", "2026-12-23T16:00"), b("n3", "A3", "Sau 3", "2026-12-23T20:00", "2026-12-24T12:00"),
    b("p4", "A4", "Mai", "2026-12-23T08:00", "2026-12-23T15:00"), b("n4", "A4", "Mai", "2026-12-23T15:00", "2026-12-23T18:00"),
    b("late", "A5", "Đêm", "2026-12-24T01:00", "2026-12-24T09:00"),
    b("other", "B1", "Khách B", "2026-12-23T15:00", "2026-12-24T12:00"),
    old(1, "08", "84912xxxxxx"), old(2, "09", "84912345678"), old(3, "10", "84912xxxxxx"),
  ]);
  const t = { assignedById: "SYSTEM", propertyId: "A" };
  await db.insert(s.tasks).values([
    { ...t, id: "c1", type: "CLEANING", title: "Dọn A1", roomId: "A1", bookingId: "p1", dueAt: at("2026-12-23T14:00"), status: "DONE", completedAt: at("2026-12-23T12:30") },
    { ...t, id: "c2", type: "CLEANING", title: "Dọn A2", roomId: "A2", bookingId: "p2", dueAt: at("2026-12-23T14:30") },
    { ...t, id: "c3", type: "CLEANING", title: "Dọn A3", roomId: "A3", bookingId: "p3", dueAt: at("2026-12-23T18:00") },
    { ...t, id: "r1", type: "BAD_REVIEW", title: "Xử lý đánh giá 2★ – Kate (phòng A2)", roomId: "A2", dueAt: at("2026-12-22T18:00"),
      description: 'Khách Kate trả phòng 20/12/2026, listing X.\nĐiểm: tổng thể 2, sạch sẽ 1.\nNhận xét: "- tường ẩm\n- máy chiếu mờ"\nViệc cần làm: trả lời.' },
    { ...t, id: "r2", propertyId: "B", type: "BAD_REVIEW", title: "Xử lý đánh giá 1★ – Khách B", dueAt: at("2026-12-22T18:00") },
  ]);
});

describe("trang chính CSKH", () => {
  it("mỗi vai trò về đúng trang chính", () => {
    expect(homeOf(cskh)).toBe("/cskh");
    expect(homeOf(mgr)).toBe("/daily-report");
    expect(homeOf({ role: "HOUSEKEEPER", position: "CLEANER" })).toBe("/don-dep");
    expect(homeOf({ role: "ADMIN" })).toBe("/");
    expect(canViewCskhHome(mgr)).toBe(false);
  });

  it("khách sắp vào kèm tình trạng phòng, chỉ cơ sở được giao", async () => {
    const f = await guestFlow(db, cskh, ["A", "B"], NOW);
    const got = Object.fromEntries(f.arrivals.next.map((a) => [a.bookingId, a]));
    expect(Object.keys(got)).toEqual(["n1", "n2", "n4", "n3"]);
    expect(got.n1).toMatchObject({ inMin: 60, urgent: false, room: { ready: true, label: "Đã dọn" } });
    expect(got.n2).toMatchObject({ urgent: true, room: { ready: false } });
    expect(got.n3).toMatchObject({ urgent: false, room: { ready: false, label: "Khách trước ra 16:00" } });
    expect(got.n4.room).toMatchObject({ ready: true, label: "Khách ở tiếp" });
    expect(f.urgent).toBe(1);
    expect(f.arrivals.past.map((a) => a.bookingId)).toEqual(["p4"]);
    expect(f.departures.next.map((d) => d.bookingId)).toEqual(["p4", "p3", "n4"]);
    expect(f.departures.past).toHaveLength(2);
    await expect(guestFlow(db, mgr, ["A"], NOW)).rejects.toThrow();
  });

  it("khách tới giờ mà phòng chưa xong vẫn ở đầu danh sách 60 phút", async () => {
    const f = await guestFlow(db, cskh, ["A"], at("2026-12-23T15:00"));
    expect(f.arrivals.next[0]).toMatchObject({ bookingId: "n2", inMin: -30, urgent: true });
  });

  it("ca tối thấy cả khách rạng sáng tới 8:00", async () => {
    expect(flowEnd(NOW)).toEqual(at("2026-12-24T00:00"));
    expect(flowEnd(at("2026-12-23T18:00"))).toEqual(at("2026-12-24T08:00"));
    expect(flowEnd(at("2026-12-24T02:00"))).toEqual(at("2026-12-25T00:00"));
    expect((await guestFlow(db, cskh, ["A"], at("2026-12-23T18:00"))).arrivals.next.map((a) => a.bookingId)).toEqual(["n3", "late"]);
  });

  it("đóng đánh giá thấp phải ghi cách xử lý và lưu lại", async () => {
    const [r, ...rest] = await openReviews(db, cskh, ["A", "B"], NOW);
    expect(rest).toHaveLength(0);
    expect(r).toMatchObject({ id: "r1", stars: "2", guest: "Kate", comment: "- tường ẩm\n- máy chiếu mờ", overdue: true });
    await expect(resolveReview(db, cskh, "r1", "  ", NOW)).rejects.toThrow(/xử lý/);
    await expect(resolveReview(db, cskh, "r2", "xong", NOW)).rejects.toThrow();
    await expect(resolveReview(db, cskh, "c2", "xong", NOW)).rejects.toThrow();
    await resolveReview(db, cskh, "r1", "Đã trả lời khách", NOW);
    expect(await openReviews(db, cskh, ["A"], NOW)).toHaveLength(0);
    const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, "r1"));
    expect(t).toMatchObject({ status: "DONE", completedById: "k" });
    expect(t.description).toContain("Đã xử lý (Toàn, 13:00 23/12/2026): Đã trả lời khách");
  });

  it("khách quen cần gọi có số đầy đủ khi một đơn không bị che", async () => {
    const c = await guestsToCall(db, cskh, null, 5, NOW);
    expect(c.total).toBe(1);
    expect(c.rows[0]).toMatchObject({ name: "Lan", visits: 3, phone: { tel: "+84912345678" } });
    expect((await guestsToCall(db, cskh, "B", 5, NOW)).total).toBe(0);
    await expect(guestsToCall(db, mgr, null, 5, NOW)).rejects.toThrow();
  });

  it("tab Dọn dẹp: mọi cơ sở được giao, tách phòng đã dọn, chưa dọn và khách chưa trả", async () => {
    const list = await cskhCleaning(db, cskh, [{ id: "A", name: "Vạn Phúc" }, { id: "B", name: "Đỗ Quang" }], NOW);
    expect(list.map((p) => p.id)).toEqual(["A"]);
    expect(list[0].tiles.map((x) => [x.roomName, x.group])).toEqual([["A2", "todo"], ["A1", "done"], ["A3", "staying"]]);
    expect(list[0].count).toEqual({ done: 1, todo: 1, staying: 1, missed: 0 });
    expect(cleanGroup({ state: "doing", checkoutAt: at("2026-12-23T16:00") }, NOW)).toBe("todo"); // khách ra sớm, đang dọn
    await expect(cskhCleaning(db, mgr, [{ id: "A", name: "" }], NOW)).rejects.toThrow();
  });
});
