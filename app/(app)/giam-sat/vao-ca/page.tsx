// Kiểm tra vào ca lúc 9h: cơ sở nào chưa có người, ai chưa vào ca, và xem ảnh vào ca rồi xác nhận.
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { photoHref, photoThumbHref } from "@/lib/storage";
import { hmVN } from "@/lib/services/cleaning";
import { canSupervise } from "@/lib/services/supervisor";
import { SHIFT_CHECK_HOUR, shiftCheck } from "@/lib/services/supervisor-desk";
import { confirmShiftsAction, remindShiftAction } from "../actions";
import { BackHome } from "../parts";

export default async function ShiftCheck() {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const v = await shiftCheck(getDb(), user);
  const pending = v.properties.flatMap((p) => p.entries.filter((e) => !e.checkedAt));
  return (
    <div className="gs-narrow">
      <AutoRefresh seconds={120} />
      <BackHome />
      <div className="gs-title">
        <h1>Kiểm tra vào ca</h1>
        <p className="small muted">{D.formatDateVN(v.today)}. {v.covered} trên {v.properties.length} cơ sở đã có người, {v.people} lượt vào ca</p>
      </div>
      {v.empty.length > 0 && (
        <p className={`banner ${v.afterHour ? "bad" : "info"}`}>{v.afterHour ? `Đã quá ${SHIFT_CHECK_HOUR}:00 mà chưa ai vào ca ở: ` : "Chưa ai vào ca ở: "}{v.empty.map((p) => p.name).join(", ")}</p>
      )}
      <ul className="panel gs-shifts">
        {v.properties.map((p) => (
          <li key={p.id}>
            <div className="gs-shift-head"><h2>{p.name}</h2>{!p.entries.length && <span className={`pill ${v.afterHour ? "bad" : ""}`}>Chưa ai vào ca</span>}</div>
            {p.address && <p className="small muted">Địa chỉ cơ sở: {p.address}</p>}
            {p.entries.map((e) => (
              <div key={e.id} className="gs-entry">
                {e.photoUrl
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <a href={photoHref(e.photoUrl)} target="_blank" rel="noreferrer"><img src={photoThumbHref(e.photoUrl)} alt={`Ảnh vào ca của ${e.name}`} loading="lazy" /></a>
                  : <span className="gs-video gs-nophoto">Không ảnh</span>}
                <div>
                  <b>{e.name}</b> <span className={`pill ${e.checkedAt ? "ok" : "warn"}`}>{e.checkedAt ? "Đã kiểm" : "Chờ kiểm"}</span>
                  <p className="small">Vào {hmVN(e.at)}{e.outAt ? `, ra ${hmVN(e.outAt)}` : ""}{e.support ? ", ca hỗ trợ" : ""}</p>
                  <p className="small muted">{e.address ? `Chụp tại: ${e.address}` : e.hasGps ? "Có vị trí, chưa tra được địa chỉ" : <span className="neg">Ảnh không có vị trí</span>}</p>
                </div>
              </div>
            ))}
            {p.absent.map((a) => (
              <div key={a.id} className="gs-absent">
                <span><b>{a.name}</b> <span className="small muted">chưa vào ca{a.remindedAt ? `, đã nhắc lúc ${hmVN(a.remindedAt)}` : ""}</span></span>
                <ActionForm action={remindShiftAction} submit="Nhắc vào ca" className="row" submitClass="btn sm"><input type="hidden" name="userId" value={a.id} /></ActionForm>
              </div>
            ))}
            {!p.entries.length && !p.absent.length && <p className="small muted">Cơ sở này chưa có nhân viên phụ trách. Nhờ Admin giao ở trang Tài khoản.</p>}
          </li>
        ))}
      </ul>
      {pending.length > 0 && (
        <div className="gs-result gs-confirm">
          <p className="small muted">So ảnh và địa chỉ chụp với cơ sở trước khi xác nhận</p>
          <ActionForm action={confirmShiftsAction} submit={`Xác nhận đã kiểm ${pending.length} người`} className="row">{pending.map((e) => <input key={e.id} type="hidden" name="id" value={e.id} />)}</ActionForm>
        </div>
      )}
    </div>
  );
}
