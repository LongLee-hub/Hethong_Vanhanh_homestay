// Đầu tab Công việc của CSKH: việc đổi giá trên OTA app đã báo, và sự cố khách trong ca trực.
import Link from "next/link";
import * as D from "@/lib/domain";
import * as P from "@/lib/domain/pricing";
import type { DB } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/access";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { hmVN } from "@/lib/services/cleaning";
import { priceDuties, type PricingRule, type SlotDuty } from "@/lib/services/pricing";
import { cskhShiftStart, INCIDENT_CATEGORY, listIncidents } from "@/lib/services/work-reports";
import { IncidentPanel, propsAndRooms } from "../bao-cao-cong-viec/panels";
import { otaDoneAction, slotDoneAction } from "../gia/actions";

const pct = (v: number | null) => String(v ?? 0).replace(".", ",");

function EventDuty({ r, today, names }: { r: PricingRule; today: string; names: Record<string, string> }) {
  const days = D.diffDays(r.startOn!, today);
  return (
    <li className="duty">
      <div className="duty-main">
        <b>{r.name}</b>
        <span>{P.rangeText(r.startOn!, r.endOn!)}, {r.propertyIds.length ? r.propertyIds.map((p) => names[p]).filter(Boolean).join(", ") : "mọi cơ sở"}</span>
        <p>{P.eventChangeText(r)}</p>
        {r.note && <span>{r.note}</span>}
      </div>
      <div className="duty-act">
        <span className={`pill ${days <= 1 ? "bad" : "warn"}`}>{days > 0 ? `Còn ${days} ngày` : "Đang trong dịp"}</span>
        <ActionForm action={otaDoneAction} className="row" submit="Đã đổi giá trên OTA" submitClass="btn primary"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="done" value="1" /></ActionForm>
      </div>
    </li>
  );
}

function SlotForm({ s, ids, submit, done = true, cls }: { s: SlotDuty; ids: string[]; submit: string; done?: boolean; cls: string }) {
  return (
    <ActionForm action={slotDoneAction} className="row" submit={submit} submitClass={cls}>
      <input type="hidden" name="id" value={s.rule.id} /><input type="hidden" name="date" value={s.date} /><input type="hidden" name="done" value={done ? "1" : "0"} />
      {ids.map((id) => <input key={id} type="hidden" name="propertyId" value={id} />)}
    </ActionForm>
  );
}

