// Sự cố ở mọi cơ sở, gom từ hotline (CSKH ghi), báo cáo của dọn dẹp và đánh giá thấp. Thay tab Đánh giá và Daily report của giám sát.
import Link from "next/link";
import { getDb } from "@/lib/db";
import { ActionForm } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { NoAccess } from "@/components/NoAccess";
import { staffForProperties } from "@/lib/queries";
import { requireUser } from "@/lib/server";
import { photoHref } from "@/lib/storage";
import { hmVN, ISSUE_CATEGORY, roomShort } from "@/lib/services/cleaning";
import { canSupervise } from "@/lib/services/supervisor";
import { CASE_SOURCE, supervisorCases, type CaseSource } from "@/lib/services/supervisor-desk";
import { INCIDENT_CATEGORY, INCIDENT_TARGET_MIN, POSITIONS } from "@/lib/services/work-reports";
import { resolveReviewAction } from "../../cskh/actions";
import { resolveIncidentAction } from "../../bao-cao-cong-viec/actions";
import { assignIssueAction, resolveIssueAction } from "../../don-dep/actions";

const HANDLER: Record<string, string> = { SELF: "CSKH đang xử lý", SUPERVISOR: "CSKH chuyển cho giám sát", TECH: "Đã chuyển kỹ thuật" };
const ago = (m: number) => (m < 60 ? `${m} phút trước` : m < 1440 ? `${Math.floor(m / 60)} giờ trước` : `${Math.floor(m / 1440)} ngày trước`);

function Case({ title, detail, meta, pill, tone, children }: { title: string; detail: string; meta: React.ReactNode; pill: string; tone: string; children: React.ReactNode }) {
  return (
    <li>
      <details className="gs-case">
        <summary>
          <span className="gs-case-main"><b>{title}</b><span>{detail}</span><span className="small muted">{meta}</span></span>
          <span className={`pill ${tone}`}>{pill}</span>
        </summary>
        <div className="gs-case-do">{children}</div>
      </details>
    </li>
  );
}
const Done = ({ action, name, id, required, hint }: { action: Parameters<typeof ActionForm>[0]["action"]; name: string; id: string; required?: boolean; hint: string }) => (
  <ActionForm action={action} submit="Đã xử lý xong" okText="Đã đóng" className="gs-done">
    <input type="hidden" name={name} value={id} />
    <label className="field"><span>Đã xử lý thế nào{required ? "" : " (không bắt buộc)"}</span><textarea name="note" id={`n-${id}`} rows={2} required={required} placeholder={hint} /></label>
  </ActionForm>
);

