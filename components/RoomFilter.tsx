"use client";
import { useEffect, useState } from "react";

// Ô tìm phòng ở góc lịch lưới: ẩn hàng phòng không khớp (theo tên phòng hoặc tên cơ sở) ngay khi gõ,
// ẩn luôn nhóm cơ sở không còn phòng nào. Không tải lại trang.
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().trim();

export function RoomFilter({ target, total }: { target: string; total: number }) {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(total);
  useEffect(() => {
    const root = document.getElementById(target);
    if (!root) return;
    const want = norm(q);
    let n = 0;
    for (const g of root.querySelectorAll<HTMLElement>("[data-group]")) {
      let any = false;
      for (const row of g.querySelectorAll<HTMLElement>("[data-q]")) {
        const hit = !want || norm(row.dataset.q ?? "").includes(want);
        row.hidden = !hit;
        if (hit) { any = true; n++; }
      }
      g.hidden = !any;
    }
    setShown(n);
  }, [q, target]);
  return (
    <label className="cg-search">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.35-4.35" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`${total} phòng`} aria-label="Tìm phòng" />
      {q && <span className="cg-search-n">{shown}</span>}
    </label>
  );
}
