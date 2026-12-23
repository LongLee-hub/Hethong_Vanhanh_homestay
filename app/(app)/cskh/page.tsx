// Trang chính của CSKH: việc trong ca trên một màn. Khách nhận và trả phòng, sự cố đang mở, đánh giá thấp, khách quen cần gọi. Báo cáo cuối ca nằm ở Chấm công, ghi lúc kết thúc ca.
// Không hiện số tiền (CSKH không xem tiền). Admin mở được để xem CSKH thấy gì.
import { Suspense } from "react";
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { NoAccess } from "@/components/NoAccess";
import { OpenDetailsButton } from "@/components/OpenDetailsButton";
import { requireUser } from "@/lib/server";
import { dayVN, hmVN } from "@/lib/services/cleaning";
import { canViewCskhHome, guestFlow, openReviews, SOON_MIN, type ArrivalRow, type DepartureRow, type OpenReview } from "@/lib/services/cskh-home";
import { guestsToCall } from "@/lib/services/guest-returns";
import { priceDuties } from "@/lib/services/pricing";
import { myNotifications } from "@/lib/services/notify";
import { LATE_PREFIX } from "@/lib/services/supervisor";
import { isCskhDayShift, listIncidents } from "@/lib/services/work-reports";
import { lastHandover, openCskhShift } from "@/lib/services/cskh-shift";
import { IncidentPanel, propsAndRooms } from "../bao-cao-cong-viec/panels";
import { markReadAction } from "../don-dep/actions";
import { resolveReviewAction } from "./actions";

const FLOW_SHOWN = 10;
const REVIEWS_SHOWN = 4;
const CALLS_SHOWN = 6;
const DOW = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

type Calls = ReturnType<typeof guestsToCall>;

/** "còn 25 phút", "trễ 10 phút" (tới giờ mà phòng chưa xong); xa hơn 2 giờ thì không cần. */
const left = (m: number) => (m < 0 ? `trễ ${-m} phút` : m <= SOON_MIN ? `còn ${m} phút` : null);

function FlowRow({ r, name, today, children, urgent }: { r: ArrivalRow | DepartureRow; name: string; today: string; children: React.ReactNode; urgent?: boolean }) {
  const soon = r.inMin >= 0 || urgent ? left(r.inMin) : null;
  return (
    <li className="ck-row" data-urgent={urgent || undefined}>
      <div className="ck-time"><b className="num">{hmVN(r.at)}</b>{dayVN(r.at) !== today ? <span>sáng mai</span> : soon && <span>{soon}</span>}</div>
      <div className="ck-main"><b>{r.roomName}</b><span>{r.guestName ?? "Khách chưa có tên"}{r.hourly ? ", theo giờ" : ""}</span><span>{name}</span></div>
      {children}
    </li>
  );
}

function Rows<T extends { bookingId: string }>({ next, past, render, empty, pastLabel }: { next: T[]; past: T[]; render: (r: T) => React.ReactNode; empty: string; pastLabel: string }) {
  return (
    <>
      {next.length ? <ul className="ck-list">{next.slice(0, FLOW_SHOWN).map(render)}</ul> : <p className="small muted">{empty}</p>}
      {next.length > FLOW_SHOWN && <details className="ck-more"><summary>Xem thêm {next.length - FLOW_SHOWN} lượt</summary><ul className="ck-list">{next.slice(FLOW_SHOWN).map(render)}</ul></details>}
      {past.length > 0 && <details className="ck-more"><summary>{pastLabel} ({past.length})</summary><ul className="ck-list">{past.map(render)}</ul></details>}
    </>
  );
}

function ReviewRow({ r }: { r: OpenReview }) {
  return (
    <li>
      <details>
        <summary className="ck-review">
          {r.stars && <span className="ck-stars num" aria-label={`${r.stars} sao`}>{r.stars}★</span>}
          <span className="ck-main"><b>{r.guest ?? r.title}</b><span>{[r.roomName, r.propertyName].filter(Boolean).join(", ")}</span>{r.comment && <span className="ck-quote">{r.comment}</span>}</span>
          <span className={`pill ${r.overdue ? "bad" : "warn"}`}>{r.overdue ? "Quá hạn" : `Hạn ${D.formatDateVN(dayVN(r.dueAt)).slice(0, 5)}`}</span>
        </summary>
        <div className="room-actions">
          <p className="ck-full">{r.comment ?? "Khách không viết nhận xét."}</p>
          {r.scores && <p className="small muted ck-full">Điểm: {r.scores}</p>}
          <ActionForm action={resolveReviewAction} submit="Đã xử lý xong" okText="Đã đóng">
            <input type="hidden" name="id" value={r.id} />
            <label className="field full"><span>Đã xử lý thế nào</span><textarea name="note" id={`rv-${r.id}`} rows={2} required placeholder="Ví dụ: đã trả lời khách, báo giám sát thay chăn gối" /></label>
          </ActionForm>
        </div>
      </details>
    </li>
  );
}

async function CallCount({ calls }: { calls: Calls }) {
  return <>{(await calls).total}</>;
}

