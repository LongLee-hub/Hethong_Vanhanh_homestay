// Thẻ "Dọn ngay": gộp mọi phòng phải dọn gấp vào MỘT thẻ đỏ, mỗi phòng một dòng bấm được.
// Trước đây mỗi phòng một thẻ lớn: 6–7 phòng gấp đẩy lưới phòng xuống rất xa, và chữ dài tràn ra ngoài thẻ trên điện thoại hẹp.
import Link from "next/link";
import { hmVN, roomShort, type BoardRoom } from "@/lib/services/cleaning";

const WARN_ICON = (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" /></svg>
);
const CHEVRON = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
);

function arrivalLine(r: BoardRoom) {
  const head = r.nextCheckInAt ? `Khách đến ${hmVN(r.nextCheckInAt)}` : "Khách sắp đến";
  if (r.minutesToCheckIn === null) return head;
  return r.minutesToCheckIn >= 0 ? `${head}, còn ${r.minutesToCheckIn} phút` : `${head}, đã quá ${-r.minutesToCheckIn} phút`;
}

/**
 * @param limit  số phòng hiện tối đa (trang tổng quan); phòng còn lại xem ở `moreHref`.
 */
export function UrgentRooms({ rooms, limit, moreHref }: { rooms: BoardRoom[]; limit?: number; moreHref?: string }) {
  if (!rooms.length) return null;
  const shown = limit ? rooms.slice(0, limit) : rooms;
  const rest = rooms.length - shown.length;
  return (
    <section className="clean-alert" role="alert" aria-labelledby="clean-alert-title">
      <h2 id="clean-alert-title" className="clean-alert-head">
        {WARN_ICON}
        <span>{rooms.length === 1 ? `Dọn ngay phòng ${roomShort(rooms[0].roomName)}` : `Dọn ngay ${rooms.length} phòng`}</span>
      </h2>
      <ul className="clean-alert-list">
        {shown.map((r) => (
          <li key={r.taskId}>
            <Link href={`/don-dep/${r.taskId}`} className="clean-alert-row" title={`Mở checklist ${r.roomName}`}>
              <span className="clean-alert-room"><span className="sr-only">Mở checklist phòng </span>{roomShort(r.roomName)}</span>
              <span className="clean-alert-text">
                <span>{arrivalLine(r)}</span>
                <span className="clean-alert-sub">Đã làm {r.ticks}/{r.total} việc</span>
              </span>
              {CHEVRON}
            </Link>
          </li>
        ))}
      </ul>
      {rest > 0 && moreHref && <Link className="clean-alert-more" href={moreHref}>Xem thêm {rest} phòng dọn ngay</Link>}
    </section>
  );
}
