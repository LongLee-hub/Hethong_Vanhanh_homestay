"use client";
/** Nút mở một khối <details> ở chỗ khác trên trang, cuộn tới và đặt con trỏ vào ô đầu tiên. */
export function OpenDetailsButton({ target, children, className = "btn primary" }: { target: string; children: React.ReactNode; className?: string }) {
  return (
    <button type="button" className={className} onClick={() => {
      const d = document.getElementById(target);
      if (!(d instanceof HTMLDetailsElement)) return;
      d.open = true;
      d.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      d.querySelector<HTMLElement>("select, input:not([type=hidden])")?.focus({ preventScroll: true });
    }}>{children}</button>
  );
}
