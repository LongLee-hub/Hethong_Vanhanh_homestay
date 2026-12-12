"use client";
// Nút chụp ảnh cho một mục checklist: mở thẳng camera sau, xong là tự gửi, không cần bấm nút lưu.
//
// Cho nhanh:
// - Hiện ngay ảnh vừa chụp (xem trước tại máy) trong lúc gửi, nhân viên chụp tiếp mục khác được luôn.
// - Nén ảnh (1280px) và ảnh nhỏ (320px) ở điện thoại, cùng lúc đó xin link tải lên.
// - Ảnh tải THẲNG lên kho Supabase (song song ảnh gốc + ảnh nhỏ, có %), không vòng qua máy chủ app,
//   máy chủ chỉ nhận đường dẫn để gắn vào mục. Máy chủ không phải thu nhỏ ảnh nữa.
// - Nếu mạng chặn tải thẳng thì tự gửi lại theo cách cũ (qua máy chủ app).
import { useEffect, useRef, useState } from "react";

type State = { ok: boolean; error?: string } | null;
export type PhotoTarget = { index: number; taskId?: string; propertyId?: string; area?: string };
type Prepare = (t: PhotoTarget) => Promise<{ ok: true; stored: string; uploadUrl: string; thumbUploadUrl: string } | { ok: false; error: string }>;
type Confirm = (t: PhotoTarget & { stored: string }) => Promise<State>;

const FULL_PX = 1280;
const THUMB_PX = 320;

/** Chờ tối đa `ms`, quá thì trả `fallback` (để nút không bao giờ kẹt ở một bước). */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

// Giữ tham chiếu canvas tới khi toBlob trả kết quả: Safari trên iPhone đôi khi không bao giờ gọi lại toBlob
// nếu canvas bị thu hồi bộ nhớ giữa chừng (lỗi làm nút kẹt ở "Đang nén…").
const alive = new Set<HTMLCanvasElement>();

function toBlob(c: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  alive.add(c);
  return new Promise<Blob | null>((r) => {
    try {
      c.toBlob(r, "image/jpeg", quality);
    } catch {
      r(null);
    }
  }).finally(() => alive.delete(c));
}

function scaled(src: CanvasImageSource, w: number, h: number, px: number): HTMLCanvasElement {
  const k = Math.min(1, px / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** Nén ảnh 1280px, rồi lấy ảnh nhỏ 320px từ chính ảnh đã nén (làm lần lượt cho đỡ tốn bộ nhớ điện thoại). */
async function compressNow(f: File): Promise<{ full: Blob; thumb: Blob | null }> {
  const bmp = await createImageBitmap(f);
  let big: HTMLCanvasElement;
  try {
    big = scaled(bmp, bmp.width, bmp.height, FULL_PX);
  } finally {
    bmp.close();
  }
  const full = await toBlob(big, 0.75);
  if (!full) throw new Error("toBlob");
  const thumb = await toBlob(scaled(big, big.width, big.height, THUMB_PX), 0.7);
  big.width = big.height = 0; // trả bộ nhớ canvas ngay (Safari giới hạn tổng bộ nhớ canvas)
  return { full, thumb };
}

/** Nén không quá 10 giây; lỗi hoặc quá giờ thì gửi ảnh gốc (máy chủ tự tạo ảnh nhỏ khi cần). */
async function compress(f: File): Promise<{ full: Blob; thumb: Blob | null }> {
  const raw = { full: f as Blob, thumb: null };
  return within(compressNow(f).catch(() => raw), 10_000, raw);
}

/** PUT file lên link có chữ ký, báo % đã tải. */
function put(url: string, body: Blob, onPct?: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.setRequestHeader("Content-Type", "image/jpeg");
    if (onPct) x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(String(x.status))));
    x.onerror = () => reject(new Error("network"));
    x.timeout = 60_000;
    x.ontimeout = () => reject(new Error("network"));
    x.send(body);
  });
}

class UploadFailed extends Error {}

