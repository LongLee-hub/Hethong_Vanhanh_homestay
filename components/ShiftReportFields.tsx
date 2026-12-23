"use client";
// Các ô báo cáo cuối ca trong form kết thúc ca. Giữ chữ trong state: gửi lỗi (mất mạng) thì React xóa form nhưng chữ đã gõ vẫn còn.
import { useState } from "react";

export function ShiftReportFields({ ask, initial }: { ask: { day: boolean; night: boolean }; initial: { msgDay: string; msgNight: string; unfinished: string; handover: string } }) {
  const [v, setV] = useState(initial);
  const bind = (k: keyof typeof initial) => ({ name: k, id: `kc-${k}`, value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((o) => ({ ...o, [k]: e.target.value })) });
  return (
    <>
      <label className="field full"><span>Bàn giao cho ca sau (bắt buộc)</span><textarea rows={3} required placeholder="Khách cần theo dõi, việc đang dở. Không có gì thì ghi: Không có" {...bind("handover")} /></label>
      <label className="field full"><span>Việc chưa xong, lý do</span><textarea rows={2} {...bind("unfinished")} /></label>
      {ask.day && <label className="field"><span>Phút phản hồi tin nhắn TB, ca ngày</span><input type="number" min={0} inputMode="numeric" {...bind("msgDay")} /></label>}
      {ask.night && <label className="field"><span>Phút phản hồi tin nhắn TB, ca đêm</span><input type="number" min={0} inputMode="numeric" {...bind("msgNight")} /></label>}
    </>
  );
}
