// Lưu ảnh (hóa đơn, chuyển khoản, nghiệm thu) lên Supabase Storage.
// Ảnh đã được nén ở trình duyệt trước khi gửi (xem components/PhotoInput.tsx).
// Mỗi lần đọc ảnh từ Supabase đều tính vào egress của gói, nên trang danh sách chỉ hiện ảnh nhỏ (thumb)
// và trình duyệt được giữ ảnh lâu dài (đường dẫn ảnh là UUID, không bao giờ đổi nội dung).
import { HttpError } from "./auth/access";
import { VIDEO_TYPES } from "./video";

export const BUCKET = process.env.SUPABASE_BUCKET ?? "loci-photos";
const THUMB_DIR = "thumbs";
const THUMB_PX = 320;

function env() {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error("Chưa cấu hình SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY để lưu ảnh");
  return { base, key };
}

/** Thông báo dễ hiểu cho người dùng theo mã lỗi Supabase trả về. */
function storageError(status: number): HttpError {
  if (status === 402) return new HttpError(503, "Hệ thống lưu ảnh đang tạm khóa vì hết dung lượng gói. Báo admin để xử lý, ảnh chưa được lưu.");
  if (status === 404) return new HttpError(502, "Không lưu được ảnh: không tìm thấy kho ảnh (kiểm tra SUPABASE_BUCKET).");
  if (status === 401 || status === 403) return new HttpError(502, "Không lưu được ảnh: khóa Supabase không hợp lệ.");
  return new HttpError(502, `Không lưu được ảnh (lỗi ${status}), thử lại sau.`);
}

