"use client";
// Máy ảnh chấm công: chụp tại chỗ, in giờ, ngày, cơ sở, địa chỉ nơi chụp (tra từ GPS) và tên nhân viên lên ảnh rồi gửi kèm form.
// Ảnh in địa chỉ đọc được chứ không in tọa độ; tọa độ vẫn gửi kèm để mở bản đồ trong bảng ngày công.
// Ảnh in dấu ở trình duyệt (canvas) nên người quản lý xem ảnh là thấy ngay chụp lúc nào, ở đâu.
// Dùng cho cả vào ca và kết thúc ca (mode="out": cơ sở, ca đã cố định theo ca đang mở, dấu in ghi "Kết thúc ca").
// Máy không mở được camera trực tiếp (trình duyệt cũ, bị chặn quyền) thì dùng ô chụp ảnh của điện thoại, vẫn in dấu như trên.
import { useCallback, useEffect, useRef, useState } from "react";
import { shiftAt } from "@/lib/domain/dates";
import css from "./CameraStamp.module.css";

export type StampProperty = { id: string; name: string; address: string | null };
type Geo = { lat: number; lng: number; acc: number } | null;
type GeoState = "waiting" | "ok" | "denied" | "unsupported";
export type StampMode = "in" | "out";
const MODE_TAG: Record<StampMode, string> = { in: "VÀO CA", out: "KẾT THÚC CA" };

