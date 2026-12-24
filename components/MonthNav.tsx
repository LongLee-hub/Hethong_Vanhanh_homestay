import Link from "next/link";
import * as D from "@/lib/domain";

/** `min`/`max`: tháng xa nhất và gần nhất được xem; tới giới hạn thì mũi tên mờ đi. Không truyền thì không giới hạn. */
export function MonthNav({ month, path, extra = "", min, max }: { month: string; path: string; extra?: string; min?: string; max?: string }) {
  return (
    <div className="month-step">
      {min && month <= min
        ? <span className="btn sm" aria-disabled="true" aria-label="Không có tháng trước">‹</span>
        : <Link className="btn sm" href={`${path}?month=${D.prevMonth(month)}${extra}`} aria-label="Tháng trước">‹</Link>}
      <span className="num">{D.formatMonthVN(month)}</span>
      {max && month >= max
        ? <span className="btn sm" aria-disabled="true" aria-label="Không có tháng sau">›</span>
        : <Link className="btn sm" href={`${path}?month=${D.nextMonth(month)}${extra}`} aria-label="Tháng sau">›</Link>}
    </div>
  );
}

export const vnd = D.formatVND;
export const sign = (n: number) => (n < 0 ? "neg" : n > 0 ? "pos" : "");