export default async function Cases({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const sp = await searchParams;
  const db = getDb();
  const now = new Date();
  const v = await supervisorCases(db, user, sp.p || null, now);
  const src = (sp.n in CASE_SOURCE ? sp.n : null) as CaseSource | null;
  const pid = v.props.some((p) => p.id === sp.p) ? sp.p : "";
  const staff = v.clean.length ? await staffForProperties(db, [...new Set(v.clean.map((i) => i.propertyId))]) : [];
  const n = { hotline: v.hotline.length, clean: v.clean.length, review: v.review.length };
  const total = n.hotline + n.clean + n.review;
  const href = (s: CaseSource | null) => { const q = new URLSearchParams(); if (pid) q.set("p", pid); if (s) q.set("n", s); return `/giam-sat/su-co${q.size ? `?${q}` : ""}`; };
  const mins = (d: Date) => Math.max(0, Math.round((now.getTime() - d.getTime()) / 60_000));
  const show = (s: CaseSource) => !src || src === s;
  return (
    <div className="gs-narrow gs-stack">
      <AutoRefresh seconds={120} />
      <div className="topbar" style={{ paddingBottom: 0 }}><div><h1>Sự cố</h1><p className="small muted">{total} việc chưa xong. Đã đóng {v.closed} sự cố trong 7 ngày qua</p></div></div>
      <nav className="chips gs-filter" aria-label="Lọc theo nguồn" style={{ marginBottom: 0 }}>
        <Link className="chip" aria-pressed={!src} href={href(null)}>Tất cả {total}</Link>
        {(Object.keys(CASE_SOURCE) as CaseSource[]).map((s) => <Link key={s} className="chip" aria-pressed={src === s} href={href(s)}>{CASE_SOURCE[s]} {n[s]}</Link>)}
      </nav>
      {v.props.length > 1 && (
        <form className="gs-pick" method="get">
          {src && <input type="hidden" name="n" value={src} />}
          <label className="field"><span>Cơ sở</span><select name="p" id="case-p" defaultValue={pid}><option value="">Tất cả cơ sở</option>{v.props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <button className="btn">Lọc</button>
        </form>
      )}

      {show("hotline") && (
        <section className="panel gs-cases" aria-labelledby="h-hot">
          <header><h2 id="h-hot">Khách báo qua hotline</h2><span className="small muted">{n.hotline}</span></header>
          {n.hotline ? <ul>{v.hotline.map((i) => (
            <Case key={i.id} title={`${i.roomName ? `${roomShort(i.roomName)} ` : ""}${i.propertyName}`} detail={i.description} meta={`${INCIDENT_CATEGORY[i.category] ?? i.category}. Khách báo ${ago(i.minutes)}`}
              pill={i.minutes > INCIDENT_TARGET_MIN ? `${HANDLER[i.handler] ?? "Đang mở"}, quá ${INCIDENT_TARGET_MIN} phút` : HANDLER[i.handler] ?? "Đang mở"} tone={i.minutes > INCIDENT_TARGET_MIN ? "bad" : "warn"}>
              <Done action={resolveIncidentAction} name="id" id={i.id} hint="VD: đã mang thêm 2 khăn tắm lên phòng" />
            </Case>
          ))}</ul> : <p className="gs-none muted">Không có sự cố nào khách đang chờ.</p>}
        </section>
      )}

      {show("clean") && (
        <section className="panel gs-cases" aria-labelledby="h-clean">
          <header><h2 id="h-clean">Dọn dẹp báo</h2><span className="small muted">{n.clean}</span></header>
          {n.clean ? <ul>{v.clean.map((i) => (
            <Case key={i.id} title={`${i.roomName ? `${roomShort(i.roomName)} ` : ""}${i.propertyName}`} detail={i.description}
              meta={`${ISSUE_CATEGORY[i.category] ?? i.category}. ${i.reportedBy} báo ${ago(mins(i.reportedAt))}. ${i.assignee ? `Đang giao ${i.assignee}` : "Chưa giao ai"}`}
              pill={i.ageDays ? `Mở ${i.ageDays} ngày` : "Mới"} tone={i.ageDays >= 3 ? "bad" : i.ageDays >= 1 ? "warn" : ""}>
              {i.photoUrl && <a href={photoHref(i.photoUrl)} target="_blank" rel="noreferrer">Xem ảnh sự cố</a>}
              <ActionForm action={assignIssueAction} submit="Giao việc" okText="Đã giao" className="gs-pick" submitClass="btn">
                <input type="hidden" name="issueId" value={i.id} />
                <label className="field"><span>Người xử lý</span><select name="assigneeId" id={`as-${i.id}`} defaultValue={i.assigneeId ?? ""}><option value="">Chưa giao</option>{staff.filter((s) => s.propertyId === i.propertyId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              </ActionForm>
              <Done action={resolveIssueAction} name="issueId" id={i.id} hint="VD: đã thay khóa, giao lại 2 chìa" />
            </Case>
          ))}</ul> : <p className="gs-none muted">Dọn dẹp không báo sự cố nào đang mở.</p>}
        </section>
      )}

      {show("review") && (
        <section className="panel gs-cases" aria-labelledby="h-rev">
          <header><h2 id="h-rev">Đánh giá thấp cần xử lý</h2><span className="small muted">{n.review}</span></header>
          {n.review ? <ul>{v.review.map((r) => (
            <Case key={r.id} title={`${r.stars ? `${r.stars}★ ` : ""}${r.roomName ? `${roomShort(r.roomName)} ` : ""}${r.propertyName}`} detail={r.comment ?? "Khách không viết nhận xét"} meta={[r.guest, r.scores].filter(Boolean).join(". ")}
              pill={r.overdue ? "Quá hạn" : "Cần xử lý"} tone={r.overdue ? "bad" : "warn"}>
              <Done action={resolveReviewAction} name="id" id={r.id} required hint="VD: đã nhắc người dọn, thay rèm phòng tắm" />
            </Case>
          ))}</ul> : <p className="gs-none muted">Không còn đánh giá thấp nào chờ xử lý.</p>}
        </section>
      )}

      {!src && v.notes.length > 0 && (
        <section className="panel gs-cases" aria-labelledby="h-note">
          <header><h2 id="h-note">Ghi trong báo cáo cuối ca</h2><span className="small muted">Từ hôm qua</span></header>
          <ul>{v.notes.map((r) => (
            <li key={r.id} className="gs-note">
              <b>{r.name}, {(POSITIONS as Record<string, string>)[r.position]?.toLowerCase()}</b>
              <span className="small muted">{r.propertyName ? `${r.propertyName}. ` : ""}Nộp {hmVN(r.at)} ngày {r.date.slice(8)}/{r.date.slice(5, 7)}</span>
              {([["Chưa xong", r.unfinished], ["Sắp hết", r.supplies], ["Đồ khách để quên", r.lostItems], ["Bàn giao", r.handover]] as const).filter(([, t]) => t).map(([k, t]) => <p key={k}><span className="muted">{k}:</span> {t}</p>)}
            </li>
          ))}</ul>
        </section>
      )}
      <p className="small muted">Cần xem lại: <Link href="/reviews">toàn bộ đánh giá theo tháng</Link>, <Link href="/daily-report">báo cáo dọn phòng theo ngày</Link></p>
    </div>
  );
}
