// Logic thuần (không DOM) cho luồng "Chụp liền" ảnh checklist dọn phòng: thứ tự chụp, mục tiếp theo, tên tệp theo mục.
// Tách riêng để test được và dùng chung cho máy chủ (đặt tên tệp) và điện thoại (khung chụp).

/** Một ô trong lượt chụp liền: một mục checklist bắt buộc ảnh. */
export interface ShotSlot {
  /** Vị trí mục trong checklist (để gắn ảnh vào đúng mục). */
  index: number;
  /** Thứ tự chụp, đếm từ 1 trong các mục cần ảnh ("3/13"). */
  order: number;
  item: string;
  hint: string | null;
  /** Mục đã có ảnh từ trước (chụp liền vẫn cho chụp lại). */
  taken: boolean;
}

type Item = { item: string; needPhoto?: boolean; hint?: string | null; photo?: string | null };

/** Các mục cần chụp, theo đúng thứ tự trong checklist. */
export function shotPlan(list: Item[]): ShotSlot[] {
  const out: ShotSlot[] = [];
  list.forEach((c, index) => {
    if (c.needPhoto) out.push({ index, order: out.length + 1, item: c.item, hint: c.hint || null, taken: !!c.photo });
  });
  return out;
}

/** Ô bắt đầu khi mở khung chụp: mục cần ảnh đầu tiên còn thiếu ảnh; đã đủ hết thì về mục đầu. */
export const firstSlot = (plan: ShotSlot[]): number => Math.max(0, plan.findIndex((s) => !s.taken));

/**
 * Ô tiếp theo sau khi chụp xong ô `cur`: ô sau gần nhất chưa có ảnh (chụp trong lượt này hoặc từ trước),
 * vòng lại từ đầu nếu cần. Trả null khi mọi ô đã có ảnh (chuyển sang màn xem lại).
 */
export function nextSlot(plan: ShotSlot[], shot: ReadonlySet<number>, cur: number): number | null {
  const has = (i: number) => plan[i].taken || shot.has(plan[i].index);
  for (let k = 1; k <= plan.length; k++) {
    const i = (cur + k) % plan.length;
    if (!has(i)) return i;
  }
  return null;
}

/** "Lòng bồn cầu: sạch" → "long-bon-cau-sach" (bỏ dấu tiếng Việt, chỉ giữ a-z0-9 và gạch nối). */
export function slugVN(s: string, max = 40): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, max)
    .replace(/-+$/, "");
}

/** Phần tên tệp theo mục: "m03-long-bon-cau-sach". Thứ tự 2 chữ số để xếp tệp đúng thứ tự khi xem trong kho. */
export const shotFileLabel = (order: number, item: string): string => {
  const slug = slugVN(item);
  return `m${String(Math.max(1, Math.min(99, Math.trunc(order)))).padStart(2, "0")}${slug ? `-${slug}` : ""}`;
};