async function CallList({ calls, names, listHref }: { calls: Calls; names: Record<string, string>; listHref: string }) {
  const { rows, total } = await calls;
  if (!rows.length) return <p className="small muted">Không có khách quen nào quá 30 ngày chưa quay lại.</p>;
  return (
    <>
      <ul className="ck-list">
        {rows.map((g) => (
          <li key={g.guestId} className="ck-row ck-call">
            <div className="ck-main">
              <Link href={`/khach-quay-lai/${encodeURIComponent(g.guestId)}`}><b>{g.name}</b></Link>
              <span>{g.visits} lượt, hay ở {names[g.favorite] ?? "cơ sở khác"}</span><span>{g.daysSince} ngày chưa quay lại</span>
            </div>
            {g.phone?.tel ? <a className="btn sm num" href={`tel:${g.phone.tel}`} aria-label={`Gọi ${g.name}`}>{g.phone.local}</a>
              : <span className="small muted">{g.phone ? "Số bị che, nhắn qua Dayladau" : "Chưa có số"}</span>}
          </li>
        ))}
      </ul>
      {total > rows.length && <p className="ck-foot"><Link href={listHref}>Xem cả {total} khách</Link></p>}
    </>
  );
}

export default async function CskhHome({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!canViewCskhHome(user)) return <NoAccess />;
  const sp = await searchParams;
  const db = getDb();
  const now = new Date();
  const today = D.todayVN(now);
  const { props, roomList } = await propsAndRooms(db, user, today);
  if (!props.length) return <><div className="topbar"><h1>Việc trong ca</h1></div><div className="empty">Bạn chưa được giao cơ sở nào. Nhờ Admin giao cơ sở ở trang Tài khoản.</div></>;

  const only = props.some((p) => p.id === sp.p) ? sp.p : null;
  const shown = only ? props.filter((p) => p.id === only) : props;
  const ids = shown.map((p) => p.id);
  const out = sp.x === "tra";
  const names = Object.fromEntries(props.map((p) => [p.id, p.name]));
  // Tính từ lịch sử 180 ngày nên tải sau, không giữ cả trang lại
  const calls = guestsToCall(db, user, only, CALLS_SHOWN, now);
  calls.catch(() => {});
  const [flow, reviews, open, notes, price, shift, handover] = await Promise.all([guestFlow(db, user, ids, now), openReviews(db, user, ids, now), listIncidents(db, user, { openOnly: true }, now), myNotifications(db, user, { unreadOnly: true, limit: 50 }), priceDuties(db, user, now), openCskhShift(db, user, now), lastHandover(db, user, now)]);
  // Phòng có thể trễ do giám sát buồng phòng báo sang trong ngày
  const lateNotes = notes.filter((n) => n.key.startsWith(LATE_PREFIX) && dayVN(n.createdAt) === today);
  const incidents = open.filter((i) => ids.includes(i.propertyId)).length;
  const href = (o: { p?: string | null; x?: boolean }) => {
    const q = new URLSearchParams();
    const p = o.p === undefined ? only : o.p;
    if (p) q.set("p", p);
    if (o.x ?? out) q.set("x", "tra");
    return `/cskh${q.size ? `?${q}` : ""}`;
  };
  const until = dayVN(flow.end) !== today && hmVN(flow.end) !== "00:00" ? "đến 8:00 sáng mai" : "đến hết hôm nay";

  return (
    <>
      <AutoRefresh seconds={180} />
      <div className="topbar ck-top">
        <div>
          <h1>Việc trong ca</h1>
          <p className="small muted" style={{ margin: "4px 0 0" }}>{isCskhDayShift(now) ? "Ca sáng 8:00–17:00" : "Ca tối 17:00–8:00"}, {DOW[new Date(`${today}T00:00:00Z`).getUTCDay()]} {D.formatDateVN(today)}</p>
        </div>
        <span className="spacer" />
        <OpenDetailsButton target="ghi-su-co">Ghi sự cố</OpenDetailsButton>
      </div>

      {props.length > 1 && (
        <nav className="chips clean-props cg-props" aria-label="Chọn cơ sở">
          <Link className="chip" aria-pressed={!only} href={href({ p: null })}>Tất cả cơ sở</Link>
          {props.map((p) => <Link key={p.id} className="chip" aria-pressed={p.id === only} href={href({ p: p.id })}>{p.name}</Link>)}
        </nav>
      )}

      {lateNotes.length > 0 && (
        <section className="inbox" aria-label="Giám sát báo phòng có thể trễ">
          <ul>{lateNotes.map((n) => (
            <li key={n.id} data-urgent>
              <a href={n.url ?? "#khach"}><b>{n.title}</b><span className="small">{n.body}</span></a>
              <form action={markReadAction}><input type="hidden" name="id" value={n.id} /><button className="btn sm" aria-label={`Đã xem: ${n.title}`}>Đã xem</button></form>
            </li>
          ))}</ul>
        </section>
      )}

      {user.role !== "ADMIN" && (
        <p className="ck-clock">{shift ? <>Vào ca lúc {hmVN(shift.checkInAt)}. <Link href="/attendance">Kết thúc ca, ghi báo cáo</Link></> : <>Bạn chưa vào ca. <Link href="/attendance">Chấm công vào ca</Link></>}</p>
      )}

      {handover && (
        <section className="ck-hand" aria-label="Bàn giao từ ca trước">
          <b>Bàn giao từ ca trước</b> <span className="small muted">{handover.by}, {hmVN(handover.at)}</span>
          <p>{handover.text}</p>
          {handover.unfinished && <p>Chưa xong: {handover.unfinished}</p>}
        </section>
      )}

      {price.pending > 0 && (
        <Link className="ck-price" href={user.role === "ADMIN" ? "/tasks?v=cskh#gia" : "/tasks#gia"}><b>{price.pending} việc đổi giá OTA cần làm</b><span>Mở Công việc</span></Link>
      )}

      <nav className="ck-queue" aria-label="Việc cần làm">
        <a href="#khach" data-hot={flow.urgent > 0 || undefined}><b className="num">{flow.urgent}</b><span>Khách sắp vào, phòng chưa xong</span></a>
        <a href="#su-co" data-hot={incidents > 0 || undefined}><b className="num">{incidents}</b><span>Sự cố đang mở</span></a>
        <a href="#danh-gia"><b className="num">{reviews.length}</b><span>Đánh giá thấp chưa xử lý</span></a>
        <a href="#khach-quen"><b className="num"><Suspense fallback="…"><CallCount calls={calls} /></Suspense></b><span>Khách quen nên gọi lại</span></a>
      </nav>

      <div className="ck-cols">
        <section className="panel" id="khach" aria-labelledby="h-khach">
          <header>
            <div><h2 id="h-khach">Khách hôm nay</h2><p>Từ bây giờ {until}</p></div>
            <nav className="sched-seg" aria-label="Nhận hay trả phòng">
              <Link href={href({ x: false })} aria-current={!out ? "page" : undefined} scroll={false}>Nhận phòng {flow.arrivals.next.length}</Link>
              <Link href={href({ x: true })} aria-current={out ? "page" : undefined} scroll={false}>Trả phòng {flow.departures.next.length}</Link>
            </nav>
          </header>
          {out ? (
            <Rows next={flow.departures.next} past={flow.departures.past} empty="Không còn khách trả phòng." pastLabel="Đã qua giờ trả"
              render={(r) => <FlowRow key={r.bookingId} r={r} name={names[r.propertyId]} today={today}>
                <span className="small muted ck-end">{r.nextAt ? `Khách sau vào ${hmVN(r.nextAt)}${dayVN(r.nextAt) === dayVN(r.at) ? "" : ` ${D.formatDateVN(dayVN(r.nextAt)).slice(0, 5)}`}` : "Chưa có khách sau"}</span>
              </FlowRow>} />
          ) : (
            <Rows next={flow.arrivals.next} past={flow.arrivals.past} empty="Không còn khách nhận phòng." pastLabel="Đã qua giờ nhận"
              render={(r) => <FlowRow key={r.bookingId} r={r} name={names[r.propertyId]} today={today} urgent={r.urgent}>
                {r.inMin >= 0 || r.urgent ? <span className={`pill ck-end ${r.urgent ? "bad" : r.room.tone}`}>{r.room.label}</span> : null}
              </FlowRow>} />
          )}
        </section>

        <div className="ck-side">
          <IncidentPanel db={db} user={user} props={shown} roomList={roomList.filter((r) => ids.includes(r.propertyId))} />

          <section className="panel" id="danh-gia" aria-labelledby="h-danh-gia">
            <header><h2 id="h-danh-gia">Đánh giá thấp cần xử lý</h2><span className="small muted">{reviews.length} đánh giá</span></header>
            {reviews.length ? <ul className="room-list">{reviews.slice(0, REVIEWS_SHOWN).map((r) => <ReviewRow key={r.id} r={r} />)}</ul> : <p className="small muted">Không còn đánh giá thấp nào chờ xử lý.</p>}
            {reviews.length > REVIEWS_SHOWN && <details className="ck-more"><summary>Xem thêm {reviews.length - REVIEWS_SHOWN} đánh giá</summary><ul className="room-list">{reviews.slice(REVIEWS_SHOWN).map((r) => <ReviewRow key={r.id} r={r} />)}</ul></details>}
          </section>

          <section className="panel" id="khach-quen" aria-labelledby="h-quen">
            <header><div><h2 id="h-quen">Khách quen nên gọi mời lại</h2><p>Từng ở từ 3 lượt, đã quá 30 ngày chưa quay lại</p></div></header>
            <Suspense fallback={<p className="small muted">Đang tính từ lịch sử đặt phòng…</p>}><CallList calls={calls} names={names} listHref={`/khach-quay-lai${only ? `?p=${only}` : ""}`} /></Suspense>
          </section>
        </div>

      </div>
    </>
  );
}
