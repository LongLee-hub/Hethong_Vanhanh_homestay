"use client";
import { useEffect } from "react";

// Trên điện thoại, lịch lưới có thanh cuộn riêng. Nếu khung lưới cao hơn phần màn hình còn lại,
// đáy khung nằm dưới thanh điều hướng cố định nên hàng phòng cuối bị che dù đã kéo hết cỡ.
// Ở đây đặt chiều cao khung vừa đúng từ đầu khung tới mép trên thanh điều hướng (tính cả vùng an toàn).
export function GridFit({ target }: { target: string }) {
  useEffect(() => {
    const el = document.getElementById(target);
    if (!el) return;
    const mq = window.matchMedia("(max-width: 640px)");
    const fit = () => {
      if (!mq.matches) { el.style.removeProperty("max-height"); return; }
      const bar = document.querySelector<HTMLElement>(".tabbar");
      const barTop = bar && getComputedStyle(bar).position === "fixed" ? bar.getBoundingClientRect().top : window.innerHeight;
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.maxHeight = `${Math.max(320, Math.floor(barTop - top - 8))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    mq.addEventListener("change", fit);
    return () => { window.removeEventListener("resize", fit); mq.removeEventListener("change", fit); };
  }, [target]);
  return null;
}
