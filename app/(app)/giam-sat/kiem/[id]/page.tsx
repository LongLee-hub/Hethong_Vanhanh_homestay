// Phiếu kiểm đột xuất một phòng ở cơ sở (mỗi cơ sở ít nhất một lần mỗi tuần).
import { notFound } from "next/navigation";
import * as D from "@/lib/domain";
import { getDb } from "@/lib/db";
import { NoAccess } from "@/components/NoAccess";
import { PhotoInput } from "@/components/PhotoInput";
import { ScoreSheet } from "@/components/ScoreSheet";
import { requireUser } from "@/lib/server";
import { canSupervise } from "@/lib/services/supervisor";
import { FATAL_ERRORS, INSPECTION_ITEMS, PASS_SCORE } from "@/lib/services/work-reports";
import { propsAndRooms } from "../../../bao-cao-cong-viec/panels";
import { inspectAction } from "../../actions";
import { BackHome } from "../../parts";

export default async function SpotCheck({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canSupervise(user)) return <NoAccess />;
  const { id } = await params;
  const { props, roomList } = await propsAndRooms(getDb(), user, D.todayVN());
  const p = props.find((x) => x.id === id);
  if (!p) notFound();
  return (
    <div className="gs-narrow">
      <BackHome href="/giam-sat/co-so" label="Cơ sở" />
      <div className="gs-title"><h1>Kiểm đột xuất {p.name}</h1><p className="small muted">Chọn một phòng trống, chấm tại chỗ. Đạt từ {PASS_SCORE} điểm.</p></div>
      <ScoreSheet action={inspectAction} items={INSPECTION_ITEMS.map((i) => ({ ...i }))} fatals={Object.entries(FATAL_ERRORS)} pass={PASS_SCORE}
        hidden={{ kind: "SPOT", propertyId: p.id }} doneHref="/giam-sat/co-so" okLabel="Lưu phiếu đạt" failLabel="Lưu phiếu không đạt" noteLabel="Ghi chú"
        top={<label className="field"><span>Phòng</span><select name="roomId" id="gs-room" required defaultValue=""><option value="" disabled>Chọn phòng</option>{roomList.filter((r) => r.propertyId === p.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
        photoInput={<PhotoInput name="photo" label="Ảnh lỗi (nếu có)" camera />} />
    </div>
  );
}
