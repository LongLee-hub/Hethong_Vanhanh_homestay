// Quy tắc giá: Quản lý nhập quy tắc lễ, mùa và giảm giá sát giờ; trực hotline xem việc cần tăng giá OTA và phòng còn trống.
import { inArray } from "drizzle-orm";
import * as D from "@/lib/domain";
import * as P from "@/lib/domain/pricing";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { allowedPropertyIds } from "@/lib/auth/access";
import { requireUser } from "@/lib/server";
import { NoAccess } from "@/components/NoAccess";
import { ActionForm } from "@/components/ActionForm";
import {
  canEditPricing, canViewPricing, emptyRoomsForSlot, listPricingRules, propertiesOverThreshold, type PricingRule,
} from "@/lib/services/pricing";
import { visibleProperties } from "@/lib/queries";
import { createRuleAction, deleteRuleAction, otaDoneAction, toggleRuleAction, updateRuleAction } from "./actions";

type Prop = { id: string; name: string };
const isEvent = (r: PricingRule) => r.kind === "HOLIDAY" || r.kind === "SEASON";
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const timeVN = (t: Date) => new Date(t.getTime() + 7 * 3600_000).toISOString().slice(11, 16);
const dateTimeVN = (t: Date) => `${timeVN(t)} ${ddmm(D.todayVN(t))}`;

