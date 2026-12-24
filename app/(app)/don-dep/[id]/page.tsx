import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { can, HttpError } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { ActionForm } from "@/components/ActionForm";
import { ItemPhotoButton } from "@/components/ItemPhotoButton";
import { ItemVideoButton } from "@/components/ItemVideoButton";
import { QuickReportButton } from "@/components/QuickReportButton";
import { ChecklistShoot, type ShootSlot } from "@/components/ChecklistShoot";
import { shotPlan } from "@/lib/checklist-shoot";
import { isVideo } from "@/lib/video";
import { requireUser } from "@/lib/server";
import { photoHref, photoThumbHref } from "@/lib/storage";
import { cleaningTask, dayVN, hmVN, STATE_LABEL } from "@/lib/services/cleaning";
import { completeCleaningAction, startCleaningAction, itemPhotoAction, itemPhotoDoneAction, itemPhotosDoneAction, itemVideoAction, photoUploadUrlAction, quickCompleteAction, quickCompleteUploadAction, quickPhotoUploadUrlAction, toggleItemAction, videoUploadUrlAction } from "../actions";

export default async function CleaningChecklist({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!can(user, "workTask")) return <NoAccess />;
  const { id } = await params;
  let data;
  try {
    data = await cleaningTask(getDb(), user, id);
  } catch (e) {
    if (e instanceof HttpError) return <div className="empty">{e.message}<Link className="btn" href="/don-dep/phong">Về danh sách phòng</Link></div>;
    throw e;
  }
  const { task, propertyName, roomName, room, checklist, blocker } = data;
  const closed = task.status === "DONE" || task.status === "CANCELLED";
  const state = room?.state ?? (task.status === "DONE" ? "done" : "todo");
  const name = roomName ?? task.title;
  const dueDay = room?.checkoutOn ?? dayVN(task.dueAt);
  const past = dueDay < D.todayVN();
  const photoItems = checklist.filter((c) => c.needPhoto);
  // Khung "Chụp liền": mọi mục bắt buộc ảnh theo thứ tự, kèm ảnh mẫu. Ảnh cũ là video thì không hiện ảnh nhỏ.
  const shootSlots: ShootSlot[] = shotPlan(checklist).map((s) => {
    const c = checklist[s.index];
    return {
      ...s,
      sampleThumb: c.sample ? photoThumbHref(c.sample) : null,
      sampleFull: c.sample ? photoHref(c.sample) : null,
      photoThumb: c.photo && !isVideo(c.photo) ? photoThumbHref(c.photo) : null,
    };
  });
  // Phải bấm "Bắt đầu dọn phòng" trước khi tick checklist. Việc cũ đã có tick/ảnh coi như đã bắt đầu.
  const started = task.status !== "TODO" || checklist.some((c) => c.done || c.photo);
  const locked = closed || !started;
  const startedAt = task.startedAt;
  const minutes = startedAt && task.completedAt ? Math.max(0, Math.round((task.completedAt.getTime() - startedAt.getTime()) / 60_000)) : null;

  return (
    <>
      {past
        ? <Link className="clean-back" href={`/don-dep/lich?v=ngay&p=${task.propertyId}&d=${dueDay}`}>← Lịch ngày {D.formatDateVN(dueDay)}</Link>
        : <Link className="clean-back" href={`/don-dep/phong?p=${task.propertyId}`}>← Phòng hôm nay</Link>}
      <div className="topbar clean-head">
        <div className="clean-head-title">
          <h1>Phòng {name}</h1>
          <p className="small muted">
            {propertyName}{room?.checkoutAt ? `, khách trả ${hmVN(room.checkoutAt)}` : ""}, hạn dọn {hmVN(task.dueAt)} {D.formatDateVN(dueDay)}.
            {room?.nextCheckInAt ? ` Khách mới đến ${hmVN(room.nextCheckInAt)}${room.nextGuest ? ` (${room.nextGuest})` : ""}.` : past ? "" : " Hôm nay chưa có khách mới."}
          </p>
        </div>
        <span className={`pill ${state === "done" ? "ok" : state === "urgent" ? "bad" : state === "doing" ? "fc" : ""}`}>{task.status === "CANCELLED" ? "Không báo xong" : STATE_LABEL[state]}</span>
      </div>

      {state === "urgent" && room?.minutesToCheckIn !== null && room && (
        <div className="banner bad" role="alert">
          <b>Dọn ngay.</b> {room.minutesToCheckIn! >= 0 ? `Khách đến sau ${room.minutesToCheckIn} phút.` : `Đã quá giờ khách đến ${-room.minutesToCheckIn!} phút.`}
        </div>
      )}

      {!closed && !started && (
        <div className="clean-start">
          <p className="small muted">Bấm khi bắt đầu vào phòng. App ghi lại giờ bắt đầu, sau đó mới tick, chụp ảnh checklist hoặc báo cáo nhanh được.</p>
          <ActionForm action={startCleaningAction} submit={`Bắt đầu dọn phòng ${name}`} className="row">
            <input type="hidden" name="taskId" value={task.id} />
          </ActionForm>
        </div>
      )}

      {started && startedAt && task.status !== "DONE" && (
        <p className="clean-timer small"><b>Đang dọn</b> từ {hmVN(startedAt)}. Làm xong checklist thì bấm "Kết thúc dọn phòng" ở cuối trang.</p>
      )}

      {!closed && started && (
        <QuickReportButton taskId={task.id} roomName={name} prepare={quickPhotoUploadUrlAction} confirm={quickCompleteAction} fallback={quickCompleteUploadAction} />
      )}

      {task.quickPhotoUrl && (
        <div className="clean-quick done">
          <div className="clean-quick-text">
            <b>Hoàn thành bằng báo cáo nhanh</b>
            <span className="small muted">Phòng được báo xong bằng 1 ảnh toàn cảnh, checklist bên dưới không làm đủ.</span>
          </div>
          <a className="clean-quick-review" href={photoHref(task.quickPhotoUrl)} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoThumbHref(task.quickPhotoUrl)} alt={`Ảnh toàn cảnh phòng ${name}`} loading="lazy" />
          </a>
        </div>
      )}

      <p className="small muted clean-hint">
        {photoItems.length
          ? `${photoItems.length} việc bắt buộc chụp ảnh: bấm "Chụp liền" để chụp lần lượt trong một khung camera, hoặc chụp từng mục bằng nút máy ảnh (việc có nút "Quay video" thì quay video thay ảnh cũng được). Thiếu ảnh thì chưa hoàn thành được phòng. Mục có ảnh tự được tick, các việc còn lại tick tay.`
          : "Tick từng việc. Checklist này chưa có mục bắt buộc chụp ảnh nên chưa hoàn thành được phòng; báo quản lý thêm ít nhất một mục chụp ảnh."}
      </p>

      {!locked && shootSlots.length > 0 && (
        <ChecklistShoot taskId={task.id} slots={shootSlots} prepare={photoUploadUrlAction} saveAll={itemPhotosDoneAction} fallback={itemPhotoAction} />
      )}

      <ol className="clean-check" data-locked={!closed && !started ? "true" : undefined}>
        {checklist.map((c, i) => (
          <li key={i} data-done={c.done} data-need={c.needPhoto && !c.photo ? "photo" : undefined}>
            <form action={toggleItemAction}>
              <input type="hidden" name="taskId" value={task.id} />
              <input type="hidden" name="index" value={i} />
              <input type="hidden" name="done" value={c.done ? "0" : "1"} />
              <button className="clean-tick" aria-pressed={c.done} disabled={locked} aria-label={`${c.done ? "Bỏ tick" : "Tick"}: ${c.item}`}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
              </button>
            </form>
            <span className="clean-item">
              {c.item}
              {c.hint && <span className="small muted">{c.hint}</span>}
              {c.needPhoto && <span className="small muted">{c.photo ? (isVideo(c.photo) ? "Đã có video" : "Đã có ảnh") : c.allowVideo ? "Bắt buộc chụp ảnh hoặc quay video" : "Bắt buộc chụp ảnh"}</span>}
              {!c.needPhoto && c.photo && isVideo(c.photo) && <span className="small muted">Đã có video</span>}
              {c.sample && (
                <a className="clean-sample" href={photoHref(c.sample)} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoThumbHref(c.sample)} alt="" loading="lazy" />Xem ảnh mẫu
                </a>
              )}
            </span>
            {c.photo && (
              <a href={photoHref(c.photo)} target="_blank" rel="noreferrer" className="clean-thumb" title={isVideo(c.photo) ? "Xem video" : "Xem ảnh"}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoThumbHref(c.photo)} alt={`${isVideo(c.photo) ? "Video" : "Ảnh"}: ${c.item}`} loading="lazy" />
              </a>
            )}
            {(c.needPhoto || c.allowVideo) && !locked && (
              <span className="clean-media">
                {c.needPhoto && <ItemPhotoButton prepare={photoUploadUrlAction} confirm={itemPhotoDoneAction} fallback={itemPhotoAction} taskId={task.id} index={i} item={c.item} taken={!!c.photo} />}
                {c.allowVideo && <ItemVideoButton prepare={videoUploadUrlAction} confirm={itemVideoAction} taskId={task.id} index={i} item={c.item} taken={!!c.photo} />}
              </span>
            )}
          </li>
        ))}
      </ol>

      <Link className="btn clean-issue-link" href={`/don-dep/su-co?p=${task.propertyId}${task.roomId ? `&room=${task.roomId}` : ""}`}>
        Báo thiếu chìa khoá, thiếu đồ hoặc đồ hỏng trong phòng
      </Link>

      {(started || closed) && (
        <div className="clean-finish">
          {task.status === "DONE" ? (
            <p className="pos">
              <b>{task.quickPhotoUrl ? "Đã báo cáo nhanh" : "Đã kết thúc dọn phòng"}</b>{task.completedAt ? ` lúc ${hmVN(task.completedAt)} ${D.formatDateVN(dayVN(task.completedAt))}` : ""}
              {startedAt ? `, bắt đầu ${hmVN(startedAt)}` : ""}{minutes !== null ? `, dọn trong ${minutes} phút` : ""}.
            </p>
          ) : closed ? null : blocker ? (
            <button className="btn primary" disabled>{blocker}</button>
          ) : (
            <ActionForm action={completeCleaningAction} submit={`Kết thúc dọn phòng ${name}`} okText="Đã gửi lên Daily report" className="row" confirmText={`Kết thúc dọn phòng ${name}? Sau khi kết thúc không sửa checklist được nữa.`}>
              <input type="hidden" name="taskId" value={task.id} />
            </ActionForm>
          )}
        </div>
      )}
    </>
  );
}
