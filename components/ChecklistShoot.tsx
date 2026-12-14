"use client";
// "Chụp liền": một khung camera chụp lần lượt mọi mục checklist bắt buộc ảnh, không phải bấm từng nút rồi mở/đóng camera.
//
// - Mở camera sau một lần, đầu khung ghi "3/13" và tên mục, góc phải có ảnh mẫu (chạm để xem to), dưới là hướng dẫn chụp.
// - Bấm chụp: ảnh gắn vào mục đang chụp, khung tự chuyển sang mục tiếp theo chưa có ảnh.
// - Dải ảnh nhỏ phía dưới: chạm một mục để quay lại chụp lại mục đó.
// - Ảnh tải thẳng lên kho ngay trong lúc chụp (chạy nền), nhưng CHƯA gắn vào checklist.
//   Chụp xong vào màn xem lại cả lượt, chụp lại mục nào cũng được, bấm "Lưu" mới gắn cả lượt vào checklist (một lần ghi).
// - Tên tệp trên kho theo mục ("…-m03-long-bon-cau.jpg"), máy chủ đặt khi cấp link tải.
// - Có nút góc chụp 0.5x / 1x / 2x trên khung ngắm (máy nào có ống siêu rộng hoặc zoom thì mới hiện), nhớ lựa chọn cho lần sau.
//   Máy có nhiều camera sau nhưng không lộ tên ống kính thì hiện nút "Đổi ống kính".
// - Máy không mở được camera trong trang (trình duyệt cũ, chặn quyền): vẫn chạy cùng luồng, mỗi mục bấm một nút mở máy ảnh của điện thoại.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { firstSlot, nextSlot, shotFileLabel, type ShotSlot } from "@/lib/checklist-shoot";
import { compress, grabFrame, put, within } from "@/lib/photo-client";
import { applyZoom, backCameras, buildLenses, currentZoom, saveLens, savedLens, videoConstraints, zoomCaps, type Lens } from "@/lib/camera-lens";
import css from "./ChecklistShoot.module.css";

export type ShootSlot = ShotSlot & {
  /** Ảnh mẫu (link qua /api/photo), null nếu mục chưa có ảnh mẫu. */
  sampleThumb: string | null;
  sampleFull: string | null;
  /** Ảnh nhỏ của ảnh đã có từ trước. */
  photoThumb: string | null;
};

type State = { ok: boolean; error?: string } | null;
type Target = { index: number; taskId: string };
type Prepare = (t: Target) => Promise<{ ok: true; stored: string; uploadUrl: string; thumbUploadUrl: string } | { ok: false; error: string }>;
type SaveAll = (input: { taskId: string; photos: { index: number; stored: string }[] }) => Promise<State>;
type Fallback = (s: State, f: FormData) => Promise<State>;

type Shot = {
  /** Ảnh xem trước tại máy. */
  url: string;
  full: Blob;
  status: "uploading" | "ready" | "failed";
  pct: number;
  stored?: string;
  error?: string;
  /** Lần chụp thứ mấy của mục này (chụp lại thì bỏ kết quả tải của lần cũ). */
  n: number;
};

type Mode = "closed" | "camera" | "review";

