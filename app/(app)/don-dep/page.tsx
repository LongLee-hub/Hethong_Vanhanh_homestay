// Tổng quan việc hôm nay của buồng phòng ở một cơ sở: dọn phòng và công việc chung
// (khu vực chung, giặt sấy, kho amenities). Màn đầu tiên nhân viên dọn dẹp thấy khi đăng nhập.
import Link from "next/link";
import { asc, inArray } from "drizzle-orm";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { properties } from "@/lib/db/schema";
import { can } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { AutoRefresh } from "@/components/AutoRefresh";
import { PushToggle } from "@/components/PushToggle";
import { requireUser } from "@/lib/server";
import { cleaningBoard, dayVN, hmVN, myShiftsToday, STATE_LABEL, workablePropertyIds, type BoardRoom } from "@/lib/services/cleaning";
import { areaChecksFor, AREA_STATE_LABEL, type AreaCheckView } from "@/lib/services/area-checks";
import { myNotifications, vapidPublicKey } from "@/lib/services/notify";
import { CleanNav } from "./nav";
import { markReadAction, testPushAction } from "./actions";

const ROOM_PILL = { done: "ok", urgent: "bad", doing: "fc", todo: "", missed: "warn" } as const;
const AREA_PILL = { done: "ok", doing: "fc", todo: "" } as const;
/** Số phòng chưa xong hiện sẵn trên tổng quan; còn lại xem ở trang Dọn phòng. */
const NEXT_ROOMS = 3;

