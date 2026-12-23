"use client";
// Form gọi server action, hiển thị lỗi nghiệp vụ trả về.
import { useActionState, useEffect, useRef, useState } from "react";

type State = { ok: boolean; error?: string; info?: string } | null;

export function ActionForm({ action, children, submit, className, okText, submitClass, confirmText }: {
  action: (s: State, f: FormData) => Promise<State>;
  children?: React.ReactNode;
  submit: string;
  className?: string;
  okText?: string;
  /** Lớp của nút gửi, mặc định "btn primary" */
  submitClass?: string;
  /** Hỏi lại trước khi gửi (thao tác không hoàn tác được) */
  confirmText?: string;
}) {
  const [state, run, pending] = useActionState(action, null);
  // Trang mới về cùng kết quả lưu đôi khi không được vẽ lại (React chờ mãi một phần đã tải xong): nút kẹt ở "Đang lưu…"
  // dù dữ liệu đã lưu. Trong lúc chờ, cập nhật nhẹ một trạng thái theo nhịp để React vẽ tiếp.
  const [, tick] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => {
    if (!pending) return;
    timer.current = setInterval(() => tick((n) => n + 1), 400);
    return () => clearInterval(timer.current);
  }, [pending]);
  return (
    <form
      action={run}
      className={className ?? "form-grid"}
      onSubmit={confirmText ? (e) => { if (!window.confirm(confirmText)) e.preventDefault(); } : undefined}
    >
      {children}
      <div className="full row">
        <button className={submitClass ?? "btn primary"} disabled={pending}>{pending ? "Đang lưu…" : submit}</button>
        {state?.error && <span className="err">{state.error}</span>}
        {state?.ok && (state.info || okText) && <span className="small pos">{state.info || okText}</span>}
      </div>
    </form>
  );
}
