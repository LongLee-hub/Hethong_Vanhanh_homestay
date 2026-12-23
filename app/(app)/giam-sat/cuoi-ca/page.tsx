// Báo cáo cuối ca của giám sát: số liệu app tự điền, nhắc phòng chưa duyệt, rồi nộp báo cáo.
import Link from "next/link";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { NoAccess } from "@/components/NoAccess";
import { requireUser } from "@/lib/server";
import { canSupervise, supervisorHome } from "@/lib/services/supervisor";
import { positionOf } from "@/lib/services/work-reports";
import { propsAndRooms, ShiftReportPanel } from "../../bao-cao-cong-viec/panels";

export default async function EndOfShift() {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const db = getDb();
  const [h, { props }, position] = await Promise.all([supervisorHome(db, user), propsAndRooms(db, user, D.todayVN()), positionOf(db, user.id)]);
  const t = h.totals;
  return (
    <div className="gs-narrow gs-stack">
      <div className="topbar" style={{ paddingBottom: 0 }}><div><h1>Báo cáo cuối ca</h1><p className="small muted">Số liệu app tự điền, bạn chỉ viết phần còn lại</p></div></div>
      <dl className="panel gs-facts">
        <div><dt>Phòng đã duyệt</dt><dd>{t.accepted} trên {t.done} phòng dọn xong</dd></div>
        <div><dt>Phòng chưa dọn xong</dt><dd>{t.todo + t.doing}</dd></div>
        <div><dt>Kiểm đột xuất tuần này</dt><dd>{h.spotDone} trên {h.properties.length} cơ sở</dd></div>
      </dl>
      {t.waiting > 0 && <Link className="gs-remind" href="/giam-sat"><b>Còn {t.waiting} phòng chưa duyệt</b><span className="small">Duyệt nốt, hoặc ghi lý do ở ô bên dưới</span></Link>}
      {position ? <ShiftReportPanel title="Phần bạn viết" db={db} user={user} position={position} props={props} /> : <div className="empty">Tài khoản Admin chỉ xem, không nộp báo cáo cuối ca.</div>}
    </div>
  );
}
