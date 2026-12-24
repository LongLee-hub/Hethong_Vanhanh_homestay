import Link from "next/link";
import * as D from "@/lib/domain";
import { roomShort } from "@/lib/services/cleaning";
import { channelTone, nowFraction, TURN_LOOK, turnsPerDay, type GridRow } from "@/lib/services/cleaning-grid";
import { GridFit } from "./GridFit";
import { GridFocus } from "./GridFocus";
import { RoomFilter } from "./RoomFilter";

// Lịch lưới phòng × ngày (/don-dep/lich): hàng = phòng nhóm theo cơ sở, cột = ngày.
// Thanh màu = lượt khách (giờ vào → giờ ra thật, màu theo kênh); ô ngày = lượt dọn của khách trả hôm đó và trạng thái dọn.

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const dow = (d: string) => DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];

function GridLegend() {
  return (
    <div className="cg-legend small" aria-label="Chú thích">
      {(["todo", "doing", "done", "urgent", "unreported"] as const).map((k) => <span key={k}><i className="cg-dot" data-tone={TURN_LOOK[k].tone} />{TURN_LOOK[k].label}</span>)}
      <span><i className="cg-dot" data-tone={TURN_LOOK.upcoming.tone} />Chưa tới ngày dọn</span>
      <span className="cg-legend-gap" aria-hidden="true" />
      <span><i className="cg-sw ch-direct" />Trực tiếp / Dayladau</span>
      <span><i className="cg-sw ch-airbnb" />Airbnb</span>
      <span><i className="cg-sw ch-booking" />Booking.com</span>
      <span><i className="cg-sw ch-agoda" />Agoda</span>
      <span><i className="cg-sw hourly" />Theo giờ</span>
    </div>
  );
}

export function CleanGrid({ groups, days, focus, today, now, dayLink }: {
  groups: { id: string; name: string; rows: GridRow[] }[]; days: string[]; focus: string; today: string; now: Date; dayLink: (d: string, p?: string) => string;
}) {
  const all = groups.flatMap((g) => g.rows);
  const perDay = turnsPerDay(all, days);
  const nowX = nowFraction(days, now);
  return (
    <section className="panel cg-panel">
      <GridLegend />
      {all.length ? (
        <div className="cg-scroll" id="cg" style={{ ["--days" as string]: days.length }}>
          <div className="cg-row cg-head">
            <div className="cg-room cg-corner"><RoomFilter target="cg" total={all.length} /><GridFit target="cg" /><GridFocus target="cg" day={focus} days={days.length} /></div>
            {days.map((d, i) => (
              <Link key={d} href={dayLink(d)} className="cg-day" data-day={d} data-past={d < today || undefined} data-today={d === today || undefined} data-weekend={["T7", "CN"].includes(dow(d)) || undefined}>
                <span className="small">{dow(d)}</span>
                <b>{Number(d.slice(8))}{d.slice(8) === "01" || i === 0 ? <small>/{Number(d.slice(5, 7))}</small> : null}</b>
                <span className="cg-day-n">{perDay[i] ? `${perDay[i]} dọn` : "—"}</span>
              </Link>
            ))}
          </div>
          {groups.map((g) => (
            <div key={g.id} className="cg-group" data-group>
              <div className="cg-ghead"><div className="cg-gname"><b>{g.name}</b><span className="small muted">{g.rows.length} phòng</span></div></div>
              {g.rows.map((r) => (
                <div key={r.roomId} className="cg-row" data-q={`${r.roomName} ${g.name}`}>
                  <div className="cg-room">
                    <b>{roomShort(r.roomName)}</b>
                    <span className="small muted" title={r.roomName}>{r.roomName}</span>
                  </div>
                  {r.cells.map((c, i) => {
                    const look = c.state ? TURN_LOOK[c.state] : null;
                    const href = c.taskId ? `/don-dep/${c.taskId}` : c.turns.length || c.arrivals.length || c.hourly.length ? dayLink(c.day, g.id) : null;
                    const body = c.label ? (
                      <span className="cg-cell" data-tone={look?.tone ?? (c.arrivals.length ? "in" : c.hourly.length ? "hourly" : "stay")}>
                        <b>{c.label}</b>{c.time && <span>{c.time}</span>}
                      </span>
                    ) : null;
                    const when = `${r.roomName} · ${dow(c.day)} ${D.formatDateVN(c.day)}`;
                    // Ngày có khách trả: mỗi lượt dọn một thẻ ghi rõ giờ ra và giờ khách sau vào, màu theo trạng thái dọn
                    if (c.lines.length) return (
                      <div key={c.day} className="cg-slot cg-slot-turns" style={{ gridColumn: i + 2 }} data-today={c.day === today || undefined}>
                        {c.lines.map((t, k) => (
                          <Link key={k} href={t.taskId ? `/don-dep/${t.taskId}` : dayLink(c.day, g.id)} className="cg-turn" data-tone={TURN_LOOK[t.state].tone}
                            title={`${when} · ${t.status} · ${t.out} → ${t.next}`}>
                            <b>{t.out}</b><span>{t.next}</span>
                          </Link>
                        ))}
                      </div>
                    );
                    return (
                      <div key={c.day} className="cg-slot" style={{ gridColumn: i + 2 }} data-today={c.day === today || undefined}>
                        {href && body ? <Link href={href} title={`${when} · ${c.label}${c.sub ? ` · ${c.sub}` : ""}`}>{body}</Link> : body}
                      </div>
                    );
                  })}
                  <div className="cg-track" aria-hidden="true">
                    {r.bars.map((b) => (
                      <span key={b.bookingId} className={`cg-bar ch-${channelTone(b.channel)}${b.hourly ? " hourly" : ""}`} data-cut-start={b.cutStart || undefined} data-cut-end={b.cutEnd || undefined}
                        style={{ left: `${(b.left * 100).toFixed(4)}%`, width: `${(b.width * 100).toFixed(4)}%` }} title={b.title}>
                        {!b.hourly && !b.short && b.guest}
                      </span>
                    ))}
                    {nowX !== null && <i className="cg-now" style={{ left: `${(nowX * 100).toFixed(4)}%` }} />}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : <p className="small muted">Chưa có phòng nào để hiện.</p>}
      <p className="small muted sched-note">Thanh màu là lượt khách, đặt đúng giờ vào và giờ ra. Ngày có khách trả phòng hiện mỗi lượt dọn một thẻ: giờ khách ra, giờ khách sau vào, màu là trạng thái dọn. Bấm thẻ để mở việc dọn, bấm ngày để xem theo giờ. Kéo lưới sang trái để xem những ngày trước.</p>
    </section>
  );
}