export default async function Gia({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!canViewPricing(user)) return <NoAccess />;
  const db = getDb();
  const today = D.todayVN();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : today;
  const editable = canEditPricing(user);
  const [rules, props, allowed] = await Promise.all([listPricingRules(db, user), visibleProperties(db, user), allowedPropertyIds(db, user)]);
  const activeProps: Prop[] = props.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name }));
  const propName = Object.fromEntries(props.map((p) => [p.id, p.name]));
  const scopeText = (ids: string[]) => (ids.length ? ids.map((id) => propName[id] ?? "cơ sở khác").join(", ") : "Mọi cơ sở");

  const doneBy = [...new Set(rules.map((r) => r.otaDoneBy).filter(Boolean))] as string[];
  const names = doneBy.length ? Object.fromEntries((await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, doneBy))).map((u) => [u.id, u.name])) : {};

  // Dịp lễ / mùa còn hiệu lực, dịp có ngày báo trong 30 ngày tới đưa lên đầu
  const events = rules.filter((r) => isEvent(r) && r.endOn && r.endOn >= today).sort((a, b) => (a.startOn! < b.startOn! ? -1 : 1));
  const soon = events.filter((r) => r.active && P.eventNotifyOn(r.startOn!, r.notifyDaysBefore) <= D.addDays(today, 30));
  const pastEvents = rules.filter((r) => isEvent(r) && r.endOn && r.endOn < today);
  const lastMinute = rules.filter((r) => r.kind === "LAST_MINUTE");

  // Phòng trống của từng khung giảm giá sát giờ đang bật, trong các cơ sở người xem được giao
  const slots = await Promise.all(
    lastMinute
      .filter((r) => r.active && r.slotStart && r.slotEnd && r.weekdays.includes(P.weekdayOf(date)))
      .map(async (r) => {
        const scope = r.propertyIds.length ? r.propertyIds.filter((p) => allowed.includes(p)) : allowed;
        const list = scope.length ? await emptyRoomsForSlot(db, date, r.slotStart!, r.slotEnd!, scope) : [];
        return { r, list, hit: propertiesOverThreshold(list, r.minEmptyPct), checkAt: P.lastMinuteCheckAt(date, r.slotStart!, r.hoursBefore) };
      }),
  );

  return (
    <>
      <div className="topbar">
        <h1>Quy tắc giá</h1>
        <p className="sub">
          {editable ? "Anh chị nhập quy tắc lễ, mùa và giảm giá sát giờ. " : "Quản lý nhập quy tắc. "}
          Trước mỗi dịp lễ và mùa, app báo trực hotline tăng giá trên OTA. Mỗi ngày, trước giờ mở khung bán, app lọc phòng chưa có đơn để giảm giá.
        </p>
      </div>

      <section className="panel">
        <header>
          <div><h2>Cần tăng giá OTA</h2><p>Dịp lễ và mùa có ngày báo trong 30 ngày tới</p></div>
          <span className="pill">{soon.length} dịp</span>
        </header>
        {soon.length ? (
          <div className="tbl-wrap"><table className="price-tbl">
            <thead><tr><th>Dịp</th><th>Ngày</th><th>Mức giá</th><th>Áp dụng</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>
              {soon.map((r) => {
                const notifyOn = P.eventNotifyOn(r.startOn!, r.notifyDaysBefore);
                return (
                  <tr key={r.id}>
                    <td><b>{r.name}</b>{r.note && <div className="hint">{r.note}</div>}</td>
                    <td className="nowrap">{P.rangeText(r.startOn!, r.endOn!)}</td>
                    <td>{P.eventChangeText(r)}</td>
                    <td className="small">{scopeText(r.propertyIds)}</td>
                    <td>
                      {r.otaDoneAt
                        ? <span className="pill ok">Đã tăng giá OTA {ddmm(D.todayVN(r.otaDoneAt))}{r.otaDoneBy && names[r.otaDoneBy] ? ` · ${names[r.otaDoneBy]}` : ""}</span>
                        : r.notifiedAt
                          ? <span className="pill warn">Đã báo hotline {dateTimeVN(r.notifiedAt)}</span>
                          : <span className="pill">Báo hotline ngày {ddmm(notifyOn)}</span>}
                    </td>
                    <td>
                      <ActionForm action={otaDoneAction} className="row" submit={r.otaDoneAt ? "Bỏ xác nhận" : "Đã tăng giá trên OTA"} submitClass={r.otaDoneAt ? "btn sm" : "btn sm primary"}>
                        <input type="hidden" name="id" value={r.id} />
                        <input type="hidden" name="done" value={r.otaDoneAt ? "0" : "1"} />
                      </ActionForm>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ) : <p className="muted">Chưa có dịp nào cần báo trong 30 ngày tới.</p>}
      </section>

      <section className="panel" style={{ marginTop: 24 }}>
        <header>
          <div><h2>Phòng trống sát giờ {date === today ? "hôm nay" : D.formatDateVN(date)}</h2><p>Lọc từ đơn đã xác nhận, cập nhật mỗi lần mở trang</p></div>
          <form className="row" method="get"><input type="date" name="date" defaultValue={date} aria-label="Ngày" /><button className="btn sm">Xem</button></form>
        </header>
        {slots.length ? slots.map(({ r, list, hit, checkAt }) => (
          <div key={r.id} className="price-slot">
            <h3>
              {r.slotLabel || r.name} {r.slotStart}–{r.slotEnd}
              <span className="muted small"> · báo lúc {timeVN(checkAt)} · giảm {String(r.discountPct).replace(".", ",")}%{r.floorPrice ? `, không dưới ${r.floorPrice}k` : ""}{r.minEmptyPct ? ` khi trống từ ${r.minEmptyPct}% phòng` : ""}</span>
            </h3>
            {list.length ? (
              <ul className="price-empty">
                {list.map((p) => (
                  <li key={p.propertyId} className={hit.includes(p) ? "hit" : ""}>
                    <b>{p.propertyName}</b> <span className="muted">{p.empty.length}/{p.total} trống</span>
                    {p.empty.length > 0 && <div className="small">{p.empty.map((e) => e.name).join(", ")}</div>}
                  </li>
                ))}
              </ul>
            ) : <p className="muted small">Không có phòng nào đang mở trong phạm vi quy tắc.</p>}
          </div>
        )) : <p className="muted">Không có quy tắc giảm giá sát giờ nào đang bật cho ngày này.</p>}
      </section>

      <h2 className="section-title">Danh sách quy tắc</h2>
      <div className="stack-lg">
        <RuleTable title="Lễ và mùa" rules={events} editable={editable} props={activeProps} scopeText={scopeText} />
        <RuleTable title="Giảm giá sát giờ" rules={lastMinute} editable={editable} props={activeProps} scopeText={scopeText} />
        {pastEvents.length > 0 && <RuleTable title="Dịp đã qua" rules={pastEvents} editable={editable} props={activeProps} scopeText={scopeText} />}
      </div>

      {editable && (
        <div className="stack-lg">
          <section className="panel">
            <details className="fold">
              <summary><h2>Thêm dịp lễ hoặc mùa</h2><span className="muted small">App báo hotline tăng giá OTA trước ngày bắt đầu</span></summary>
              <ActionForm action={createRuleAction} submit="Thêm quy tắc"><EventFields props={activeProps} /></ActionForm>
            </details>
          </section>
          <section className="panel">
            <details className="fold">
              <summary><h2>Thêm khung giảm giá sát giờ</h2><span className="muted small">App lọc phòng trống từ đơn và báo hotline giảm giá</span></summary>
              <ActionForm action={createRuleAction} submit="Thêm quy tắc"><LastMinuteFields props={activeProps} /></ActionForm>
            </details>
          </section>
        </div>
      )}
    </>
  );
}

function RuleTable({ title, rules, editable, props, scopeText }: {
  title: string; rules: PricingRule[]; editable: boolean; props: Prop[]; scopeText: (ids: string[]) => string;
}) {
  return (
    <section className="panel">
      <header><h2>{title}</h2><span className="pill">{rules.length} quy tắc</span></header>
      {rules.length ? (
        <div className="tbl-wrap"><table className="price-tbl">
          <tbody>
            {rules.map((r) => (
              <tr key={r.id} className={r.active ? "" : "off"}>
                <td>
                  <b>{r.name}</b> <span className="pill">{P.PRICING_KIND_LABEL[r.kind as P.PricingKind] ?? r.kind}</span>{!r.active && <span className="pill warn"> Đang tắt</span>}
                  <div className="small">
                    {isEvent(r)
                      ? <>{P.rangeText(r.startOn!, r.endOn!)} · {P.eventChangeText(r)} · báo trước {r.notifyDaysBefore} ngày</>
                      : <>{r.slotLabel || "Khung"} {r.slotStart}–{r.slotEnd} · báo trước {String(r.hoursBefore).replace(".", ",")} giờ · giảm {String(r.discountPct).replace(".", ",")}%{r.floorPrice ? `, sàn ${r.floorPrice}k` : ""}{r.minEmptyPct ? ` · khi trống từ ${r.minEmptyPct}%` : ""} · {r.weekdays.length === 7 ? "mọi ngày" : r.weekdays.map((d) => P.WEEKDAY_LABEL[d]).join(", ")}</>}
                  </div>
                  <div className="hint">{scopeText(r.propertyIds)}{r.note ? ` · ${r.note}` : ""}</div>
                  {editable && (
                    <details className="fold price-edit">
                      <summary className="small">Sửa</summary>
                      <ActionForm action={updateRuleAction} submit="Lưu">
                        <input type="hidden" name="id" value={r.id} />
                        {isEvent(r) ? <EventFields props={props} r={r} /> : <LastMinuteFields props={props} r={r} />}
                      </ActionForm>
                      <div className="row" style={{ marginTop: 12 }}>
                        <ActionForm action={toggleRuleAction} className="row" submit={r.active ? "Tắt quy tắc" : "Bật quy tắc"} submitClass="btn sm">
                          <input type="hidden" name="id" value={r.id} /><input type="hidden" name="active" value={r.active ? "0" : "1"} />
                        </ActionForm>
                        <ActionForm action={deleteRuleAction} className="row" submit="Xóa" submitClass="btn sm" confirmText={`Xóa quy tắc "${r.name}"?`}>
                          <input type="hidden" name="id" value={r.id} />
                        </ActionForm>
                      </div>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ) : <p className="muted">Chưa có quy tắc.</p>}
    </section>
  );
}

function PropertyPicker({ props, selected }: { props: Prop[]; selected: string[] }) {
  return (
    <fieldset className="full price-props">
      <legend className="small muted">Cơ sở áp dụng (không chọn = mọi cơ sở)</legend>
      <div className="check-grid">
        {props.map((p) => (
          <label key={p.id} className="check-item"><input type="checkbox" name="propertyIds" value={p.id} defaultChecked={selected.includes(p.id)} />{p.name}</label>
        ))}
      </div>
    </fieldset>
  );
}

function EventFields({ props, r }: { props: Prop[]; r?: PricingRule }) {
  return (
    <>
      <label className="field"><span>Loại</span>
        <select name="kind" defaultValue={r?.kind ?? "HOLIDAY"}><option value="HOLIDAY">Lễ, ngày đặc biệt</option><option value="SEASON">Mùa</option></select>
      </label>
      <label className="field"><span>Tên dịp</span><input type="text" name="name" required defaultValue={r?.name ?? ""} placeholder="vd: Quốc khánh 2/9" /></label>
      <label className="field"><span>Từ ngày</span><input type="date" name="startOn" required defaultValue={r?.startOn ?? ""} /></label>
      <label className="field"><span>Đến ngày</span><input type="date" name="endOn" defaultValue={r?.endOn ?? ""} /></label>
      <label className="field"><span>Giá đêm tăng / giảm (%)</span><input type="text" inputMode="decimal" name="nightPct" defaultValue={r?.nightPct ?? ""} placeholder="vd: 15 hoặc -7" /></label>
      <label className="field"><span>Giá theo giờ tăng / giảm (%)</span><input type="text" inputMode="decimal" name="hourlyPct" defaultValue={r?.hourlyPct ?? ""} placeholder="vd: 10" /></label>
      <label className="field full"><span>Ghi chú giá cho hotline</span><input type="text" name="priceNote" defaultValue={r?.priceNote ?? ""} placeholder="vd: Đêm 1/9 giá T6, đêm 2/9 giá T7" /></label>
      <label className="field"><span>Báo hotline trước (ngày)</span><input type="number" name="notifyDaysBefore" min={0} max={90} defaultValue={r?.notifyDaysBefore ?? 14} /></label>
      <label className="field"><span>Ghi chú</span><input type="text" name="note" defaultValue={r?.note ?? ""} /></label>
      <PropertyPicker props={props} selected={r?.propertyIds ?? []} />
      <label className="check-item full"><input type="checkbox" name="active" defaultChecked={r?.active ?? true} />Đang áp dụng</label>
    </>
  );
}

function LastMinuteFields({ props, r }: { props: Prop[]; r?: PricingRule }) {
  const days = r?.weekdays ?? [0, 1, 2, 3, 4, 5, 6];
  return (
    <>
      <input type="hidden" name="kind" value="LAST_MINUTE" />
      <label className="field"><span>Tên quy tắc</span><input type="text" name="name" required defaultValue={r?.name ?? ""} placeholder="vd: Qua đêm còn trống" /></label>
      <label className="field"><span>Tên khung bán</span><input type="text" name="slotLabel" defaultValue={r?.slotLabel ?? ""} placeholder="vd: Qua đêm" /></label>
      <label className="field"><span>Khung bán từ</span><input type="time" name="slotStart" required defaultValue={r?.slotStart ?? "21:00"} /></label>
      <label className="field"><span>Đến</span><input type="time" name="slotEnd" required defaultValue={r?.slotEnd ?? "09:00"} /></label>
      <label className="field"><span>Báo trước giờ mở khung (giờ)</span><input type="text" inputMode="decimal" name="hoursBefore" defaultValue={r?.hoursBefore ?? 2} /></label>
      <label className="field"><span>Giảm (%)</span><input type="text" inputMode="decimal" name="discountPct" required defaultValue={r?.discountPct ?? 10} /></label>
      <label className="field"><span>Giá sàn (nghìn đồng, để trống nếu không có)</span><input type="number" name="floorPrice" min={0} defaultValue={r?.floorPrice ?? ""} placeholder="vd: 249" /></label>
      <label className="field"><span>Chỉ báo khi trống từ (% phòng của cơ sở)</span><input type="number" name="minEmptyPct" min={0} max={100} defaultValue={r?.minEmptyPct ?? 0} /></label>
      <fieldset className="full">
        <legend className="small muted">Áp dụng các ngày</legend>
        <div className="row">
          {P.WEEKDAY_LABEL.map((l, i) => (
            <label key={i} className="chip price-day"><input type="checkbox" name="weekdays" value={i} defaultChecked={days.includes(i)} /> {l}</label>
          ))}
        </div>
      </fieldset>
      <label className="field full"><span>Ghi chú</span><input type="text" name="note" defaultValue={r?.note ?? ""} /></label>
      <PropertyPicker props={props} selected={r?.propertyIds ?? []} />
      <label className="check-item full"><input type="checkbox" name="active" defaultChecked={r?.active ?? true} />Đang áp dụng</label>
    </>
  );
}
