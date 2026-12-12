// Nén và tải ảnh checklist ở điện thoại (dùng chung cho nút chụp từng mục và khung "Chụp liền").
// Chỉ chạy ở trình duyệt (canvas, XMLHttpRequest).

const FULL_PX = 1280;
const THUMB_PX = 320;

/** Chờ tối đa `ms`, quá thì trả `fallback` (để nút không bao giờ kẹt ở một bước). */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

// Giữ tham chiếu canvas tới khi toBlob trả kết quả: Safari trên iPhone đôi khi không bao giờ gọi lại toBlob
// nếu canvas bị thu hồi bộ nhớ giữa chừng (lỗi làm nút kẹt ở "Đang nén…").
const alive = new Set<HTMLCanvasElement>();

export function toBlob(c: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  alive.add(c);
  return new Promise<Blob | null>((r) => {
    try {
      c.toBlob(r, "image/jpeg", quality);
    } catch {
      r(null);
    }
  }).finally(() => alive.delete(c));
}

export function scaled(src: CanvasImageSource, w: number, h: number, px: number): HTMLCanvasElement {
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
export async function compress(f: File): Promise<{ full: Blob; thumb: Blob | null }> {
  const raw = { full: f as Blob, thumb: null };
  return within(compressNow(f).catch(() => raw), 10_000, raw);
}

/** PUT file lên link có chữ ký, báo % đã tải. */
export function put(url: string, body: Blob, onPct?: (n: number) => void): Promise<void> {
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

/** Lấy một khung hình từ camera đang mở: ảnh 1280px và ảnh nhỏ 320px, JPEG. */
export async function grabFrame(v: HTMLVideoElement): Promise<{ full: Blob; thumb: Blob | null }> {
  const big = scaled(v, v.videoWidth, v.videoHeight, FULL_PX);
  const full = await toBlob(big, 0.75);
  if (!full) throw new Error("toBlob");
  const thumb = await toBlob(scaled(big, big.width, big.height, THUMB_PX), 0.7);
  big.width = big.height = 0;
  return { full, thumb };
}