function SlotBlock({ s, now }: { s: SlotDuty; now: Date }) {
  const todo = s.rows.filter((r) => !r.done);
  const done = s.rows.filter((r) => r.done);
  const late = now >= s.startAt;
  return (
    <div className="duty-slot">
      <div className="duty-head">
        <div>
          <h3>{s.rule.slotLabel || s.rule.name} {s.rule.slotStart}–{s.rule.slotEnd}, ngày {D.formatDateVN(s.date).slice(0, 5)}</h3>
          <p>Giảm {pct(s.rule.discountPct)}%{s.rule.floorPrice ? `, không dưới ${s.rule.floorPrice}k` : ""}, chỉ cho phòng còn trống</p>
        </div>
        {todo.length > 0 && <span className={`pill ${late ? "bad" : "warn"}`}>{late ? "Đã quá giờ mở bán" : `Làm trước ${s.rule.slotStart}`}</span>}
      </div>
      {todo.length > 0 && (
        <ul className="duty-list">
          {todo.map((r) => (
            <li key={r.propertyId} className="duty">
              <div className="duty-main"><b>{r.propertyName}</b><p>{r.empty.join(", ")}</p><span>Trống {r.empty.length}/{r.total} phòng</span></div>
              <div className="duty-act"><SlotForm s={s} ids={[r.propertyId]} submit="Đã giảm giá" cls="btn" /></div>
            </li>
          ))}
        </ul>
      )}
      {todo.length > 1 && <SlotForm s={s} ids={todo.map((r) => r.propertyId)} submit={`Đã giảm giá cả ${todo.length} cơ sở`} cls="btn primary" />}
      {done.length > 0 && (
        <details className="ck-more"><summary>Đã giảm giá ({done.length} cơ sở)</summary>
          <ul className="duty-list">
            {done.map((r) => (
              <li key={r.propertyId} className="duty">
                <div className="duty-main"><b>{r.propertyName}</b><span>{r.done!.by ? `${r.done!.by}, ` : ""}{hmVN(r.done!.at)}</span></div>
                <div className="duty-act"><SlotForm s={s} ids={[r.propertyId]} submit="Bỏ xác nhận" done={false} cls="btn sm" /></div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export async function CskhDuty({ db, user }: { db: DB; user: SessionUser }) {
  const now = new Date();
  const today = D.todayVN(now);
  const from = cskhShiftStart(now);
  const [{ props, roomList }, price, recent] = await Promise.all([
    propsAndRooms(db, user, today), priceDuties(db, user, now), listIncidents(db, user, { since: new Date(from.getTime() - 2 * 86400_000) }, now),
  ]);
  const names = Object.fromEntries(props.map((p) => [p.id, p.name]));
  const resolved = recent.filter((i) => i.resolvedAt && i.resolvedAt >= from);
  return (
    <div className="ck-cols duty-cols">
      <AutoRefresh seconds={180} />
      <section className="panel" id="gia" aria-labelledby="h-gia">
        <header><h2 id="h-gia">Đổi giá trên OTA</h2>{price.pending > 0 ? <span className="pill warn">{price.pending} việc</span> : <span className="pill ok">Đã xong</span>}</header>
        {price.slots.map((s) => <SlotBlock key={`${s.rule.id}-${s.date}`} s={s} now={now} />)}
        {price.events.length > 0 && <div className="duty-slot"><h3>Dịp lễ và mùa sắp tới</h3><ul className="duty-list">{price.events.map((r) => <EventDuty key={r.id} r={r} today={today} names={names} />)}</ul></div>}
        {!price.pending && !price.slots.length && <p className="small muted">Không có việc đổi giá nào lúc này.</p>}
        {price.later.map(({ rule, checkAt }) => <p key={rule.id} className="small muted">{rule.slotLabel || rule.name}: {hmVN(checkAt)} hôm nay app lọc phòng còn trống và báo giảm giá.</p>)}
        {price.eventsDone.length > 0 && (
          <details className="ck-more"><summary>Đã đổi giá ({price.eventsDone.length} dịp)</summary>
            <ul className="duty-list">
              {price.eventsDone.map((r) => (
                <li key={r.id} className="duty">
                  <div className="duty-main"><b>{r.name}</b><span>{P.rangeText(r.startOn!, r.endOn!)}. {r.doneByName ? `${r.doneByName}, ` : ""}{hmVN(r.otaDoneAt!)} {D.formatDateVN(D.todayVN(r.otaDoneAt!)).slice(0, 5)}</span></div>
                  <div className="duty-act"><ActionForm action={otaDoneAction} className="row" submit="Bỏ xác nhận" submitClass="btn sm"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="done" value="0" /></ActionForm></div>
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="ck-foot"><Link href="/gia">Xem toàn bộ quy tắc giá</Link></p>
      </section>

      <div className="ck-side">
        <IncidentPanel db={db} user={user} props={props} roomList={roomList} />
        <section className="panel" aria-labelledby="h-xong">
          <header><h2 id="h-xong">Đã xử lý trong ca</h2><span className="small muted">Từ {hmVN(from)}</span></header>
          {resolved.length ? (
            <ul className="duty-list">
              {resolved.map((i) => (
                <li key={i.id} className="duty">
                  <div className="duty-main"><b>{i.roomName ?? i.propertyName}</b><p>{INCIDENT_CATEGORY[i.category] ?? i.category}: {i.description}</p>{(i.resolutionNote || i.roomChanged) && <span>{[i.resolutionNote, i.roomChanged && "Đã đổi phòng"].filter(Boolean).join(". ")}</span>}</div>
                  <span className="small muted">{i.minutes} phút</span>
                </li>
              ))}
            </ul>
          ) : <p className="small muted">Chưa đóng sự cố nào trong ca này.</p>}
        </section>
      </div>
    </div>
  );
}
