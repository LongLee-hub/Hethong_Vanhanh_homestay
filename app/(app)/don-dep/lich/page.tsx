import Link from "next/link";
import { asc, inArray } from "drizzle-orm";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { properties } from "@/lib/db/schema";
import { can } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { hmVN, dayVN, myShiftsToday, roomSchedule, STATE_LABEL, weekStart, workablePropertyIds, type CleanTurn, type RoomSchedule, type ScheduleStay } from "@/lib/services/cleaning";
import { CleanNav } from "../nav";

// Lịch ra vào cho buồng phòng: giờ nhận / trả thật của từng booking, khách theo giờ tách riêng,
// mỗi lượt dọn có hạn xong = giờ khách kế tiếp vào − số phút đệm. Xem theo ngày (trục giờ) hoặc theo tuần.

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const dow = (d: string) => DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];
const at = (date: string, hm: string) => new Date(`${date}T${hm}:00+07:00`);
const HOUR = 3600_000;
const STATE: Record<CleanTurn["state"], [string, string]> = {
  done: [STATE_LABEL.done, "ok"], urgent: [STATE_LABEL.urgent, "bad"], doing: [STATE_LABEL.doing, "fc"], todo: [STATE_LABEL.todo, ""], missed: ["Quá giờ", "warn"],
  upcoming: ["Sắp tới", ""], none: ["Chưa có việc dọn", "warn"],
};
const dur = (m: number) => (m <= 0 ? "Không còn thời gian" : m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ${m % 60 ? ` ${m % 60}` : ""}`);
const kindOf = (t: CleanTurn) => `${t.outHourly ? "Theo giờ" : "Qua đêm"} → ${t.nextAt ? (t.nextHourly ? "Theo giờ" : "Qua đêm") : "Chưa có khách"}`;
/** Giờ, kèm ngày khi khác ngày đang xem. */
const when = (d: Date, day: string) => (dayVN(d) === day ? hmVN(d) : `${dow(dayVN(d))} ${D.formatDateVN(dayVN(d)).slice(0, 5)} ${hmVN(d)}`);
const pctStyle = (a: number, b: number) => ({ left: `${(a * 100).toFixed(3)}%`, width: `${(Math.max(b - a, 0) * 100).toFixed(3)}%` });

export default async function CleaningCalendar({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!can(user, "workTask")) return <NoAccess />;
  const sp = await searchParams;
  const db = getDb();
  const now = new Date();
  const today = D.todayVN(now);
  const [workable, shifts] = await Promise.all([workablePropertyIds(db, user, today), myShiftsToday(db, user, today)]);
  const props = workable.length ? await db.select({ id: properties.id, name: properties.name }).from(properties).where(inArray(properties.id, workable)).orderBy(asc(properties.name)) : [];
  if (!props.length) return <NoAccess />;
  const pid = props.some((p) => p.id === sp.p) ? sp.p : (shifts[0]?.propertyId ?? props[0].id);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp.d ?? "") ? sp.d : today;
  const week = sp.v === "tuan";
  const from = week ? weekStart(day) : day;
  const to = week ? D.addDays(from, 6) : day;
  const { rooms, bufferMinutes } = await roomSchedule(db, user, pid, from, to, now);
  const link = (o: { d?: string; v?: "tuan" | "ngay"; p?: string }) => {
    const v = o.v ?? (week ? "tuan" : "ngay");
    return `/don-dep/lich?p=${o.p ?? pid}&d=${o.d ?? day}${v === "tuan" ? "&v=tuan" : ""}`;
  };
  const step = week ? 7 : 1;
  const propName = props.find((p) => p.id === pid)?.name;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Lịch ra vào</h1>
          <p className="small muted">{propName}: {week ? `tuần ${D.formatDateVN(from)} – ${D.formatDateVN(to)}` : `${dow(day)} ${D.formatDateVN(day)}${day === today ? " (hôm nay)" : ""}`}</p>
        </div>
        <div className="sched-tools">
          <div className="month-step">
            <Link className="btn" href={link({ d: D.addDays(day, -step) })} aria-label={week ? "Tuần trước" : "Ngày trước"}>‹</Link>
            <Link className="step-label" href={link({ d: today })}>{week ? "Tuần này" : "Hôm nay"}</Link>
            <Link className="btn" href={link({ d: D.addDays(day, step) })} aria-label={week ? "Tuần sau" : "Ngày sau"}>›</Link>
          </div>
          <nav className="sched-seg" aria-label="Kiểu xem">
            <Link href={link({ v: "ngay" })} aria-current={!week ? "page" : undefined}>Ngày</Link>
            <Link href={link({ v: "tuan" })} aria-current={week ? "page" : undefined}>Tuần</Link>
          </nav>
        </div>
      </div>
      <CleanNav current="calendar" p={pid} manage={can(user, "editChecklist")} />
      {props.length > 1 && (
        <nav className="chips clean-props" aria-label="Chọn cơ sở">
          {props.map((p) => <Link key={p.id} className="chip" aria-pressed={p.id === pid} href={link({ p: p.id })}>{p.name}</Link>)}
        </nav>
      )}
      {week
        ? <WeekView rooms={rooms} days={D.eachDay(from, to)} today={today} now={now} dayLink={(d) => link({ d, v: "ngay" })} />
        : <DayView rooms={rooms} day={day} today={today} now={now} buffer={bufferMinutes} />}
    </>
  );
}

function Legend({ week }: { week?: boolean }) {
  return (
    <div className="sched-legend small">
      <span><i className="sw stay" />Khách qua đêm</span>
      <span><i className="sw stay hourly" />Khách theo giờ</span>
      {!week && <span><i className="sw clean" />Khung dọn (đến hạn)</span>}
      <span><i className="sw edge in" />Vào</span>
      <span><i className="sw edge out" />Ra</span>
      {week && <span><b className="sched-qv">QV×2</b>Số lượt quay vòng trong ngày</span>}
    </div>
  );
}

// ---------- Ngày: trục giờ ----------
function DayView({ rooms, day, today, now, buffer }: { rooms: RoomSchedule[]; day: string; today: string; now: Date; buffer: number }) {
  const dayStart = at(day, "00:00");
  const dayEnd = at(D.addDays(day, 1), "00:00");
  const inDay = (d: Date) => d >= dayStart && d < dayEnd;
  const stays = rooms.flatMap((r) => r.stays);
  const turns = rooms.flatMap((r) => r.turns).filter((t) => inDay(t.outAt));
  // Trục giờ từ 06:00 (sớm hơn nếu có khách ra / vào trước đó) đến 24:00
  const firstHour = Math.min(6, ...[...stays.flatMap((s) => [s.start, s.end]).filter(inDay)].map((d) => Math.floor((d.getTime() - dayStart.getTime()) / HOUR)));
  const span = 24 - firstHour;
  const x = (d: Date) => Math.min(Math.max((d.getTime() - dayStart.getTime()) / HOUR - firstHour, 0), span) / span;
  const hours = Array.from({ length: span }, (_, i) => firstHour + i);
  const nowX = day === today ? x(now) : null;

  const outs = stays.filter((s) => !s.hourly && inDay(s.end));
  const ins = stays.filter((s) => !s.hourly && inDay(s.start));
  const hourly = stays.filter((s) => s.hourly && inDay(s.start));
  const tight = turns.filter((t) => t.minutes !== null && t.minutes <= 30);
  const sorted = [...turns].sort((a, b) => (a.deadline?.getTime() ?? Infinity) - (b.deadline?.getTime() ?? Infinity) || a.outAt.getTime() - b.outAt.getTime());
  const list = (ss: ScheduleStay[], k: "start" | "end") => ss.map((s) => `${rooms.find((r) => r.stays.includes(s))?.roomName} ${hmVN(s[k])}`).join(" · ");

  return (
    <>
      <div className="sched-stats">
        <div className="stat"><span className="lbl"><i className="sw edge out" />Khách qua đêm ra</span><span className="v">{outs.length}</span><span className="s">{list(outs, "end") || "Không có"}</span></div>
        <div className="stat"><span className="lbl"><i className="sw edge in" />Khách qua đêm vào</span><span className="v">{ins.length}</span><span className="s">{list(ins, "start") || "Không có"}</span></div>
        <div className="stat"><span className="lbl"><i className="sw stay hourly" />Khách theo giờ</span><span className="v">{hourly.length} <small>lượt</small></span><span className="s">{hourly.map((s) => `${rooms.find((r) => r.stays.includes(s))?.roomName} ${hmVN(s.start)}–${hmVN(s.end)}`).join(" · ") || "Không có"}</span></div>
        <div className="stat sched-stat-dark"><span className="lbl">Lượt dọn trong ngày</span><span className="v">{turns.length}</span><span className="s">{tight.length ? `${tight.length} lượt chỉ còn ≤ 30 phút để dọn` : "Không có lượt gấp"}</span></div>
      </div>

      <section className="panel sched-panel">
        <header className="sched-head">
          <h2>Phòng theo giờ</h2>
          <Legend />
        </header>
        <div className="sched-scroll">
          <div className="sched-board" style={{ minWidth: Math.max(720, span * 52 + 96) }}>
            <div className="sched-row sched-axis">
              <div className="sched-room small muted">Phòng</div>
              <div className="sched-track">
                {hours.map((hh) => <span key={hh} style={{ left: `${(((hh - firstHour) / span) * 100).toFixed(3)}%` }}>{String(hh).padStart(2, "0")}:00</span>)}
              </div>
            </div>
            <div className="sched-body" style={{ ["--cols" as string]: span }}>
              {nowX !== null && <div className="sched-now" style={{ left: `calc(var(--room-w) + (100% - var(--room-w)) * ${nowX.toFixed(4)})` }}><b>{hmVN(now)}</b></div>}
              {rooms.map((r) => {
                const rt = r.turns.filter((t) => inDay(t.outAt));
                return (
                  <div key={r.roomId} className="sched-row">
                    <div className="sched-room">
                      <b>{r.roomName}</b>
                      <span className={`small ${rt.length > 1 ? "warn-t" : "muted"}`}>{rt.length ? `${rt.length} lượt dọn` : r.stays.some((s) => s.start < dayStart && s.end >= dayEnd) ? "Khách ở tiếp" : r.stays.length ? "" : "Trống"}</span>
                    </div>
                    <div className="sched-track hours">
                      {r.stays.map((s) => {
                        const a = x(s.start), b = x(s.end);
                        if (b <= a) return null;
                        const startsIn = inDay(s.start), endsIn = inDay(s.end);
                        const sub = s.hourly ? `${hmVN(s.start)}–${hmVN(s.end)}` : startsIn ? `vào ${hmVN(s.start)}${endsIn ? ` · ra ${hmVN(s.end)}` : ""}` : endsIn ? `ra ${hmVN(s.end)}` : `ở tiếp · ra ${when(s.end, day)}`;
                        return (
                          <div key={s.bookingId} className={`sched-blk stay${s.hourly ? " hourly" : ""}`} data-in={startsIn || undefined} data-out={endsIn || undefined}
                            style={pctStyle(a, b)} title={`${s.hourly ? "Theo giờ · " : ""}${s.guestName ?? "Khách"} · ${when(s.start, day)} → ${when(s.end, day)} · ${s.channel}`}>
                            <b>{s.hourly ? "Giờ · " : ""}{s.guestName ?? "Khách"}</b><span>{sub}</span>
                          </div>
                        );
                      })}
                      {rt.map((t) => {
                        const end = t.deadline && t.deadline < dayEnd ? t.deadline : dayEnd;
                        const a = x(t.outAt), b = Math.max(x(end), a + 0.012);
                        const short = b - a < 0.05;
                        const sub = t.deadline ? (t.deadline < dayEnd ? (short ? hmVN(t.deadline) : `hạn ${hmVN(t.deadline)}`) : `hạn ${when(t.deadline, day)}`) : "chưa có khách mới";
                        return (
                          <div key={t.bookingId} className="sched-blk clean" data-tight={t.minutes !== null && t.minutes <= 30 ? true : undefined}
                            style={pctStyle(a, b)} title={`Dọn ${r.roomName}: khách ra ${hmVN(t.outAt)}${t.deadline ? `, xong trước ${when(t.deadline, day)} (khách vào ${when(t.nextAt!, day)})` : ""}`}>
                            <b>Dọn</b><span>{sub}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <p className="small muted sched-note">Giờ lấy đúng giờ nhận / trả của từng booking. Hạn dọn = giờ khách kế tiếp vào − {buffer} phút.</p>
      </section>

      <section className="panel sched-panel">
        <header className="sched-head"><h2>Lượt dọn {day === today ? "hôm nay" : `ngày ${D.formatDateVN(day)}`} · xếp theo hạn</h2><span className="small muted">Một phòng có thể có nhiều lượt dọn trong ngày</span></header>
        {sorted.length ? (
          <ul className="sched-turns">
            {sorted.map((t) => {
              const [label, tone] = STATE[t.state];
              const hot = t.minutes !== null && t.minutes <= 30;
              const body = (
                <>
                  <div className="sched-dl"><span className="small muted">{t.deadline ? "Xong trước" : "Khách ra"}</span><b className={hot ? "neg" : undefined}>{t.deadline ? when(t.deadline, day) : hmVN(t.outAt)}</b></div>
                  <div className="sched-turn-main">
                    <div className="sched-turn-top"><b>{t.roomName}</b><span className="sched-kind">{kindOf(t)}</span></div>
                    <div className="sched-flow small">
                      <span className={`sched-tag ${t.outHourly ? "h" : "out"}`}>{t.outHourly ? "Giờ ra" : "Ra"} {hmVN(t.outAt)}</span>
                      <span>{t.outGuest ?? "Khách"}</span>
                      <span aria-hidden="true">→</span>
                      {t.nextAt
                        ? <><span className={`sched-tag ${t.nextHourly ? "h" : "in"}`}>{t.nextHourly ? "Giờ vào" : "Vào"} {when(t.nextAt, day)}</span><span>{t.nextGuest ?? "Khách"}</span></>
                        : <span className="muted">chưa có khách mới</span>}
                    </div>
                  </div>
                  <div className="sched-turn-end">
                    {t.minutes !== null && <span className={`small ${hot ? "neg" : "muted"}`}>{dur(t.minutes)} để dọn</span>}
                    <span className={`pill ${tone}`}>{label}</span>
                  </div>
                </>
              );
              return <li key={t.bookingId} data-hot={hot || undefined}>{t.taskId ? <Link href={`/don-dep/${t.taskId}`}>{body}</Link> : <div>{body}</div>}</li>;
            })}
          </ul>
        ) : <p className="small muted">Không có khách trả phòng trong ngày.</p>}
      </section>
    </>
  );
}

// ---------- Tuần: 7 cột ngày, thanh đặt đúng giờ ----------
function WeekView({ rooms, days, today, now, dayLink }: { rooms: RoomSchedule[]; days: string[]; today: string; now: Date; dayLink: (d: string) => string }) {
  const start = at(days[0], "00:00");
  const span = days.length * 24;
  const x = (d: Date) => Math.min(Math.max((d.getTime() - start.getTime()) / HOUR, 0), span) / span;
  const end = at(D.addDays(days[days.length - 1], 1), "00:00");
  const inRange = (d: Date) => d >= start && d < end;
  const ti = days.indexOf(today);
  return (
    <section className="panel sched-panel">
      <header className="sched-head"><h2>Lịch phòng 7 ngày</h2><Legend week /></header>
      <div className="sched-scroll">
        <div className="sched-board" style={{ minWidth: 860 }}>
          <div className="sched-row sched-axis week">
            <div className="sched-room small muted">Phòng</div>
            <div className="sched-days">
              {days.map((d) => {
                const n = rooms.reduce((k, r) => k + r.turns.filter((t) => dayVN(t.outAt) === d).length, 0);
                return (
                  <Link key={d} href={dayLink(d)} data-today={d === today || undefined}>
                    <span className="small">{d === today ? "Hôm nay" : dow(d)}</span><b>{d.slice(8)}/{d.slice(5, 7)}</b><span className="small muted">{n ? `${n} lượt dọn` : "—"}</span>
                  </Link>
                );
              })}
            </div>
          </div>
          <div className="sched-body" style={{ ["--cols" as string]: 7 }}>
            {ti >= 0 && <div className="sched-today" style={{ left: `calc(var(--room-w) + (100% - var(--room-w)) * ${(ti / 7).toFixed(4)})` }} />}
            {ti >= 0 && <div className="sched-now" style={{ left: `calc(var(--room-w) + (100% - var(--room-w)) * ${x(now).toFixed(4)})` }} />}
            {rooms.map((r) => {
              // Số lượt quay vòng (khách ra rồi khách khác vào trong cùng ngày) theo từng ngày
              const qv = new Map<string, { n: number; at: Date }>();
              for (const t of r.turns) {
                if (!t.nextAt || dayVN(t.nextAt) !== dayVN(t.outAt) || !inRange(t.outAt)) continue;
                const k = dayVN(t.outAt);
                const cur = qv.get(k);
                qv.set(k, { n: (cur?.n ?? 0) + 1, at: cur && cur.at < t.outAt ? cur.at : t.outAt });
              }
              return (
                <div key={r.roomId} className="sched-row">
                  <div className="sched-room"><b>{r.roomName}</b></div>
                  <div className="sched-track days">
                    {r.stays.map((s) => {
                      const a = x(s.start), b = x(s.end);
                      if (b <= a) return null;
                      const startsIn = inRange(s.start), endsIn = inRange(s.end);
                      const sub = [startsIn && `vào ${hmVN(s.start)}`, endsIn && `ra ${hmVN(s.end)}`].filter(Boolean).join(" · ") || "đang ở";
                      return (
                        <div key={s.bookingId} className={`sched-blk stay${s.hourly ? " hourly" : ""}`} data-in={(!s.hourly && startsIn) || undefined} data-out={(!s.hourly && endsIn) || undefined}
                          style={pctStyle(a, b)} title={`${s.hourly ? "Theo giờ · " : ""}${s.guestName ?? "Khách"} · ${dow(dayVN(s.start))} ${hmVN(s.start)} → ${dow(dayVN(s.end))} ${hmVN(s.end)}`}>
                          {!s.hourly && <><b>{s.guestName ?? "Khách"}</b><span>{sub}</span></>}
                        </div>
                      );
                    })}
                    {[...qv.values()].map((q, i) => (
                      <b key={i} className="sched-qv abs" style={{ left: `calc(${(x(q.at) * 100).toFixed(3)}% - 12px)` }}>{q.n > 1 ? `QV×${q.n}` : "QV"}</b>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <p className="small muted sched-note">Thanh đặt đúng giờ nhận / trả. Ô sọc xanh = khách theo giờ (rê chuột để xem giờ). Bấm vào một ngày để xem chi tiết theo giờ.</p>
    </section>
  );
}