const weekday = (d: string) => new Intl.DateTimeFormat("vi-VN", { weekday: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

function roomLine(r: BoardRoom, today: string) {
  if (r.checkoutOn < today) return `Tồn từ ${D.formatDateVN(r.checkoutOn)}`;
  if (r.nextCheckInAt) return `Khách mới đến ${hmVN(r.nextCheckInAt)}`;
  return r.checkoutAt ? `Khách trả ${hmVN(r.checkoutAt)}, hôm nay chưa có khách mới` : `Hạn ${hmVN(r.dueAt)}`;
}

function areaLine(a: AreaCheckView) {
  if (a.state === "done") return `Xong${a.completedAt ? ` lúc ${hmVN(a.completedAt)}` : ""}${a.completedBy ? `, ${a.completedBy}` : ""}`;
  const photos = a.photoNeed ? `, ${a.photos}/${a.photoNeed} ảnh` : "";
  return `${a.ticks}/${a.total} việc${photos}`;
}

export default async function CleaningOverview({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!can(user, "workTask")) return <NoAccess />;
  const sp = await searchParams;
  const db = getDb();
  const today = D.todayVN();
  const manage = can(user, "assignTask");
  const [shifts, workable] = await Promise.all([myShiftsToday(db, user, today), workablePropertyIds(db, user, today)]);
  const props = workable.length ? await db.select({ id: properties.id, name: properties.name }).from(properties).where(inArray(properties.id, workable)).orderBy(asc(properties.name)) : [];
  if (!props.length) {
    return (
      <>
        <div className="topbar"><h1>Việc hôm nay</h1></div>
        <div className="empty">Bạn chưa được giao cơ sở nào. Vào ca hỗ trợ ở trang Chấm công nếu hôm nay sang giúp cơ sở khác.<Link className="btn primary" href="/attendance">Chấm công</Link></div>
      </>
    );
  }
  const pid = props.some((p) => p.id === sp.p) ? sp.p : (shifts[0]?.propertyId ?? props[0].id);
  const prop = props.find((p) => p.id === pid)!;
  const shift = shifts.find((s) => s.propertyId === pid);
  const [board, areas, notes] = await Promise.all([
    cleaningBoard(db, user, pid, today),
    areaChecksFor(db, user, pid, today),
    myNotifications(db, user, { unreadOnly: true, limit: 10 }),
  ]);
  // Cảnh báo dọn ngay của cơ sở đang xem đã hiện thành mảng đỏ nên không nhắc lại trong hộp thông báo
  const inbox = notes.filter((n) => !(n.urgent && n.propertyId === pid && n.key.endsWith(`:${today}`)));
  const urgent = board.filter((r) => r.state === "urgent");
  const open = board.filter((r) => r.state !== "done" && r.state !== "missed");
  const roomsDone = board.filter((r) => r.state === "done").length;
  const areasDone = areas.filter((a) => a.state === "done").length;
  const q = `?p=${pid}`;

  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="topbar">
        <div>
          <h1>Việc hôm nay</h1>
          <p className="small muted clean-shift">
            <span>{prop.name}, {weekday(today)} {D.formatDateVN(today)}.</span>
            {shift
              ? <>{shift.support ? <span className="pill warn">Ca hỗ trợ</span> : <span className="pill ok">Ca chính</span>} vào ca {hmVN(shift.checkInAt)}{shift.checkOutAt ? `, đã ra ca ${hmVN(shift.checkOutAt)}` : ""}</>
              : user.role === "HOUSEKEEPER" ? <>Bạn chưa vào ca ở đây. <Link href="/attendance">Vào ca</Link></> : <>Xem với quyền quản lý</>}
          </p>
        </div>
      </div>
      <CleanNav current="overview" p={pid} manage={manage} />

      {props.length > 1 && (
        <nav className="chips clean-props" aria-label="Chọn cơ sở">
          {props.map((p) => <Link key={p.id} className="chip" aria-pressed={p.id === pid} href={`/don-dep?p=${p.id}`}>{p.name}</Link>)}
        </nav>
      )}

      <section className="hk-tally" aria-label="Tiến độ hôm nay">
        <Link href={`/don-dep/phong${q}`} className="hk-count">
          <span className="hk-num"><b>{roomsDone}</b>/{board.length}</span>
          <span>phòng đã dọn</span>
        </Link>
        <a href="#cong-viec-chung" className="hk-count">
          <span className="hk-num"><b>{areasDone}</b>/{areas.length}</span>
          <span>khu việc chung xong</span>
        </a>
      </section>

      {urgent.map((r) => (
        <section key={r.taskId} className="clean-alert" role="alert">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" /></svg>
          <div>
            <b>Dọn ngay {r.roomName}</b>
            <p>
              Khách đến {r.nextCheckInAt ? hmVN(r.nextCheckInAt) : ""}
              {r.minutesToCheckIn !== null && (r.minutesToCheckIn >= 0 ? `, còn ${r.minutesToCheckIn} phút.` : `, đã quá ${-r.minutesToCheckIn} phút.`)} Phòng mới làm {r.ticks}/{r.total} việc.
            </p>
            <Link className="btn danger-solid" href={`/don-dep/${r.taskId}`}>Mở checklist {r.roomName}</Link>
          </div>
        </section>
      ))}

      <div className="hk-grid">
        <section className="panel hk-panel" aria-labelledby="hk-rooms">
          <header>
            <h2 id="hk-rooms">Dọn phòng</h2>
            <span className="small muted">{board.length ? `${roomsDone}/${board.length} xong` : "Không có phòng"}</span>
          </header>
          {board.length > 0 ? (
            <>
              <ul className="hk-strip" aria-label="Trạng thái từng phòng">
                {board.map((r) => (
                  <li key={r.taskId}>
                    <Link href={`/don-dep/${r.taskId}`} data-state={r.state} title={`${r.roomName}: ${STATE_LABEL[r.state]}`}>
                      {r.roomName}<span className="sr-only">: {STATE_LABEL[r.state]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <ul className="hk-legend small muted" aria-hidden="true">
                <li data-state="todo">Chưa dọn</li><li data-state="doing">Đang dọn</li><li data-state="urgent">Dọn ngay</li><li data-state="done">Đã xong</li>
              </ul>
              {open.length ? (
                <>
                  <h3 className="hk-sub">Tiếp theo</h3>
                  <ul className="hk-rows">
                    {open.slice(0, NEXT_ROOMS).map((r) => (
                      <li key={r.taskId}>
                        <Link href={`/don-dep/${r.taskId}`} className="hk-row">
                          <span className="hk-row-main"><b>{r.roomName}</b><span className="small muted">{roomLine(r, today)}, {r.ticks}/{r.total} việc</span></span>
                          <span className={`pill ${ROOM_PILL[r.state]}`}>{STATE_LABEL[r.state]}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : <p className="pos hk-done">Đã dọn xong hết phòng hôm nay.</p>}
              <Link className="btn hk-more" href={`/don-dep/phong${q}`}>
                {open.length > NEXT_ROOMS ? `Xem cả ${open.length} phòng chưa xong` : "Mở danh sách phòng"}
              </Link>
            </>
          ) : <p className="small muted">Hôm nay không có phòng cần dọn ở {prop.name}.</p>}
        </section>

        <section className="panel hk-panel" id="cong-viec-chung" aria-labelledby="hk-common">
          <header>
            <h2 id="hk-common">Công việc chung</h2>
            <span className="small muted">{areasDone}/{areas.length} khu xong</span>
          </header>
          <ul className="hk-rows">
            {areas.map((a) => (
              <li key={a.area}>
                <Link href={`/don-dep/khu-vuc/${a.slug}${q}`} className="hk-row hk-area" data-state={a.state}>
                  <span className="hk-row-main">
                    <b>{a.name}</b>
                    <span className="small muted">{a.scope}</span>
                    <span className="small">{areaLine(a)}</span>
                    {a.state !== "done" && <span className="progress hk-bar" aria-hidden="true"><i style={{ width: `${a.total ? Math.round((a.ticks / a.total) * 100) : 0}%` }} /></span>}
                  </span>
                  <span className={`pill ${AREA_PILL[a.state]}`}>{AREA_STATE_LABEL[a.state]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {inbox.length > 0 && (
        <section className="inbox" aria-label="Thông báo chưa xem">
          <div className="row"><h2 className="clean-h" style={{ margin: 0 }}>Thông báo mới</h2><span className="spacer" />
            <form action={markReadAction}><button className="btn sm">Đánh dấu đã xem hết</button></form>
          </div>
          <ul>
            {inbox.map((n) => (
              <li key={n.id} data-urgent={n.urgent || undefined}>
                <a href={n.url ?? "/don-dep"}><b>{n.title}</b><span className="small">{n.body}</span><span className="small muted">{hmVN(n.createdAt)} {D.formatDateVN(dayVN(n.createdAt))}</span></a>
                <form action={markReadAction}><input type="hidden" name="id" value={n.id} /><button className="btn sm" aria-label={`Đã xem: ${n.title}`}>Đã xem</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <PushToggle publicKey={vapidPublicKey()} testAction={testPushAction} />
    </>
  );
}
