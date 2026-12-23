// Phòng chưa dọn xong: còn kịp giờ khách không, gọi ai vào dọn, báo CSKH nếu có thể trễ.
import { notFound } from "next/navigation";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { HttpError } from "@/lib/auth/access";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { hmVN, roomShort } from "@/lib/services/cleaning";
import { canSupervise, CLEAN_MIN, dispatchView } from "@/lib/services/supervisor";
import { callAction, warnCskhAction } from "../../actions";
import { BackHome } from "../../parts";

export default async function Dispatch({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const now = new Date();
  const v = await dispatchView(getDb(), user, (await params).id, now).catch((e) => { if (e instanceof HttpError && e.status === 404) return null; throw e; });
  if (!v) notFound();
  const r = v.room;
  const room = roomShort(r?.roomName ?? v.task.title);
  const closed = v.task.status === "DONE" || v.task.status === "CANCELLED";
  const started = !!v.task.startedAt || !!r?.ticks;
  const waitOut = !!r?.checkoutAt && r.checkoutAt > now;
  const span = v.next ? v.next.getTime() - now.getTime() : 0;
  const pos = (d: Date) => Math.max(0, Math.min(100, ((d.getTime() - now.getTime()) / span) * 100));
  const ontime = !!v.due && v.finish <= v.due;
  const verdict = !v.next ? null : v.finish > v.next ? `Bắt đầu ${waitOut ? `lúc khách trả ${hmVN(v.start)}` : "ngay"} thì xong khoảng ${hmVN(v.finish)}, sau giờ khách vào`
    : ontime ? `Bắt đầu ${waitOut ? `lúc khách trả ${hmVN(v.start)}` : "ngay"} thì xong khoảng ${hmVN(v.finish)}, kịp hạn`
      : `Bắt đầu ${waitOut ? `lúc khách trả ${hmVN(v.start)}` : "ngay"} thì xong khoảng ${hmVN(v.finish)}, sát giờ khách vào`;
  return (
    <div className="gs-narrow">
      <AutoRefresh seconds={120} />
      <BackHome />
      <div className="gs-title">
        <h1>{room} {v.propertyName}</h1>
        <p className="small muted">
          {r?.checkoutAt ? `Khách cũ trả phòng ${hmVN(r.checkoutAt)}. ` : ""}
          {closed ? "" : started ? `Đang dọn${v.task.startedAt ? ` từ ${hmVN(v.task.startedAt)}` : ""}, xong ${r?.ticks ?? 0}/${r?.total ?? 0} việc.` : "Chưa ai dọn."} {v.next ? `Khách vào ${hmVN(v.next)}.` : "Hôm nay chưa có khách mới."}
        </p>
      </div>
      {closed ? (
        <div className="empty">{v.task.status === "DONE" ? "Phòng này đã dọn xong." : "Lượt dọn này đã đóng."}
          {v.task.status === "DONE" && <Link className="btn primary" href={`/giam-sat/nghiem-thu/${v.task.id}`}>Nghiệm thu</Link>}</div>
      ) : (
        <>
          {!started && verdict && (
            <section className="gs-when" data-ok={ontime || undefined}>
              <p><b>{verdict}</b></p>
              {span > 0 && v.due && v.due > now && (
                <>
                  <div className="gs-track" aria-hidden="true"><i data-k="ok" style={{ width: `${pos(v.due)}%` }} />{v.finish > v.due && <i data-k="over" style={{ left: `${pos(v.due)}%`, width: `${pos(v.finish) - pos(v.due)}%` }} />}</div>
                </>
              )}
              <dl><div><dt>Bây giờ</dt><dd className="num">{hmVN(now)}</dd></div><div><dt>Hạn dọn xong</dt><dd className="num">{v.due && hmVN(v.due)}</dd></div><div><dt>Khách vào</dt><dd className="num">{v.next && hmVN(v.next)}</dd></div></dl>
              <p className="small">Tính theo {CLEAN_MIN} phút dọn một phòng</p>
            </section>
          )}
          {v.calls.length > 0 && <p className="banner info">Đã gọi {v.calls.map((c) => `${c.name} lúc ${hmVN(c.at)}`).join(", ")}</p>}
          <section aria-labelledby="h-who">
            <h2 id="h-who" className="gs-h">{started ? "Gọi thêm người vào giúp?" : "Gọi ai vào dọn?"}</h2>
            {v.helpers.length ? (
              <ActionForm action={callAction} submit="Gọi vào dọn" className="gs-call">
                <input type="hidden" name="taskId" value={v.task.id} />
                <div className="gs-people">
                  {v.helpers.map((h, i) => (
                    <label key={h.id}>
                      <input type="radio" name="helperId" value={h.id} defaultChecked={i === 0} required />
                      <span className="gs-main"><b>{h.name}</b><span className="small">{h.where}</span></span>
                      <span className={`pill ${!h.onShift ? "" : h.open ? "fc" : "ok"}`}>{!h.onShift ? "Chưa vào ca" : h.open ? `Còn ${h.open} phòng dở` : "Hết phòng dở"}</span>
                    </label>
                  ))}
                </div>
                <p className="small muted">Người được gọi nhận thông báo trong app. Người khác trong ca vẫn dọn phòng này được nếu đến trước.</p>
              </ActionForm>
            ) : <div className="empty">Chưa ai vào ca hôm nay ở các cơ sở của bạn, và cơ sở này chưa có nhân viên phụ trách.</div>}
          </section>
          {v.next && (v.cskhWarnedAt
            ? <p className="banner info">Đã báo CSKH lúc {hmVN(v.cskhWarnedAt)}</p>
            : <ActionForm action={warnCskhAction} submit="Báo CSKH phòng có thể trễ" okText="Đã báo CSKH" className="gs-warn" submitClass="btn"><input type="hidden" name="taskId" value={v.task.id} /></ActionForm>)}
          <p><Link href={`/don-dep/${v.task.id}`}>Mở checklist của phòng</Link></p>
        </>
      )}
    </div>
  );
}
