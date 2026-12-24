"use client";
import { useEffect } from "react";

// Lịch lưới có sẵn mấy ngày trước ngày đang xem. Khi mở, cuộn ngang tới ngày đang xem và chừa một mép
// của ngày hôm trước để người dùng biết kéo sang trái là xem được quá khứ.
const PEEK = 24;

export function GridFocus({ target, day, days }: { target: string; day: string; days: number }) {
  useEffect(() => {
    const el = document.getElementById(target);
    const col = el?.querySelector<HTMLElement>(`[data-day="${day}"]`);
    const room = el?.querySelector<HTMLElement>(".cg-corner");
    if (!el || !col || !room) return;
    const go = (behavior: ScrollBehavior) => el.scrollTo({ left: Math.max(0, col.offsetLeft - room.offsetWidth - PEEK), behavior });
    go("instant");
    // "Hôm nay" khi đang ở đúng đường dẫn đó thì trang không tải lại: tự cuộn về
    const btn = document.querySelector("[data-grid-focus]");
    const back = () => go("smooth");
    btn?.addEventListener("click", back);
    return () => btn?.removeEventListener("click", back);
  }, [target, day, days]);
  return null;
}