async function putObject(path: string, body: Buffer, type: string): Promise<Response> {
  const { base, key } = env();
  return fetch(`${base}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": type, "x-upsert": "true", "Cache-Control": "max-age=31536000" },
    body: new Uint8Array(body),
  });
}

/** Thu nhỏ ảnh về 320px JPEG để hiện trong danh sách; trả null nếu máy chủ không xử lý được ảnh. */
async function makeThumb(buf: Buffer): Promise<Buffer | null> {
  try {
    const sharp = (await import("sharp")).default;
    return await sharp(buf).rotate().resize(THUMB_PX, THUMB_PX, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
  } catch (e) {
    console.error("Không tạo được ảnh nhỏ", e);
    return null;
  }
}

/** "bucket/a/b.jpg" → "bucket/thumbs/a/b.jpg" */
const thumbOf = (stored: string) => {
  const i = stored.indexOf("/");
  return `${stored.slice(0, i)}/${THUMB_DIR}/${stored.slice(i + 1)}`;
};

export async function uploadPhoto(file: File, folder: string): Promise<string> {
  if (file.size > 8 * 1024 * 1024) throw new HttpError(400, "Ảnh quá 8MB");
  const ext = (file.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
  const path = `${folder}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const res = await putObject(path, buf, file.type || "image/jpeg");
  if (!res.ok) {
    console.error("Lưu ảnh lỗi", res.status, await res.text().catch(() => ""));
    throw storageError(res.status);
  }
  // Tạo sẵn ảnh nhỏ; lỗi ở bước này không làm hỏng việc lưu ảnh (trang xem sẽ tự tạo lại khi cần)
  const thumb = await makeThumb(buf);
  if (thumb) await putObject(`${THUMB_DIR}/${path}`, thumb, "image/jpeg").catch(() => null);
  // Bucket để private; trang hiển thị ảnh qua /api/photo?path=… có kiểm tra quyền
  return `${BUCKET}/${path}`;
}

/** Xin link tải lên có chữ ký cho một đường dẫn trong bucket (dùng một lần, hết hạn sau 2 giờ). */
async function signUpload(path: string): Promise<string> {
  const { base, key } = env();
  const res = await fetch(`${base}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error("Tạo link tải lên lỗi", res.status, await res.text().catch(() => ""));
    throw storageError(res.status);
  }
  const { url } = (await res.json()) as { url: string };
  return `${base}/storage/v1${url}`;
}

/** Phần tên theo mục ghép vào tên tệp ảnh: "m03" hoặc "m03-chu-khong-dau". */
const PHOTO_LABEL = /^m\d{2}(-[a-z0-9]+)*$/;

/** Thư mục ảnh checklist được phép tải thẳng từ trình duyệt. */
export const DIRECT_PHOTO_FOLDERS = ["cleaning", "area-checks"] as const;
export type DirectPhotoFolder = (typeof DIRECT_PHOTO_FOLDERS)[number];

/**
 * Ảnh checklist tải thẳng từ điện thoại lên Supabase, không đi vòng qua máy chủ app (nhanh gấp đôi, không tốn
 * thời gian thu nhỏ bằng sharp trên Vercel). Trình duyệt tự nén ảnh 1280px và ảnh nhỏ 320px rồi PUT cả hai song song.
 */
export async function createPhotoUpload(folder: DirectPhotoFolder, label?: string): Promise<{ stored: string; uploadUrl: string; thumbUploadUrl: string }> {
  // label: tên theo mục checklist ("m03-long-bon-cau", xem lib/checklist-shoot.ts) ghép sau mã ngẫu nhiên,
  // để mở kho ảnh là biết ảnh của mục nào. Mã ngẫu nhiên vẫn đứng trước nên đường dẫn không đoán được.
  const tail = label && PHOTO_LABEL.test(label) ? `-${label}` : "";
  const path = `${folder}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}${tail}.jpg`;
  const [uploadUrl, thumbUploadUrl] = await Promise.all([signUpload(path), signUpload(`${THUMB_DIR}/${path}`)]);
  return { stored: `${BUCKET}/${path}`, uploadUrl, thumbUploadUrl };
}

/** Đường dẫn ảnh do trình duyệt báo về có đúng dạng link đã cấp không (chống gắn ảnh của chỗ khác). */
export function isDirectPhotoPath(stored: string, folder: DirectPhotoFolder): boolean {
  const re = new RegExp(`^${BUCKET.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/${folder}/\\d{4}-\\d{2}-\\d{2}/[0-9a-f-]{36}(-${PHOTO_LABEL.source.slice(1, -1)})?\\.jpg$`);
  return re.test(stored);
}

/** Đọc ảnh đã lưu (dạng "bucket/đường-dẫn") từ bucket private bằng khóa máy chủ. Quyền xem kiểm tra ở lib/services/photos.ts. */
export async function fetchPhoto(stored: string): Promise<Response> {
  const { base, key } = env();
  return fetch(`${base}/storage/v1/object/authenticated/${stored}`, { headers: { Authorization: `Bearer ${key}` } });
}

/**
 * Đọc ảnh nhỏ. Ảnh cũ chưa có thumb: tải ảnh gốc một lần, thu nhỏ, lưu lại cho các lần sau.
 * Trả null nếu không đọc được ảnh gốc.
 */
export async function fetchThumb(stored: string): Promise<{ body: BodyInit; type: string } | null> {
  const t = await fetchPhoto(thumbOf(stored));
  if (t.ok && t.body) return { body: t.body, type: t.headers.get("content-type") ?? "image/jpeg" };
  const full = await fetchPhoto(stored);
  if (!full.ok) return null;
  const buf = Buffer.from(await full.arrayBuffer());
  const thumb = await makeThumb(buf);
  if (!thumb) return { body: new Uint8Array(buf), type: full.headers.get("content-type") ?? "image/jpeg" };
  const path = thumbOf(stored).slice(stored.indexOf("/") + 1);
  await putObject(path, thumb, "image/jpeg").catch(() => null);
  return { body: new Uint8Array(thumb), type: "image/jpeg" };
}

/** Đường dẫn ảnh gốc trong app, đi qua route có kiểm tra quyền. Dùng cho link "Xem ảnh". */
export const photoHref = (stored: string) => `/api/photo?path=${encodeURIComponent(stored)}`;

/** Đường dẫn ảnh nhỏ (320px) cho <img> trong danh sách, dashboard. */
export const photoThumbHref = (stored: string) => `/api/photo?path=${encodeURIComponent(stored)}&size=thumb`;

// ---------- Video checklist ----------

/**
 * Tạo link tải video thẳng từ trình duyệt lên Supabase (link có chữ ký, dùng một lần, hết hạn sau 2 giờ).
 * Trả đường dẫn sẽ lưu ("bucket/…") và URL để trình duyệt PUT file lên.
 */
export async function createVideoUpload(folder: string, type: string): Promise<{ stored: string; uploadUrl: string }> {
  const ext = VIDEO_TYPES[type] ?? "mp4";
  const path = `${folder}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
  return { stored: `${BUCKET}/${path}`, uploadUrl: await signUpload(path) };
}

/** File đã có trong kho chưa (trình duyệt báo tải xong nhưng máy chủ vẫn kiểm tra lại). */
export async function storedObjectExists(stored: string): Promise<boolean> {
  const { base, key } = env();
  // Có hạn giờ: không để request tới kho treo làm kẹt nút trên điện thoại
  const res = await fetch(`${base}/storage/v1/object/authenticated/${stored}`, {
    headers: { Authorization: `Bearer ${key}`, Range: "bytes=0-0" },
    signal: AbortSignal.timeout(8_000),
  });
  await res.arrayBuffer().catch(() => null);
  return res.ok;
}

/**
 * Link xem video có chữ ký, sống 1 giờ. Video phát thẳng từ Supabase (hỗ trợ tua, Safari trên iPhone cần điều này)
 * thay vì đi qua máy chủ app. Quyền xem đã kiểm tra trước khi gọi hàm này.
 */
export async function signedVideoUrl(stored: string, expiresIn = 3600): Promise<string | null> {
  const { base, key } = env();
  const res = await fetch(`${base}/storage/v1/object/sign/${stored}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn }),
  });
  if (!res.ok) return null;
  const { signedURL } = (await res.json()) as { signedURL: string };
  return `${base}/storage/v1${signedURL}`;
}
