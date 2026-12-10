"use client";
// Nút quay video cho một mục checklist (ví dụ thử Netflix trên TV): mở thẳng chế độ quay video của camera sau,
// tải video thẳng lên kho lưu kèm % tiến độ, xong thì gắn vào mục và tự tick. Không nén video ở trình duyệt.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { MAX_VIDEO_BYTES, MAX_VIDEO_MB } from "@/lib/video";

type Prepare = (i: { taskId: string; index: number; type: string; size: number }) => Promise<{ ok: true; uploadUrl: string; stored: string } | { ok: false; error: string }>;
type Confirm = (i: { taskId: string; index: number; stored: string }) => Promise<{ ok: boolean; error?: string } | null>;

/** PUT file lên link có chữ ký, báo % đã tải. */
function put(url: string, f: File, onPct: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.setRequestHeader("Content-Type", f.type || "video/mp4");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(String(x.status))));
    x.onerror = () => reject(new Error("network"));
    x.send(f);
  });
}

const uploadError = (code: string) =>
  code === "network" ? "Mất mạng khi tải video, thử lại"
    : code === "413" ? `Kho lưu từ chối vì video quá lớn, quay ngắn lại (dưới ${MAX_VIDEO_MB}MB)`
      : `Không tải được video (lỗi ${code}), thử lại hoặc chụp ảnh thay`;

export function ItemVideoButton({ prepare, confirm, taskId, index, item, taken }: {
  prepare: Prepare;
  confirm: Confirm;
  taskId: string;
  index: number;
  item: string;
  taken: boolean;
}) {
  const router = useRouter();
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = pct !== null;

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    setError(null);
    if (f.size > MAX_VIDEO_BYTES) {
      setError(`Video ${Math.round(f.size / 1024 / 1024)}MB, quá ${MAX_VIDEO_MB}MB. Quay ngắn lại khoảng 10–15 giây.`);
      return;
    }
    setPct(0);
    try {
      const p = await prepare({ taskId, index, type: f.type, size: f.size });
      if (!p.ok) throw new Error(p.error);
      try {
        await put(p.uploadUrl, f, setPct);
      } catch (err) {
        throw new Error(uploadError((err as Error).message));
      }
      const c = await confirm({ taskId, index, stored: p.stored });
      if (!c?.ok) throw new Error(c?.error ?? "Không lưu được video");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPct(null);
    }
  }

  return (
    <div className="clean-photo">
      <label className={`clean-shot ${taken ? "taken" : "need"}`} aria-busy={busy}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2" y="6" width="14" height="12" rx="2" /><path d="m16 10 6-3v10l-6-3z" />
        </svg>
        <span>{busy ? `Đang tải ${pct}%` : taken ? "Quay lại" : "Quay video"}</span>
        <input type="file" accept="video/*" capture="environment" className="sr-only" onChange={onChange} disabled={busy} aria-label={`${taken ? "Quay lại" : "Quay"} video: ${item}`} />
      </label>
      {error && <span className="err small" role="alert">{error}</span>}
    </div>
  );
}
