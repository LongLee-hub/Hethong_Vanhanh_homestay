"use client";
// "Báo cáo nhanh": chụp MỘT ảnh toàn cảnh phòng để hoàn thành phòng, không cần làm đủ checklist.
//
// - Bấm nút mở thẳng camera sau của điện thoại.
// - Chụp xong hiện ảnh xem trước, nhân viên bấm "Gửi và hoàn thành phòng" (hoặc "Chụp lại").
// - Ảnh nén ở điện thoại rồi tải thẳng lên kho; mạng chặn tải thẳng thì gửi qua máy chủ app như ảnh checklist.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { compress, put, within } from "@/lib/photo-client";

type State = { ok: boolean; error?: string } | null;
type Prepare = (t: { taskId: string }) => Promise<{ ok: true; stored: string; uploadUrl: string; thumbUploadUrl: string } | { ok: false; error: string }>;
type Confirm = (t: { taskId: string; stored: string }) => Promise<State>;
type Fallback = (s: State, f: FormData) => Promise<State>;

class UploadFailed extends Error {}

export function QuickReportButton({ taskId, roomName, prepare, confirm, fallback }: {
  taskId: string;
  roomName: string;
  prepare: Prepare;
  confirm: Confirm;
  fallback: Fallback;
}) {
  const router = useRouter();
  const [shot, setShot] = useState<{ url: string; file: File } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!f) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = URL.createObjectURL(f);
    setError(null);
    setShot({ url: urlRef.current, file: f });
  }

  async function send() {
    if (!shot || busy) return;
    setError(null);
    setBusy("Đang nén…");
    const prep = within(prepare({ taskId }).catch(() => null), 20_000, null);
    const { full, thumb } = await compress(shot.file);
    try {
      const p = await prep;
      if (p && !p.ok) throw new Error(p.error);
      try {
        if (!p) throw new UploadFailed();
        setBusy("Đang gửi 0%");
        await Promise.all([
          put(p.uploadUrl, full, (n) => setBusy(`Đang gửi ${n}%`)),
          thumb ? within(put(p.thumbUploadUrl, thumb).catch(() => null), 5_000, null) : null,
        ]);
      } catch {
        throw new UploadFailed();
      }
      setBusy("Đang hoàn thành…");
      const c = await within(
        confirm({ taskId, stored: p.stored }).catch(() => ({ ok: false, error: "Mất mạng khi lưu, thử gửi lại" })),
        30_000,
        { ok: false, error: "Lưu quá lâu (mạng yếu). Tải lại trang rồi thử lại." },
      );
      if (!c?.ok) throw new Error(c?.error ?? "Không hoàn thành được phòng");
    } catch (err) {
      if (!(err instanceof UploadFailed)) {
        setError((err as Error).message);
        setBusy(null);
        return;
      }
      setBusy("Đang gửi…");
      const fd = new FormData();
      fd.set("taskId", taskId);
      fd.set("photo", new File([full], "toan-canh.jpg", { type: "image/jpeg" }));
      const r = await fallback(null, fd).catch(() => ({ ok: false, error: "Mất mạng khi gửi ảnh, thử lại" }));
      if (!r?.ok) {
        setError(r?.error ?? "Không gửi được ảnh, thử lại");
        setBusy(null);
        return;
      }
    }
    setBusy(null);
    setShot(null);
    router.refresh();
  }

  return (
    <section className="clean-quick" aria-label="Báo cáo nhanh">
      <div className="clean-quick-text">
        <b>Báo cáo nhanh</b>
        <span className="small muted">Chụp 1 ảnh toàn cảnh phòng đã dọn xong để hoàn thành phòng, không cần làm đủ checklist. Đứng ở cửa, lấy cả giường, sàn và lối vào trong một khung.</span>
      </div>
      {shot ? (
        <div className="clean-quick-review">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot.url} alt={`Ảnh toàn cảnh phòng ${roomName}`} />
          <div className="clean-quick-actions">
            <button type="button" className="btn" onClick={() => input.current?.click()} disabled={!!busy}>Chụp lại</button>
            <button type="button" className="btn primary" onClick={send} disabled={!!busy} aria-busy={!!busy}>
              <span aria-live="polite">{busy ?? `Gửi và hoàn thành phòng ${roomName}`}</span>
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn clean-quick-btn" onClick={() => input.current?.click()}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="4" />
          </svg>
          Chụp ảnh toàn cảnh
        </button>
      )}
      <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPick} aria-label="Chụp ảnh toàn cảnh phòng" />
      {error && <span className="err small" role="alert">{error}</span>}
    </section>
  );
}
