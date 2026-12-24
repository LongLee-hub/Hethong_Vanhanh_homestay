"use client";
import { useRouter } from "next/navigation";

/** Ô chọn ngày bất kỳ (kể cả đã qua). `href` là đường dẫn có chữ DAY ở chỗ ngày. */
export function DayJump({ day, href }: { day: string; href: string }) {
  const router = useRouter();
  return (
    <input key={day} type="date" className="day-jump" defaultValue={day} aria-label="Chọn ngày"
      onChange={(e) => { if (/^20\d{2}-\d{2}-\d{2}$/.test(e.target.value)) router.push(href.replace("DAY", e.target.value)); }} />
  );
}
