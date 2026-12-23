// Đầu tab Công việc của CSKH: việc đổi giá trên OTA app đã báo, và sự cố khách trong ca trực.
import Link from "next/link";
import * as D from "@/lib/domain";
import * as P from "@/lib/domain/pricing";
import type { DB } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/access";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { hmVN, roomShort } from "@/lib/services/cleaning";
import { priceDuties, type PricingRule, type SlotDuty } from "@/lib/services/pricing";
import { cskhShiftStart, INCIDENT_CATEGORY, listIncidents } from "@/lib/services/work-reports";
import { IncidentPanel, propsAndRooms } from "../bao-cao-cong-viec/panels";
import { otaDoneAction, slotDoneAction } from "../gia/actions";

const pct = (v: number | null) => String(v ?? 0).replace(".", ",");

/** Một dòng một dịp: tên, ngày, mức giá; ghi chú của quản lý (nếu có) nằm dưới. */
function EventDuty({ r, today, names }: { r: PricingRule; today: string; names: Record<string, string> }) {
  const days = D.diffDays(r.startOn!, today);
  return (
    <li className="duty">
      <div className="duty-main">
        <span className="duty-line"><b>{r.name}</b><span className={days <= 1 ? "neg" : undefined}>{days > 0 ? `còn ${days} ngày` : "đang trong dịp"}</span></span>
        <span>{P.rangeText(r.startOn!, r.endOn!)}{r.propertyIds.length ? `, ${r.propertyIds.map((p) => names[p]).filter(Boolean).join(", ")}` : ""}: {P.eventChangeText(r)}</span>
        {r.note && <span>{r.note}</span>}
      </div>
      <ActionForm action={otaDoneAction} className="row" submit="Đã đổi" submitClass="btn sm"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="done" value="1" /></ActionForm>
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

/** Khung sát giờ: mỗi cơ sở một dòng, phòng ghi số ngắn. */
function SlotBlock({ s, now }: { s: SlotDuty; now: Date }) {
  const todo = s.rows.filter((r) => !r.done);
  if (!todo.length) return null;
  const late = now >= s.startAt;
  return (
    <div className="duty-slot">
      <div className="duty-head">
        <div className="duty-main">
          <span className="duty-line"><b>{s.rule.slotLabel || s.rule.name} {D.formatDateVN(s.date).slice(0, 5)}: giảm {pct(s.rule.discountPct)}%</b>{s.rule.floorPrice ? <span>không dưới {s.rule.floorPrice}k</span> : null}</span>
          <span className={late ? "neg" : undefined}>{late ? `Quá giờ mở bán ${s.rule.slotStart}` : `Làm trước ${s.rule.slotStart}`}</span>
        </div>
        {todo.length > 1 && <SlotForm s={s} ids={todo.map((r) => r.propertyId)} submit={`Đã giảm cả ${todo.length}`} cls="btn sm primary" />}
      </div>
      <ul className="duty-list">
        {todo.map((r) => (
          <li key={r.propertyId} className="duty">
            <div className="duty-main"><span className="duty-line"><b>{r.propertyName}</b><span className="num">{r.empty.map(roomShort).join(", ")}</span></span></div>
            <SlotForm s={s} ids={[r.propertyId]} submit="Đã giảm" cls="btn sm" />
          </li>
        ))}
      </ul>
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
  const doneCount = price.eventsDone.length + price.slots.reduce((n, s) => n + s.rows.filter((r) => r.done).length, 0);
  return (
    <div className="ck-cols duty-cols">
      <AutoRefresh seconds={180} />
      <section className="panel" id="gia" aria-labelledby="h-gia">
        <header><h2 id="h-gia">Đổi giá trên OTA{price.pending > 0 && <span className="pill warn">{price.pending}</span>}</h2><Link className="small" href="/gia">Quy tắc giá</Link></header>
        {price.slots.map((s) => <SlotBlock key={`${s.rule.id}-${s.date}`} s={s} now={now} />)}
        {price.events.length > 0 && <div className="duty-slot"><div className="duty-head"><b>Lễ và mùa</b></div><ul className="duty-list">{price.events.map((r) => <EventDuty key={r.id} r={r} today={today} names={names} />)}</ul></div>}
        {!price.pending && <p className="small muted duty-none">{price.later.length ? `App báo phòng trống cần giảm giá lúc ${price.later.map((l) => hmVN(l.checkAt)).join(", ")}.` : "Không có việc đổi giá nào lúc này."}</p>}
        {doneCount > 0 && (
          <details className="ck-more"><summary>Đã đổi ({doneCount})</summary>
            <ul className="duty-list">
              {price.slots.flatMap((s) => s.rows.filter((r) => r.done).map((r) => (
                <li key={`${s.rule.id}-${s.date}-${r.propertyId}`} className="duty">
                  <div className="duty-main"><span className="duty-line"><b>{r.propertyName}</b><span>{r.done!.by ? `${r.done!.by}, ` : ""}{hmVN(r.done!.at)}</span></span></div>
                  <SlotForm s={s} ids={[r.propertyId]} submit="Bỏ xác nhận" done={false} cls="btn sm" />
                </li>
              )))}
              {price.eventsDone.map((r) => (
                <li key={r.id} className="duty">
                  <div className="duty-main"><span className="duty-line"><b>{r.name}</b><span>{r.doneByName ? `${r.doneByName}, ` : ""}{hmVN(r.otaDoneAt!)} {D.formatDateVN(D.todayVN(r.otaDoneAt!)).slice(0, 5)}</span></span></div>
                  <ActionForm action={otaDoneAction} className="row" submit="Bỏ xác nhận" submitClass="btn sm"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="done" value="0" /></ActionForm>
                </li>
              ))}
            </ul>
          </details>
        )}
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