const TZ = "Asia/Ho_Chi_Minh";
const fmtTime = (d: Date) => d.toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fmtDate = (d: Date) => {
  const s = d.toLocaleDateString("vi-VN", { timeZone: TZ, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** Dòng địa điểm in trên ảnh. */
const fmtPlace = (geo: Geo, address: string | null) =>
  address ? `Tại: ${address}` : geo ? "Tại: chưa tra được địa chỉ" : "Không lấy được vị trí";
/** Khoảng cách (m) giữa hai tọa độ, đủ chính xác cho vài trăm mét. */
const dist = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

/** In khối dấu thời gian vào góc dưới trái ảnh. Cỡ chữ theo cạnh ngắn của ảnh để ảnh nhỏ hay lớn đều đọc được. */
export function drawStamp(ctx: CanvasRenderingContext2D, w: number, h: number, at: Date, place: StampProperty | undefined, geo: Geo, address: string | null, who: string, shift: string, mode: StampMode = "in") {
  const u = Math.min(w, h) / 100; // 1 đơn vị = 1% cạnh ngắn
  const pad = 3 * u;
  const big = 11 * u;
  const small = 3.4 * u;
  const lines = [fmtDate(at), place?.name ?? "", fmtPlace(geo, address), `${who} · ${shift}`].filter(Boolean);
  const lineH = small * 1.45;
  const blockH = big * 1.05 + lines.length * lineH + pad;
  const x = pad;
  const y = h - pad - blockH;

  // Nền mờ phía dưới để chữ trắng đọc được trên ảnh sáng
  const g = ctx.createLinearGradient(0, h - blockH - pad * 3, 0, h);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,.62)");
  ctx.fillStyle = g;
  ctx.fillRect(0, h - blockH - pad * 3, w, blockH + pad * 3);

  ctx.fillStyle = "#2e9c92"; // xanh ngọc logo
  ctx.fillRect(x, y + big * 0.12, 0.9 * u, blockH - pad * 0.6);

  ctx.fillStyle = "#fff";
  ctx.textBaseline = "top";
  ctx.shadowColor = "rgba(0,0,0,.45)";
  ctx.shadowBlur = u;
  const tx = x + 3 * u;
  ctx.font = `600 ${big}px "Be Vietnam Pro", system-ui, sans-serif`;
  ctx.fillText(fmtTime(at), tx, y);
  // Nhãn VÀO CA / KẾT THÚC CA cạnh giờ để nhìn ảnh biết ngay là ảnh nào
  const timeW = ctx.measureText(fmtTime(at)).width;
  ctx.font = `700 ${small * 1.1}px "Be Vietnam Pro", system-ui, sans-serif`;
  const tag = MODE_TAG[mode];
  const tagW = ctx.measureText(tag).width + 2.4 * u;
  const tagX = tx + timeW + 2.5 * u;
  const tagY = y + big * 0.5 - small * 0.8;
  ctx.shadowBlur = 0;
  ctx.fillStyle = mode === "in" ? "#2e9c92" : "#d9622b";
  ctx.fillRect(tagX, tagY, tagW, small * 1.6);
  ctx.fillStyle = "#fff";
  ctx.fillText(tag, tagX + 1.2 * u, tagY + small * 0.25);
  ctx.shadowBlur = u;
  ctx.font = `500 ${small}px "Be Vietnam Pro", system-ui, sans-serif`;
  lines.forEach((t, i) => ctx.fillText(t, tx, y + big * 1.05 + i * lineH, w - tx - pad));
  ctx.shadowBlur = 0;

  // Dấu nhận diện góc phải để ảnh chụp lại màn hình khó giả hơn
  ctx.font = `600 ${small * 0.9}px "Be Vietnam Pro", system-ui, sans-serif`;
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,.85)";
  ctx.fillText("baocaodau · chấm công", w - pad, h - pad - small);
  ctx.textAlign = "left";
}

export function CameraStamp({ properties, userName, shifts, name = "photo", mode = "in" }: {
  properties: StampProperty[];
  userName: string;
  /** Các ca còn vào được hôm nay. Ca sáng/tối chỉ hiện ca đúng với giờ hiện tại, người dùng không tự chọn. */
  shifts: { value: string; label: string; hint?: string }[];
  name?: string;
  /** "out": ảnh kết thúc ca; cơ sở và ca cố định theo ca đang mở nên không hiện ô chọn. */
  mode?: StampMode;
}) {
  const fixed = mode === "out";
  const [now, setNow] = useState(() => new Date());
  const [overtime, setOvertime] = useState(false);
  const usable = fixed ? shifts : shifts.filter((x) => x.value === "OVERTIME" || x.value === shiftAt(now));
  const current = usable.find((x) => (x.value === "OVERTIME") === overtime) ?? usable[0];
  const shift = current?.value ?? "";
  const shiftLabel = current?.label ?? "";
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? "");
  const place = properties.find((p) => p.id === propertyId);
  const [geo, setGeo] = useState<Geo>(null);
  const [geoState, setGeoState] = useState<GeoState>("waiting");
  const [address, setAddress] = useState<string | null>(null);
  const [addrLoading, setAddrLoading] = useState(false);
  const lookedUp = useRef<{ lat: number; lng: number } | null>(null);
  const pending = useRef<Promise<string | null> | null>(null);
  const [live, setLive] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [camError, setCamError] = useState<string | null>(null);
  /** Camera đã mở nhưng khung chưa có hình (iPhone chặn phát tự động, hoặc luồng chưa gắn được vào khung). */
  const [stalled, setStalled] = useState(false);
  const [shot, setShot] = useState<string | null>(null);
  /** Địa chỉ đã in vào ảnh vừa chụp, gửi kèm form cho đúng với ảnh. */
  const [shotAddress, setShotAddress] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastFile = useRef<File | null>(null);

  // React xóa form sau mỗi lần gửi; gửi lỗi (vd mất mạng) thì gắn lại ảnh đã chụp để khỏi phải chụp lại
  useEffect(() => {
    const form = fileInput.current?.form;
    if (!form) return;
    const onReset = () => setTimeout(() => {
      if (!lastFile.current || !fileInput.current) return;
      const dt = new DataTransfer();
      dt.items.add(lastFile.current);
      fileInput.current.files = dt.files;
    });
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!("geolocation" in navigator)) { setGeoState("unsupported"); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { setGeo({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }); setGeoState("ok"); },
      () => setGeoState((s) => (s === "ok" ? s : "denied")),
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Tra địa chỉ khi có vị trí, và tra lại khi người dùng đi xa hơn 30 m so với lần tra trước
  useEffect(() => {
    if (!geo) return;
    if (lookedUp.current && dist(lookedUp.current, geo) < 30) return;
    lookedUp.current = { lat: geo.lat, lng: geo.lng };
    setAddrLoading(true);
    const p = fetch(`/api/geocode?lat=${geo.lat}&lng=${geo.lng}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { address?: string | null } | null) => j?.address ?? null)
      .catch(() => null);
    pending.current = p;
    void p.then((a) => {
      if (pending.current !== p) return;
      if (a) setAddress(a);
      // Tra lỗi (mạng chập chờn) thì 15 giây sau cho tra lại
      else setTimeout(() => { if (pending.current === p) lookedUp.current = null; }, 15_000);
      setAddrLoading(false);
    });
  }, [geo]);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLive(false);
    setStalled(false);
  }, []);
  useEffect(() => stop, [stop]);

  /**
   * Gắn luồng camera vào khung video rồi phát.
   * iPhone (Safari) chỉ cho phát tự động khi video đã tắt tiếng và phát trong trang (muted + playsinline) ngay trên thẻ,
   * nên đặt cả thuộc tính lẫn property trước khi gọi play(). Phát bị chặn thì hiện nút "Chạm để bật hình".
   */
  const attach = useCallback(() => {
    const v = video.current;
    const s = stream.current;
    if (!v || !s) return;
    v.muted = true;
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    if (v.srcObject !== s) v.srcObject = s;
    v.play().then(() => setStalled(false)).catch(() => setStalled(true));
  }, []);

  // Khung video chỉ xuất hiện sau khi React vẽ lại với live = true, nên gắn luồng sau mỗi lần vẽ
  // (trước đây gắn trong requestAnimationFrame, có lúc chạy trước khi khung video có mặt: camera bật mà khung đen).
  useEffect(() => {
    if (live && !shot && video.current && stream.current && video.current.srcObject !== stream.current) attach();
  });

  // Mở camera 4 giây mà khung vẫn chưa có hình: cho bấm để bật hình, và hiện lối chụp bằng điện thoại
  useEffect(() => {
    if (!live || shot) return;
    const t = setTimeout(() => { if (!video.current?.videoWidth) setStalled(true); }, 4000);
    return () => clearTimeout(t);
  }, [live, shot]);

  async function start(f = facing) {
    setCamError(null);
    if (!navigator.mediaDevices?.getUserMedia) { setCamError("Máy không mở được camera trong trang. Dùng nút Chụp bằng điện thoại bên dưới."); return; }
    try {
      stop();
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: f, width: { ideal: 1600 }, height: { ideal: 1600 } }, audio: false });
      stream.current = s;
      setStalled(false);
      setLive(true);
      setShot(null);
      // Khung video đã có sẵn (đổi camera) thì gắn ngay; lần đầu mở thì effect phía trên gắn sau khi khung hiện ra
      attach();
    } catch {
      setCamError("Chưa được cấp quyền camera. Cho phép camera cho trang này trong cài đặt trình duyệt, hoặc dùng nút Chụp bằng điện thoại.");
    }
  }

  /** Vẽ nguồn ảnh lên canvas tối đa 1280px, in dấu, rồi gắn vào ô file ẩn của form. */
  async function finish(src: CanvasImageSource, sw: number, sh: number, mirror: boolean) {
    const k = Math.min(1, 1280 / Math.max(sw, sh));
    const c = document.createElement("canvas");
    c.width = Math.round(sw * k);
    c.height = Math.round(sh * k);
    const ctx = c.getContext("2d")!;
    if (mirror) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
    ctx.drawImage(src, 0, 0, c.width, c.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Bấm chụp lúc địa chỉ đang tra dở thì chờ tối đa 5 giây để ảnh có địa chỉ
    let addr = address;
    if (!addr && pending.current) addr = await Promise.race([pending.current, new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
    setShotAddress(addr);
    drawStamp(ctx, c.width, c.height, new Date(), place, geo, addr, userName, shiftLabel, mode);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.75));
    if (!blob || !fileInput.current) return;
    const dt = new DataTransfer();
    lastFile.current = new File([blob], `cham-cong-${Date.now()}.jpg`, { type: "image/jpeg" });
    dt.items.add(lastFile.current);
    fileInput.current.files = dt.files;
    setShot((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
  }

  async function capture() {
    const v = video.current;
    if (!v || !v.videoWidth) { setStalled(true); attach(); return; }
    await finish(v, v.videoWidth, v.videoHeight, facing === "user");
    stop();
  }

  async function fromPhone(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget; // giữ lại trước await: React bỏ currentTarget sau khi sự kiện xong
    const f = input.files?.[0];
    if (!f) return;
    const bmp = await createImageBitmap(f);
    await finish(bmp, bmp.width, bmp.height, false);
    input.value = "";
    stop();
  }

  function retake() {
    lastFile.current = null;
    if (fileInput.current) fileInput.current.value = "";
    setShot(null);
    setShotAddress(null);
    void start();
  }

  return (
    <div className={`full ${css.wrap}`}>
      {fixed ? (
        <p className="small muted">{place?.name} · {shiftLabel}. Chụp ảnh tại cơ sở để kết thúc ca.</p>
      ) : (<>
      <fieldset className={css.shifts}>
        <legend>Ca làm</legend>
        {!usable.length && <span className="small muted">Buổi này đã chấm đủ ca.</span>}
        {usable.map((x) => (
          <label key={x.value} className={css.shift} aria-checked={shift === x.value}>
            <input type="radio" name="shift" value={x.value} checked={shift === x.value} onChange={() => { setOvertime(x.value === "OVERTIME"); if (shot) retake(); }} />
            <b>{x.label}</b>{x.hint && <span className="small muted">{x.hint}</span>}
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span>Cơ sở</span>
        <select name="propertyId" id="propertyId" value={propertyId} onChange={(e) => { setPropertyId(e.target.value); if (shot) retake(); }}>
          {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      </>)}

      <div className={css.frame} data-state={shot ? "shot" : live ? "live" : "idle"}>
        {shot ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shot} alt={`Ảnh ${mode === "in" ? "vào ca" : "kết thúc ca"} đã in giờ và vị trí`} className={css.media} />
        ) : live ? (
          <>
            <video ref={video} className={`${css.media} ${facing === "user" ? css.mirror : ""}`} autoPlay playsInline muted
              onLoadedMetadata={() => { if (video.current?.paused) attach(); }}
              onPlaying={() => setStalled(false)} />
            {stalled && (
              <button type="button" className={css.resume} onClick={attach}>
                <b>Chạm để bật hình camera</b>
                <span className="small">Vẫn đen thì dùng nút Chụp bằng điện thoại bên dưới.</span>
              </button>
            )}
            <div className={css.stamp} aria-hidden="true">
              <b className={css.time}>{fmtTime(now)} <small className={css.tag} data-mode={mode}>{MODE_TAG[mode]}</small></b>
              <span>{fmtDate(now)}</span>
              <span>{place?.name}</span>
              <span>{!address && addrLoading ? "Đang tra địa chỉ…" : fmtPlace(geo, address)}</span>
            </div>
          </>
        ) : (
          <button type="button" className={css.open} onClick={() => start()}>
            <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="4" /></svg>
            <b>Mở máy ảnh</b>
            <span className="small">Chụp ảnh tại cơ sở. Giờ, ngày và vị trí được in lên ảnh.</span>
          </button>
        )}
      </div>

      <div className={css.controls}>
        {live && !shot && (
          <>
            <button type="button" className={css.shutter} onClick={capture} aria-label="Chụp ảnh"><i /></button>
            <button type="button" className="btn sm" onClick={() => { const f = facing === "user" ? "environment" : "user"; setFacing(f); void start(f); }}>Đổi camera</button>
          </>
        )}
        {shot && <button type="button" className="btn sm" onClick={retake}>Chụp lại</button>}
        {((!live && !shot) || stalled) && (
          <label className="btn sm">
            Chụp bằng điện thoại
            <input type="file" accept="image/*" capture="user" className="sr-only" onChange={fromPhone} />
          </label>
        )}
      </div>

      <p className={`small ${geoState === "ok" ? "muted" : "neg"}`} role="status">
        {geoState === "ok" && geo
          ? address ? `Địa chỉ in trên ảnh: ${address}.` : addrLoading ? "Đang tra địa chỉ nơi chụp…" : "Đã lấy vị trí nhưng chưa tra được địa chỉ. Vẫn chụp được, vị trí GPS vẫn được lưu."
          : geoState === "waiting" ? "Đang lấy vị trí… Bật định vị (GPS) trên điện thoại nếu chờ lâu."
          : geoState === "denied" ? "Chưa được cấp quyền vị trí. Cho phép vị trí cho trang này để ảnh có địa chỉ nơi chụp."
          : "Máy không hỗ trợ định vị, ảnh sẽ không có địa chỉ nơi chụp."}
      </p>
      {camError && <p className="small neg">{camError}</p>}

      <input ref={fileInput} type="file" name={name} accept="image/jpeg" className="sr-only" tabIndex={-1} aria-hidden="true" />
      {fixed && <><input type="hidden" name="shift" value={shift} /><input type="hidden" name="propertyId" value={propertyId} /></>}
      <input type="hidden" name="lat" value={geo?.lat ?? ""} />
      <input type="hidden" name="lng" value={geo?.lng ?? ""} />
      <input type="hidden" name="address" value={shotAddress ?? ""} />
      <input type="hidden" name="accuracy" value={geo ? Math.round(geo.acc) : ""} />
    </div>
  );
}
