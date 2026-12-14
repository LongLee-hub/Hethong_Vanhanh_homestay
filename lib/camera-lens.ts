// Chọn góc chụp cho camera trong trang (getUserMedia): 0.5x góc siêu rộng, 1x, 2x.
//
// Điện thoại cho góc rộng theo một trong hai cách:
// - Camera có "zoom" nhỏ hơn 1 (Android Chrome trên nhiều máy, camera ảo nhiều ống kính của iPhone): đặt zoom.
// - Ống kính siêu rộng là một camera riêng ("Back Ultra Wide Camera", "Camera góc siêu rộng…"): mở camera đó.
// Máy không lộ tên ống kính (một số Android) nhưng có nhiều camera sau: cho nút "Đổi ống kính" xoay vòng.

export type Lens =
  | { key: string; label: string; kind: "zoom"; zoom: number; deviceId?: string }
  | { key: string; label: string; kind: "device"; deviceId: string };

type ZoomCaps = { min: number; max: number };

const ULTRA = /ultra|siêu rộng|sieu rong|góc rộng|0[.,]5/i;
const FRONT = /front|trước|truoc|user|facetime|selfie/i;
const SKIP = /tele|dual|triple|kép|ba ống|depth|ir\b|infrared/i;

/** Đọc khả năng zoom của luồng camera (nếu trình duyệt hỗ trợ). */
export function zoomCaps(track: MediaStreamTrack | undefined): ZoomCaps | null {
  const caps = (track?.getCapabilities?.() ?? {}) as { zoom?: { min?: number; max?: number } };
  const z = caps.zoom;
  if (!z || typeof z.min !== "number" || typeof z.max !== "number" || z.max <= z.min) return null;
  return { min: z.min, max: z.max };
}

export function currentZoom(track: MediaStreamTrack | undefined): number | null {
  const s = (track?.getSettings?.() ?? {}) as { zoom?: number };
  return typeof s.zoom === "number" ? s.zoom : null;
}

/** Các camera mặt sau (sau khi đã cấp quyền thì mới có tên). */
export async function backCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  return all.filter((d) => !FRONT.test(d.label));
}

const fmt = (z: number) => `${Number(z.toFixed(1))}x`;

/**
 * Danh sách nút góc chụp cho camera đang mở.
 * `baseDeviceId` là camera chính (1x) để quay về từ ống siêu rộng.
 */
export function buildLenses(caps: ZoomCaps | null, cams: MediaDeviceInfo[], baseDeviceId: string | undefined): Lens[] {
  const out: Lens[] = [];
  const ultra = cams.find((d) => ULTRA.test(d.label) && !SKIP.test(d.label));
  if (caps && caps.min < 1) {
    // Camera có zoom xuống dưới 1: chuyển góc bằng zoom, không cần đổi camera
    out.push({ key: "wide", label: fmt(Math.max(caps.min, 0.5)), kind: "zoom", zoom: Math.max(caps.min, 0.5), deviceId: baseDeviceId });
    out.push({ key: "1", label: "1x", kind: "zoom", zoom: 1, deviceId: baseDeviceId });
    if (caps.max >= 2) out.push({ key: "2", label: "2x", kind: "zoom", zoom: 2, deviceId: baseDeviceId });
    return out;
  }
  if (ultra && ultra.deviceId !== baseDeviceId) {
    out.push({ key: "wide", label: "0.5x", kind: "device", deviceId: ultra.deviceId });
  }
  if (baseDeviceId) out.push({ key: "1", label: "1x", kind: "zoom", zoom: caps ? Math.max(caps.min, 1) : 1, deviceId: baseDeviceId });
  if (caps && caps.max >= 2 && baseDeviceId) out.push({ key: "2", label: "2x", kind: "zoom", zoom: 2, deviceId: baseDeviceId });
  return out.length > 1 ? out : [];
}

/** Đặt zoom cho luồng đang mở; trả false nếu máy không nhận. */
export async function applyZoom(track: MediaStreamTrack | undefined, zoom: number): Promise<boolean> {
  if (!track) return false;
  try {
    await track.applyConstraints({ advanced: [{ zoom } as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}

/**
 * Ràng buộc mở camera. Xin khung 4:3 (đúng tỉ lệ cảm biến) để không bị cắt mất hai bên như khung 16:9,
 * tức là lấy được trọn góc nhìn của ống kính.
 */
export function videoConstraints(deviceId?: string): MediaTrackConstraints {
  const base: MediaTrackConstraints = { width: { ideal: 1920 }, height: { ideal: 1440 }, aspectRatio: { ideal: 4 / 3 } };
  return deviceId ? { ...base, deviceId: { exact: deviceId } } : { ...base, facingMode: { ideal: "environment" } };
}

const KEY = "loci.checklist.lens";
export function savedLens(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
export function saveLens(key: string) {
  try { localStorage.setItem(KEY, key); } catch { /* trình duyệt chặn lưu: bỏ qua */ }
}