export function ItemPhotoButton({ prepare, confirm, fallback, taskId, extra, index, item, taken }: {
  /** Xin link tải thẳng lên kho (đã kiểm tra quyền). */
  prepare: Prepare;
  /** Báo máy chủ gắn ảnh đã tải vào mục. */
  confirm: Confirm;
  /** Cách cũ: gửi ảnh qua máy chủ app (dùng khi tải thẳng bị chặn). */
  fallback: (s: State, f: FormData) => Promise<State>;
  taskId?: string;
  /** Trường khác gửi kèm (checklist công việc chung gửi propertyId và area thay cho taskId). */
  extra?: { propertyId: string; area: string };
  index: number;
  item: string;
  taken: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);

  const showPreview = (url: string | null) => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreview(url);
  };
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    setError(null);
    showPreview(URL.createObjectURL(f));
    setBusy("Đang nén…");
    const target: PhotoTarget = { index, ...(taskId ? { taskId } : {}), ...(extra ?? {}) };
    // Nén và xin link cùng lúc
    const prep = within(prepare(target).catch(() => null), 20_000, null);
    const { full, thumb } = await compress(f);
    setBusy("Đang chuẩn bị…");
    try {
      const p = await prep;
      if (p && !p.ok) throw new Error(p.error); // lỗi nghiệp vụ (việc đã đóng, không có quyền…): không thử lại
      try {
        if (!p) throw new UploadFailed();
        setBusy("Đang gửi 0%");
        await Promise.all([
          put(p.uploadUrl, full, (n) => setBusy(`Đang gửi ${n}%`)),
          // Ảnh nhỏ chờ tối đa 5 giây; thiếu thì trang xem tự tạo lại
          thumb ? within(put(p.thumbUploadUrl, thumb).catch(() => null), 5_000, null) : null,
        ]);
      } catch {
        throw new UploadFailed();
      }
      setBusy("Đang lưu…");
      const c = await within(
        confirm({ ...target, stored: p.stored }).catch(() => ({ ok: false, error: "Mất mạng khi lưu ảnh, chụp lại" })),
        30_000,
        { ok: false, error: "Lưu ảnh quá lâu (mạng yếu). Tải lại trang rồi chụp lại." },
      );
      if (!c?.ok) throw new Error(c?.error ?? "Không lưu được ảnh");
    } catch (err) {
      if (!(err instanceof UploadFailed)) {
        setError((err as Error).message);
        showPreview(null);
        setBusy(null);
        return;
      }
      // Dự phòng: gửi ảnh đã nén qua máy chủ app như trước
      setBusy("Đang gửi…");
      const fd = new FormData();
      if (taskId) fd.set("taskId", taskId);
      if (extra) Object.entries(extra).forEach(([k, v]) => fd.set(k, v));
      fd.set("index", String(index));
      fd.set("photo", new File([full], "checklist.jpg", { type: "image/jpeg" }));
      const r = await fallback(null, fd).catch(() => ({ ok: false, error: "Mất mạng khi gửi ảnh, chụp lại" }));
      if (!r?.ok) {
        setError(r?.error ?? "Không gửi được ảnh, chụp lại");
        showPreview(null);
        setBusy(null);
        return;
      }
    }
    // Máy chủ đã gắn ảnh và vẽ lại trang (ảnh thật hiện ở ô bên trái): bỏ ảnh xem trước
    showPreview(null);
    setBusy(null);
  }

  return (
    <div className="clean-photo">
      <label className={`clean-shot ${taken || preview ? "taken" : "need"}`} aria-busy={!!busy}>
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="clean-shot-preview" src={preview} alt="" />
        ) : (
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="4" />
          </svg>
        )}
        <span aria-live="polite">{busy ?? (taken ? "Chụp lại" : "Chụp ảnh")}</span>
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onChange} disabled={!!busy} aria-label={`${taken ? "Chụp lại" : "Chụp"} ảnh: ${item}`} />
      </label>
      {error && <span className="err small" role="alert">{error}</span>}
    </div>
  );
}
