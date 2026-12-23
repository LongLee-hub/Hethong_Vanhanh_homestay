"use client";
// Phiếu chấm phòng 100 điểm: điểm từng mục nằm cạnh ảnh của mục đó, tổng điểm và nút đổi theo kết quả ngay khi chấm.
import Link from "next/link";
import { startTransition, useActionState, useState } from "react";

type State = { ok: boolean; error?: string; info?: string } | null;
export interface ScoreItem { key: string; label: string; max: number }
const STEP = 5;

export function ScoreSheet({ action, items, fatals, pass, photos, hidden, okLabel, failLabel, top, photoInput, noteLabel, doneHref }: {
  action: (s: State, f: FormData) => Promise<State>;
  items: ScoreItem[];
  fatals: [string, string][];
  pass: number;
  /** Ảnh theo mục chấm, dựng sẵn ở máy chủ. */
  photos?: Record<string, React.ReactNode>;
  hidden: Record<string, string>;
  okLabel: string;
  failLabel: string;
  top?: React.ReactNode;
  photoInput: React.ReactNode;
  noteLabel: string;
  /** Có thì lưu xong khóa phiếu và hiện nút về trang này, tránh lưu trùng. */
  doneHref?: string;
}) {
  const [state, run, pending] = useActionState(action, null);
  const [score, setScore] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.key, i.max])));
  const [bad, setBad] = useState<string[]>([]);
  const set = (i: ScoreItem, v: number) => setScore((s) => ({ ...s, [i.key]: Math.max(0, Math.min(i.max, Math.round(v) || 0)) }));
  const total = items.reduce((n, i) => n + score[i.key], 0);
  const ok = total >= pass && !bad.length;
  return (
    <form className="gs-sheet" onSubmit={(e) => {
      // Gửi bằng FormData thay vì action của form để điểm đang chấm không bị xóa khi máy chủ báo lỗi
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      startTransition(() => run(f));
    }}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {top}
      <ul className="gs-items">
        {items.map((i) => (
          <li key={i.key}>
            <div className="gs-item">
              <span className="gs-item-name"><b>{i.label}</b>{photos && !photos[i.key] && <span className="small muted">Chưa có ảnh riêng</span>}</span>
              <button type="button" className="gs-step" aria-label={`Trừ ${STEP} điểm ${i.label}`} disabled={score[i.key] === 0} onClick={() => set(i, score[i.key] - STEP)}>−</button>
              <span className="gs-score"><input type="number" inputMode="numeric" name={`score_${i.key}`} min={0} max={i.max} value={score[i.key]} aria-label={`Điểm ${i.label}, tối đa ${i.max}`} onChange={(e) => set(i, Number(e.target.value))} />/{i.max}</span>
              <button type="button" className="gs-step" aria-label={`Cộng ${STEP} điểm ${i.label}`} disabled={score[i.key] === i.max} onClick={() => set(i, score[i.key] + STEP)}>+</button>
            </div>
            {photos?.[i.key]}
          </li>
        ))}
        {photos?.other && <li><b>Ảnh khác</b>{photos.other}</li>}
      </ul>
      <fieldset className="gs-fatal">
        <legend>Lỗi nghiêm trọng</legend>
        <p className="small muted">Chọn một lỗi là phòng không đạt</p>
        <div className="chips">
          {fatals.map(([k, label]) => (
            <label key={k} className="chip" data-on={bad.includes(k) || undefined}>
              <input type="checkbox" className="sr-only" name="fatal" value={k} checked={bad.includes(k)} onChange={(e) => setBad((b) => (e.target.checked ? [...b, k] : b.filter((x) => x !== k)))} />{label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field"><span>{noteLabel}</span><textarea name="note" id="gs-note" rows={2} placeholder="VD: Lau lại gương, còn vệt nước" /></label>
      {photoInput}
      <div className="gs-result" data-bad={!ok || undefined}>
        <div className="gs-total" aria-live="polite"><b className="num">{total} điểm</b><span className="small muted">{bad.length ? "Có lỗi nghiêm trọng" : ok ? `Đạt từ ${pass} điểm` : `Dưới ${pass} điểm`}</span></div>
        {state?.ok && doneHref ? <Link className="btn primary" href={doneHref}>Xong</Link>
          : <button className="btn primary" disabled={pending}>{pending ? "Đang lưu…" : ok ? okLabel : failLabel}</button>}
        {state?.error && <p className="err" role="alert">{state.error}</p>}
        {state?.ok && state.info && <p className="small pos" role="status">{state.info}</p>}
      </div>
    </form>
  );
}