export function ChecklistShoot({ taskId, slots, prepare, saveAll, fallback }: {
  taskId: string;
  slots: ShootSlot[];
  prepare: Prepare;
  saveAll: SaveAll;
  fallback: Fallback;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("closed");
  const [cur, setCur] = useState(0);
  const [shots, setShots] = useState<Record<number, Shot>>({});
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  const [live, setLive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [bigSample, setBigSample] = useState(false);
  const [flash, setFlash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const counter = useRef(0);
  // Góc chụp
  const [lenses, setLenses] = useState<Lens[]>([]);
  const [lens, setLens] = useState<string | null>(null);
  const [backIds, setBackIds] = useState<string[]>([]);
  const [switching, setSwitching] = useState(false);
  /** Camera chính (1x), để quay về từ ống siêu rộng. */
  const baseId = useRef<string | undefined>(undefined);

  const missing = slots.filter((s) => !s.taken).length;
  const slot = slots[cur];
  const newCount = Object.keys(shots).length;

  // ---------- Camera ----------
  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLive(false);
  }, []);

  const start = useCallback(async () => {
    setCamError(null);
    if (stream.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("Máy không mở được camera trong trang. Bấm nút bên dưới để chụp bằng máy ảnh của điện thoại.");
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(), audio: false });
      stream.current = s;
      baseId.current = s.getVideoTracks()[0]?.getSettings().deviceId;
      setLive(true);
      requestAnimationFrame(() => { if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}); } });
      void setupLenses();
    } catch {
      setCamError("Chưa được cấp quyền camera. Cho phép camera cho trang này, hoặc bấm nút bên dưới để chụp bằng máy ảnh của điện thoại.");
    }
  }, []);

  const track = () => stream.current?.getVideoTracks()[0];

  /** Thay luồng camera đang mở bằng camera khác (ống siêu rộng / camera chính). */
  async function switchTo(deviceId: string) {
    if (track()?.getSettings().deviceId === deviceId) return true;
    stream.current?.getTracks().forEach((t) => t.stop());
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(deviceId), audio: false });
    } catch {
      // Không mở được ống kính đó: quay về camera mặc định
      s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(), audio: false });
      stream.current = s;
      if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}); }
      return false;
    }
    stream.current = s;
    if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}); }
    return true;
  }

  async function chooseLens(l: Lens) {
    if (switching) return;
    setSwitching(true);
    try {
      let ok = true;
      if (l.deviceId) ok = await switchTo(l.deviceId);
      if (ok && l.kind === "zoom") ok = await applyZoom(track(), l.zoom) || l.zoom === 1;
      if (ok) { setLens(l.key); saveLens(l.key); }
      else setLens(l.kind === "device" ? "1" : lens);
    } catch {
      setCamError("Không đổi được góc chụp, đóng khung chụp rồi mở lại.");
    } finally {
      setSwitching(false);
    }
  }

  /** Sau khi mở camera: dò ống kính/zoom, dựng nút góc chụp, dùng lại góc đã chọn lần trước. */
  async function setupLenses() {
    const t = track();
    const caps = zoomCaps(t);
    const cams = await backCameras().catch(() => [] as MediaDeviceInfo[]);
    const list = buildLenses(caps, cams, baseId.current);
    setLenses(list);
    setBackIds(cams.map((c) => c.deviceId).filter(Boolean));
    if (!list.length) { setLens(null); return; }
    const z = currentZoom(t) ?? 1;
    const now = list.filter((l) => l.kind === "zoom").sort((a, b) => Math.abs((a as { zoom: number }).zoom - z) - Math.abs((b as { zoom: number }).zoom - z))[0];
    setLens(now?.key ?? "1");
    const want = list.find((l) => l.key === savedLens());
    if (want && want.key !== now?.key) await chooseLens(want);
  }

  /** Máy không lộ tên ống kính: xoay vòng qua các camera sau. */
  async function cycleCamera() {
    if (switching || backIds.length < 2) return;
    setSwitching(true);
    try {
      const curId = track()?.getSettings().deviceId;
      const nx = backIds[(backIds.indexOf(curId ?? "") + 1) % backIds.length];
      await switchTo(nx);
    } finally {
      setSwitching(false);
    }
  }

  useEffect(() => {
    if (mode === "camera") void start();
    else stop();
  }, [mode, start, stop]);

  // Gắn lại luồng camera khi khung video vừa hiện lại (quay về từ màn xem lại)
  useEffect(() => {
    if (live && video.current && stream.current && video.current.srcObject !== stream.current) {
      video.current.srcObject = stream.current;
      video.current.play().catch(() => {});
    }
  });

  // Khung chụp phủ cả màn hình: khóa cuộn trang phía sau
  useEffect(() => {
    if (mode === "closed") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [mode]);

  // Đóng trang thì tắt camera và trả bộ nhớ ảnh xem trước
  useEffect(() => () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    Object.values(shotsRef.current).forEach((s) => URL.revokeObjectURL(s.url));
  }, []);

  // ---------- Tải ảnh lên kho (chạy nền) ----------
  const patch = (index: number, n: number, p: Partial<Shot>) =>
    setShots((all) => (all[index]?.n === n ? { ...all, [index]: { ...all[index], ...p } } : all));

  async function upload(index: number, n: number, full: Blob, thumb: Blob | null) {
    patch(index, n, { status: "uploading", pct: 0, error: undefined });
    const p = await within(prepare({ index, taskId }).catch(() => null), 20_000, null);
    if (p && !p.ok) { patch(index, n, { status: "failed", error: p.error }); return; }
    try {
      if (!p) throw new Error("prepare");
      await Promise.all([
        put(p.uploadUrl, full, (pct) => patch(index, n, { pct })),
        thumb ? within(put(p.thumbUploadUrl, thumb).catch(() => null), 5_000, null) : null,
      ]);
      patch(index, n, { status: "ready", pct: 100, stored: p.stored });
    } catch {
      // Lúc bấm Lưu, ảnh lỗi tải thẳng sẽ được gửi qua máy chủ app (cách cũ)
      patch(index, n, { status: "failed", error: "Mạng chặn tải thẳng, sẽ gửi cách khác khi lưu" });
    }
  }

  function keep(index: number, full: Blob, thumb: Blob | null) {
    const n = ++counter.current;
    setShots((all) => {
      if (all[index]) URL.revokeObjectURL(all[index].url);
      return { ...all, [index]: { url: URL.createObjectURL(full), full, status: "uploading", pct: 0, n } };
    });
    void upload(index, n, full, thumb);
  }

  /** Sau khi chụp mục ở ô `at`: sang ô tiếp theo chưa có ảnh, hết thì sang màn xem lại. */
  function advance(at: number) {
    const done = new Set(Object.keys(shotsRef.current).map(Number));
    done.add(slots[at].index);
    const nx = nextSlot(slots, done, at);
    setBigSample(false);
    if (nx === null) setMode("review");
    else setCur(nx);
  }

  async function capture() {
    const v = video.current;
    if (!v || !v.videoWidth || busy || !slot) return;
    setBusy(true);
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    try {
      const { full, thumb } = await grabFrame(v);
      keep(slot.index, full, thumb);
      advance(cur);
    } catch {
      setCamError("Không chụp được khung hình, thử bấm chụp lại.");
    } finally {
      setBusy(false);
    }
  }

  async function fromPhone(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const f = input.files?.[0];
    input.value = "";
    if (!f || !slot) return;
    setBusy(true);
    try {
      const { full, thumb } = await compress(f);
      keep(slot.index, full, thumb);
      advance(cur);
    } finally {
      setBusy(false);
    }
  }

  function open() {
    setSaveError(null);
    setCur(firstSlot(slots));
    setMode("camera");
  }

  function close() {
    if (newCount && !confirm(`Đóng khung chụp? ${newCount} ảnh vừa chụp chưa được lưu vào checklist.`)) return;
    Object.values(shots).forEach((s) => URL.revokeObjectURL(s.url));
    setShots({});
    setMode("closed");
  }

  function retake(i: number) {
    setCur(i);
    setSaveError(null);
    setMode("camera");
  }

  // ---------- Lưu cả lượt ----------
  const pending = Object.values(shots).filter((s) => s.status === "uploading").length;

  async function save() {
    setSaveError(null);
    const entries = Object.entries(shots).map(([k, s]) => ({ index: Number(k), shot: s }));
    const direct = entries.filter((e) => e.shot.status === "ready" && e.shot.stored);
    const viaServer = entries.filter((e) => e.shot.status === "failed");
    try {
      if (direct.length) {
        setSaving(`Đang lưu ${direct.length} ảnh…`);
        const r = await within(
          saveAll({ taskId, photos: direct.map((e) => ({ index: e.index, stored: e.shot.stored! })) }).catch(() => ({ ok: false, error: "Mất mạng khi lưu, bấm Lưu lại" })),
          45_000,
          { ok: false, error: "Lưu quá lâu (mạng yếu), bấm Lưu lại" },
        );
        if (!r?.ok) throw new Error(r?.error ?? "Không lưu được ảnh");
        setShots((all) => {
          const next = { ...all };
          direct.forEach((e) => { URL.revokeObjectURL(next[e.index].url); delete next[e.index]; });
          return next;
        });
      }
      // Ảnh không tải thẳng được: gửi lần lượt qua máy chủ app (lần lượt để không ghi đè nhau)
      let k = 0;
      for (const e of viaServer) {
        setSaving(`Đang gửi ảnh qua máy chủ ${++k}/${viaServer.length}…`);
        const fd = new FormData();
        fd.set("taskId", taskId);
        fd.set("index", String(e.index));
        const s = slots.find((x) => x.index === e.index);
        fd.set("photo", new File([e.shot.full], `${shotFileLabel(s?.order ?? e.index + 1, s?.item ?? "")}.jpg`, { type: "image/jpeg" }));
        const r = await fallback(null, fd).catch(() => ({ ok: false, error: "Mất mạng khi gửi ảnh" }));
        if (!r?.ok) throw new Error(`${s ? `Mục ${s.order}: ` : ""}${r?.error ?? "Không gửi được ảnh"}`);
        setShots((all) => {
          const next = { ...all };
          URL.revokeObjectURL(next[e.index].url);
          delete next[e.index];
          return next;
        });
      }
      setSaving(null);
      setMode("closed");
      router.refresh();
    } catch (err) {
      setSaving(null);
      setSaveError(`${(err as Error).message}. Ảnh đã chụp vẫn còn, bấm Lưu lại.`);
    }
  }

  // ---------- Giao diện ----------
  const statusText = (s: Shot) => (s.status === "uploading" ? `Đang tải ${s.pct}%` : s.status === "ready" ? "Sẵn sàng" : "Gửi khi lưu");

  return (
    <>
      <button type="button" className={`btn primary ${css.launch}`} onClick={open}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="4" />
        </svg>
        {missing ? `Chụp liền ${missing} ảnh checklist` : `Chụp lại ảnh checklist (${slots.length} mục)`}
      </button>

      {mode !== "closed" && (
        <div className={css.sheet} role="dialog" aria-modal="true" aria-label="Chụp ảnh checklist">
          {mode === "camera" && slot && (
            <>
              <header className={css.head}>
                <span className={css.count}>{slot.order}/{slots.length}</span>
                <div className={css.title}>
                  <b>{slot.item}</b>
                  {slot.hint && <span>{slot.hint}</span>}
                </div>
                <button type="button" className={css.x} onClick={close} aria-label="Đóng khung chụp">×</button>
              </header>

              <div className={css.frame}>
                {live ? (
                  <video ref={video} className={css.media} playsInline muted autoPlay />
                ) : (
                  <div className={css.nocam}>
                    <p>{camError ?? "Đang mở camera…"}</p>
                    {camError && (
                      <label className={`btn primary ${css.phone}`} aria-busy={busy}>
                        {busy ? "Đang xử lý…" : `Chụp mục ${slot.order}`}
                        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={fromPhone} disabled={busy} />
                      </label>
                    )}
                  </div>
                )}
                {flash && <div className={css.flash} aria-hidden="true" />}
                {slot.sampleThumb && (
                  <button type="button" className={`${css.sample} ${bigSample ? css.sampleBig : ""}`} onClick={() => setBigSample((b) => !b)}
                    aria-label={bigSample ? "Thu nhỏ ảnh mẫu" : "Xem to ảnh mẫu"}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={bigSample ? slot.sampleFull ?? slot.sampleThumb : slot.sampleThumb} alt={`Ảnh mẫu: ${slot.item}`} />
                    <span>{bigSample ? "Chạm để thu nhỏ" : "Ảnh mẫu"}</span>
                  </button>
                )}
                {!slot.sampleThumb && <span className={`${css.sample} ${css.nosample}`}>Chưa có ảnh mẫu</span>}
                {shots[slot.index] && <span className={css.retakeTag}>Đang chụp lại mục này</span>}
                {live && lenses.length > 0 && (
                  <div className={css.lenses} role="group" aria-label="Góc chụp" aria-busy={switching}>
                    {lenses.map((l) => (
                      <button key={l.key} type="button" className={css.lens} aria-pressed={lens === l.key} disabled={switching}
                        onClick={() => void chooseLens(l)} aria-label={l.key === "wide" ? `Góc siêu rộng ${l.label}` : `Góc chụp ${l.label}`}>
                        {l.label}
                      </button>
                    ))}
                  </div>
                )}
                {live && !lenses.length && backIds.length > 1 && (
                  <div className={css.lenses}>
                    <button type="button" className={`${css.lens} ${css.lensWide}`} onClick={() => void cycleCamera()} disabled={switching}>
                      Đổi ống kính
                    </button>
                  </div>
                )}
              </div>

              <ol className={css.strip} aria-label="Các mục cần chụp">
                {slots.map((s, i) => {
                  const sh = shots[s.index];
                  const thumb = sh?.url ?? s.photoThumb;
                  return (
                    <li key={s.index}>
                      <button type="button" className={css.chip} aria-current={i === cur ? "step" : undefined} data-has={sh ? "new" : s.taken ? "old" : undefined}
                        onClick={() => { setCur(i); setBigSample(false); }} aria-label={`Mục ${s.order}: ${s.item}${sh ? ", đã chụp" : s.taken ? ", đã có ảnh" : ""}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {thumb ? <img src={thumb} alt="" /> : null}
                        <span>{s.order}</span>
                        {sh?.status === "uploading" && <i className={css.pct} style={{ width: `${sh.pct}%` }} />}
                      </button>
                    </li>
                  );
                })}
              </ol>

              <div className={css.controls}>
                <button type="button" className={css.side} onClick={() => setMode("review")} disabled={!newCount}>
                  Xem lại{newCount ? ` (${newCount})` : ""}
                </button>
                <button type="button" className={css.shutter} onClick={capture} disabled={!live || busy} aria-label={`Chụp mục ${slot.order}: ${slot.item}`}><i /></button>
                <button type="button" className={css.side} onClick={() => advance(cur)}>Bỏ qua</button>
              </div>
            </>
          )}

          {mode === "review" && (
            <>
              <header className={css.head}>
                <div className={css.title}>
                  <b>Xem lại {newCount} ảnh vừa chụp</b>
                  <span>Ảnh mờ hoặc sai góc thì bấm Chụp lại. Bấm Lưu mới gắn ảnh vào checklist và tick các mục.</span>
                </div>
                <button type="button" className={css.x} onClick={close} aria-label="Đóng khung chụp">×</button>
              </header>
              <ul className={css.grid}>
                {slots.map((s, i) => {
                  const sh = shots[s.index];
                  const img = sh?.url ?? s.photoThumb;
                  return (
                    <li key={s.index} className={css.card} data-state={sh ? sh.status : s.taken ? "old" : "missing"}>
                      <div className={css.pics}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {img ? <img src={img} alt={`Mục ${s.order}: ${s.item}`} /> : <span className={css.empty}>Chưa chụp</span>}
                        {s.sampleThumb && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img className={css.mini} src={s.sampleThumb} alt="Ảnh mẫu" title="Ảnh mẫu" />
                        )}
                      </div>
                      <div className={css.cardText}>
                        <b>{s.order}. {s.item}</b>
                        <span className="small">{sh ? statusText(sh) : s.taken ? "Giữ ảnh đã có" : "Chưa có ảnh"}</span>
                      </div>
                      <button type="button" className="btn sm" onClick={() => retake(i)}>{sh || s.taken ? "Chụp lại" : "Chụp"}</button>
                    </li>
                  );
                })}
              </ul>
              <div className={css.saveBar}>
                {saveError && <p className="err small" role="alert">{saveError}</p>}
                {slots.some((s) => !s.taken && !shots[s.index]) && (
                  <p className="small">Còn {slots.filter((s) => !s.taken && !shots[s.index]).length} mục chưa có ảnh. Vẫn lưu được, chụp nốt sau.</p>
                )}
                <button type="button" className="btn primary" onClick={save} disabled={!newCount || !!pending || !!saving}>
                  {saving ?? (pending ? `Đang tải ${pending} ảnh…` : `Lưu ${newCount} ảnh vào checklist`)}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
