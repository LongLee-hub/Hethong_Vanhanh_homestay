// Nghiệm thu một phòng: ảnh checklist nằm ngay dưới mục chấm điểm tương ứng.
import { notFound } from "next/navigation";
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { HttpError } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { PhotoInput } from "@/components/PhotoInput";
import { ScoreSheet } from "@/components/ScoreSheet";
import { requireUser } from "@/lib/server";
import { photoHref, photoThumbHref } from "@/lib/storage";
import { isVideo } from "@/lib/video";
import { dayVN, hmVN, roomShort } from "@/lib/services/cleaning";
import { canSupervise, inspectionView } from "@/lib/services/supervisor";
import { FATAL_ERRORS, INSPECTION_ITEMS, PASS_SCORE } from "@/lib/services/work-reports";
import { inspectAction } from "../../actions";
import { BackHome } from "../../parts";

type Photo = { item: string; url: string | null };
function Photos({ list }: { list: Photo[] }) {
  return (
    <div className="gs-photos">
      {list.map((p, i) => p.url ? (
        <a key={i} href={photoHref(p.url)} target="_blank" rel="noreferrer" title={p.item}>
          {isVideo(p.url) ? <span className="gs-video">Xem video</span>
            // eslint-disable-next-line @next/next/no-img-element
            : <img src={photoThumbHref(p.url)} alt={p.item} loading="lazy" />}
          <span>{p.item.split(/[:·(]/)[0].trim()}</span>
        </a>
      ) : <div key={i} className="gs-miss"><span className="gs-video">Thiếu ảnh</span><span>{p.item.split(/[:·(]/)[0].trim()}</span></div>)}
    </div>
  );
}

export default async function Inspect({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const v = await inspectionView(getDb(), user, (await params).id).catch((e) => { if (e instanceof HttpError && e.status === 404) return null; throw e; });
  if (!v) notFound();
  const t = v.task;
  const done = v.history.find((x) => x.passed);
  const back = done ? undefined : v.history[0];
  const mins = t.startedAt && t.completedAt ? Math.round((t.completedAt.getTime() - t.startedAt.getTime()) / 60_000) : null;
  const groups = new Map<string, Photo[]>();
  for (const p of v.photos) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  const next = v.room?.nextCheckInAt;
  return (
    <div className="gs-narrow">
      <BackHome />
      <div className="gs-title">
        <h1>{roomShort(v.room?.roomName ?? t.title)} {v.propertyName}</h1>
        <p className="small muted">
          {t.completedAt ? `${v.cleaner ?? "Nhân viên"} dọn xong ${hmVN(t.completedAt)}${dayVN(t.completedAt) === D.todayVN() ? "" : ` ngày ${D.formatDateVN(dayVN(t.completedAt))}`}${mins !== null && mins >= 0 ? `, hết ${mins} phút` : ""}. ` : ""}
          {next ? `Khách vào ${hmVN(next)}` : "Chưa có khách mới hôm nay"}
        </p>
      </div>
      {back && <p className="banner bad">Đã trả lại lúc {hmVN(back.createdAt)}: {back.total} điểm{back.fatal.length ? `, ${back.fatal.map((f) => FATAL_ERRORS[f] ?? f).join(", ").toLowerCase()}` : ""}{back.note ? `. ${back.note}` : ""}</p>}
      {t.quickPhotoUrl && <section className="panel gs-quick"><p className="small"><b>Báo cáo nhanh:</b> người dọn chỉ gửi một ảnh toàn cảnh.</p><Photos list={[{ item: "Toàn cảnh", url: t.quickPhotoUrl }]} /></section>}
      {done ? (
        <section className="panel">
          <p className="pos" style={{ marginTop: 0 }}><b>Đã duyệt, {done.total} điểm</b></p>
          <p className="small muted">{done.inspector} duyệt lúc {hmVN(done.createdAt)}{done.note ? `. ${done.note}` : ""}</p>
          {v.photos.length > 0 && <Photos list={v.photos} />}
          <p style={{ marginBottom: 0 }}><Link className="btn primary" href="/giam-sat">Về Việc của tôi</Link></p>
        </section>
      ) : t.status !== "DONE" ? (
        <div className="empty">Phòng này chưa dọn xong nên chưa nghiệm thu được.<Link className="btn primary" href={`/giam-sat/goi/${t.id}`}>Xem phòng</Link></div>
      ) : (
        <ScoreSheet key={v.history.length} action={inspectAction} items={INSPECTION_ITEMS.map((i) => ({ ...i }))} fatals={Object.entries(FATAL_ERRORS)} pass={PASS_SCORE}
          photos={Object.fromEntries([...groups].map(([k, list]) => [k, <Photos key={k} list={list} />]))}
          hidden={{ kind: "ACCEPT", taskId: t.id, propertyId: t.propertyId, roomId: t.roomId ?? "" }}
          okLabel="Duyệt phòng" failLabel={v.cleaner ? `Trả lại cho ${v.cleaner} dọn lại` : "Trả lại để dọn lại"} noteLabel="Ghi chú cho người dọn"
          photoInput={<PhotoInput name="photo" label="Ảnh lỗi (nếu có)" camera />} />
      )}
    </div>
  );
}
