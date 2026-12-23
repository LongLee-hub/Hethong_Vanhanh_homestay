// Tab Dọn dẹp của CSKH: phòng nào đã dọn, phòng nào chưa, ở mọi cơ sở cùng lúc. Lịch ra vào ở tab bên cạnh (/don-dep/lich).
import Link from "next/link";
import * as D from "@/lib/domain";
import type { DB } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/access";
import { AutoRefresh } from "@/components/AutoRefresh";
import { dayVN, hmVN, roomShort } from "@/lib/services/cleaning";
import { cskhCleaning, type CleanGroup, type CleanTile } from "@/lib/services/cskh-home";
import { propsAndRooms } from "../bao-cao-cong-viec/panels";
import { CleanNav } from "./nav";

const GROUPS: [CleanGroup, string][] = [["todo", "Chưa dọn xong"], ["done", "Đã dọn"], ["staying", "Khách chưa trả"], ["missed", "Chưa xác nhận dọn"]];

/** Giờ, kèm ngày khi không phải hôm nay. */
const when = (d: Date, today: string) => (dayVN(d) === today ? hmVN(d) : `${hmVN(d)} ${D.formatDateVN(dayVN(d)).slice(0, 5)}`);

function lines(t: CleanTile, today: string): [string, string] {
  const next = t.nextAt ? `Khách vào ${when(t.nextAt, today)}` : "Chưa có khách hôm nay";
  const out = t.outAt ? `ra ${when(t.outAt, today)}` : "";
  if (t.group === "done") return [t.doneAt ? `Xong ${when(t.doneAt, today)}` : "Đã dọn", next];
  if (t.group === "staying") return [`Khách ${out}`, next];
  if (t.group === "missed") return [`Khách trước ${out}`, "Khách mới đã vào"];
  return [`${t.state === "doing" ? "Đang dọn" : t.state === "urgent" ? "Cần dọn ngay" : "Chưa dọn"}${out ? `, ${out}` : ""}`, next];
}

export async function CskhCleaning({ db, user, sp }: { db: DB; user: SessionUser; sp: Record<string, string> }) {
  const now = new Date();
  const today = D.todayVN(now);
  const { props } = await propsAndRooms(db, user, today);
  const only = props.some((p) => p.id === sp.p) ? sp.p : null;
  const state = GROUPS.find(([k]) => k === sp.t)?.[0] ?? null;
  const list = await cskhCleaning(db, user, only ? props.filter((p) => p.id === only) : props, now);
  const total = (k: CleanGroup) => list.reduce((n, p) => n + p.count[k], 0);
  const href = (o: { p?: string | null; t?: string | null }) => {
    const q = new URLSearchParams();
    if (user.role === "ADMIN") q.set("v", "cskh");
    const p = o.p === undefined ? only : o.p;
    const t = o.t === undefined ? state : o.t;
    if (p) q.set("p", p);
    if (t) q.set("t", t);
    return `/don-dep${q.size ? `?${q}` : ""}`;
  };
  const shown = list.map((p) => ({ ...p, tiles: state ? p.tiles.filter((t) => t.group === state) : p.tiles })).filter((p) => p.tiles.length);
  return (
    <>
      <AutoRefresh seconds={120} />
      <div className="topbar"><div><h1>Dọn dẹp</h1><p className="small muted" style={{ margin: "4px 0 0" }}>Hôm nay {D.formatDateVN(today)}, theo checklist của buồng phòng</p></div></div>
      <CleanNav current="overview" cskh />
      {props.length > 1 && (
        <nav className="chips clean-props cg-props" aria-label="Chọn cơ sở">
          <Link className="chip" aria-pressed={!only} href={href({ p: null })}>Tất cả cơ sở</Link>
          {props.map((p) => <Link key={p.id} className="chip" aria-pressed={p.id === only} href={href({ p: p.id })}>{p.name}</Link>)}
        </nav>
      )}
      <nav className="ck-queue cr-filter" aria-label="Lọc theo tình trạng dọn">
        {GROUPS.map(([k, label]) => <Link key={k} href={href({ t: state === k ? null : k })} aria-current={state === k ? "true" : undefined} data-group={k} scroll={false}><b className="num">{total(k)}</b><span>{label}</span></Link>)}
      </nav>
      {state && <p className="small" style={{ marginTop: 0 }}>Đang lọc: {GROUPS.find(([k]) => k === state)![1].toLowerCase()}. <Link href={href({ t: null })} scroll={false}>Xem tất cả</Link></p>}
      {shown.length ? (
        <div className="cr-props">
          {shown.map((p) => (
            <section key={p.id} className="panel cr-prop" aria-labelledby={`cr-${p.id}`}>
              <header><h2 id={`cr-${p.id}`}>{p.name}</h2><span className="small muted">Đã dọn {p.count.done}/{p.count.done + p.count.todo + p.count.missed}</span></header>
              <ul className="cr-tiles">
                {p.tiles.map((t) => {
                  const [a, b] = lines(t, today);
                  return <li key={t.taskId}><Link href={`/don-dep/${t.taskId}`} data-group={t.group} data-urgent={t.state === "urgent" || undefined} title={t.roomName}><b>{roomShort(t.roomName)}</b><span>{a}</span><span>{b}</span></Link></li>;
                })}
              </ul>
            </section>
          ))}
        </div>
      ) : <div className="empty">{state ? "Không có phòng nào ở tình trạng này." : "Hôm nay không có phòng cần dọn."}</div>}
    </>
  );
}
