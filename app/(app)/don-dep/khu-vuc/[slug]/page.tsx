// Checklist một khu của công việc chung hôm nay (khu vực chung, giặt sấy, kho amenities).
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { can, HttpError } from "@/lib/auth/access";
import { NoAccess } from "@/components/NoAccess";
import { ActionForm } from "@/components/ActionForm";
import { ItemPhotoButton } from "@/components/ItemPhotoButton";
import { requireUser } from "@/lib/server";
import { photoHref, photoThumbHref } from "@/lib/storage";
import { areaBySlug } from "@/lib/services/areas";
import { areaCheck, AREA_STATE_LABEL } from "@/lib/services/area-checks";
import { hmVN } from "@/lib/services/cleaning";
import { areaPhotoAction, completeAreaAction, itemPhotoDoneAction, photoUploadUrlAction, toggleAreaItemAction } from "../../actions";

const PILL = { done: "ok", doing: "fc", todo: "" } as const;

export default async function AreaChecklist({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!can(user, "workTask")) return <NoAccess />;
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const area = areaBySlug(slug);
  const pid = sp.p ?? "";
  const back = <Link className="clean-back" href={`/don-dep?p=${pid}`}>← Tổng quan hôm nay</Link>;
  if (!area || !pid) return <>{back}<div className="empty">Chọn cơ sở ở trang tổng quan rồi mở lại khu này.</div></>;
  let data;
  try {
    data = await areaCheck(getDb(), user, pid, area);
  } catch (e) {
    if (e instanceof HttpError) return <>{back}<div className="empty">{e.message}</div></>;
    throw e;
  }
  const { propertyName, check: c } = data;
  const closed = c.state === "done";
  const hidden = { propertyId: pid, area };

  return (
    <>
      {back}
      <div className="topbar clean-head">
        <div className="clean-head-title">
          <h1>{c.name}</h1>
          <p className="small muted">{propertyName}, {D.formatDateVN(D.todayVN())}. {c.scope}.</p>
        </div>
        <span className={`pill ${PILL[c.state]}`}>{AREA_STATE_LABEL[c.state]}</span>
      </div>

      <p className="small muted clean-hint">
        {c.photoNeed
          ? `Tick từng việc. ${c.photoNeed} việc có nút máy ảnh bắt buộc chụp; chụp xong mục đó tự được tick.`
          : "Tick đủ các việc rồi bấm hoàn thành."}
      </p>

      <ol className="clean-check">
        {c.checklist.map((it, i) => (
          <li key={i} data-done={it.done} data-need={it.needPhoto && !it.photo ? "photo" : undefined}>
            <form action={toggleAreaItemAction}>
              <input type="hidden" name="propertyId" value={pid} />
              <input type="hidden" name="area" value={area} />
              <input type="hidden" name="index" value={i} />
              <input type="hidden" name="done" value={it.done ? "0" : "1"} />
              <button className="clean-tick" aria-pressed={it.done} disabled={closed} aria-label={`${it.done ? "Bỏ tick" : "Tick"}: ${it.item}`}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
              </button>
            </form>
            <span className="clean-item">
              {it.item}
              {it.hint && <span className="small muted">{it.hint}</span>}
              {it.needPhoto && <span className="small muted">{it.photo ? "Đã có ảnh" : "Bắt buộc chụp ảnh"}</span>}
              {it.sample && (
                <a className="clean-sample" href={photoHref(it.sample)} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoThumbHref(it.sample)} alt="" loading="lazy" />Xem ảnh mẫu
                </a>
              )}
            </span>
            {it.photo && (
              <a href={photoHref(it.photo)} target="_blank" rel="noreferrer" className="clean-thumb">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoThumbHref(it.photo)} alt={`Ảnh: ${it.item}`} loading="lazy" />
              </a>
            )}
            {it.needPhoto && !closed && <ItemPhotoButton prepare={photoUploadUrlAction} confirm={itemPhotoDoneAction} fallback={areaPhotoAction} extra={hidden} index={i} item={it.item} taken={!!it.photo} />}
          </li>
        ))}
      </ol>

      <Link className="btn clean-issue-link" href={`/don-dep/su-co?p=${pid}`}>Báo thiếu đồ dùng hoặc thiết bị hỏng</Link>

      <div className="clean-finish">
        {closed ? (
          <p className="pos"><b>Đã hoàn thành</b>{c.completedAt ? ` lúc ${hmVN(c.completedAt)}` : ""}{c.completedBy ? `, ${c.completedBy}` : ""}.</p>
        ) : c.blocker ? (
          <button className="btn primary" disabled>{c.blocker}</button>
        ) : (
          <ActionForm action={completeAreaAction} submit={`Hoàn thành ${c.name.toLowerCase()}`} okText="Đã hoàn thành" className="row">
            <input type="hidden" name="propertyId" value={pid} />
            <input type="hidden" name="area" value={area} />
          </ActionForm>
        )}
      </div>
    </>
  );
}
