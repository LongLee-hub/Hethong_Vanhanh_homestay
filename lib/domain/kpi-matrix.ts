// Bảng KPI theo ma trận David Parmenter (file "kpi-matrix-david-parmenter.xlsx" NotebookLM đề xuất):
// 18 chỉ số chia theo bộ phận và 3 tầng KRI (kết quả cốt lõi) / PI-RI (hiệu suất bộ phận) / Winning KPI (tác động ngay).
// Logic thuần, không đọc DB: service lib/services/kpi-matrix.ts gom số liệu tháng thành PropertySnap rồi gọi buildKpiMatrix.

export type Dept = "bgd" | "gsbp" | "nvdd" | "cskh" | "ktbt";
export type Tier = "KRI" | "PI" | "WIN";
/** ok/warn/bad: đã chấm theo ngưỡng. info: đo được nhưng ngưỡng cần thêm dữ liệu. empty: chưa phát sinh trong kỳ. none: app chưa có nguồn dữ liệu. */
export type MatrixStatus = "ok" | "warn" | "bad" | "info" | "empty" | "none";

export const DEPTS: { key: Dept; name: string; who: string }[] = [
  { key: "bgd", name: "Ban Giám đốc", who: "Anh Long và quản lý chung" },
  { key: "gsbp", name: "Giám sát buồng phòng", who: "Giám sát chất lượng" },
  { key: "nvdd", name: "Nhân viên dọn dẹp", who: "Buồng phòng" },
  { key: "cskh", name: "Chăm sóc khách hàng", who: "Hotline ca sáng, ca tối" },
  { key: "ktbt", name: "Kỹ thuật và bảo trì", who: "Cộng tác viên, thợ ngoài" },
];
export const TIERS: { key: Tier; name: string; hint: string }[] = [
  { key: "KRI", name: "KRI", hint: "Kết quả cốt lõi theo tháng, quý" },
  { key: "PI", name: "PI / RI", hint: "Hiệu suất bộ phận theo tuần, tháng" },
  { key: "WIN", name: "Winning KPI", hint: "Tác động ngay, cảnh báo sớm" },
];

export interface CleaningSnap {
  done: boolean;
  late: boolean;
  missing: boolean;
  minutes: number | null;
  completedById: string | null;
  /** Người được giao (để tính phòng trễ chưa ai bấm xong). */
  assigneeId?: string | null;
}
export interface IssueSnap {
  category: string; // KEY, SUPPLY, BROKEN, OTHER
  reportedAt: Date;
  resolvedAt: Date | null;
  /** Đã khắc phục nhưng cùng phòng (hoặc cùng cơ sở nếu không gắn phòng) và cùng loại lại báo trong 30 ngày sau. */
  recurred: boolean;
}
/** Số liệu một cơ sở trong kỳ (tháng đang xem, đến hết hôm nay nếu là tháng hiện tại). */
export interface PropertySnap {
  id: string;
  name: string;
  availableNights: number;
  soldNights: number;
  /** Doanh thu đã trừ hoa hồng OTA, cộng theo đêm (gồm thuê giờ). */
  revenue: number;
  /** Chi phí buồng phòng của kỳ: lương dọn dẹp, giặt là, nhu yếu phẩm, vật tư tiêu hao (theo tên loại chi phí). */
  hkCost: number;
  /** Chi phí sửa chữa, bảo trì của kỳ. */
  repairCost: number;
  reviews: { overall: number | null; cleanliness: number | null }[];
  cleanings: CleaningSnap[];
  orders: number;
  cancelledOrders: number;
  hourlyOrders: number;
  /** Đơn thuê giờ của cùng số ngày đầu tháng trước. */
  hourlyOrdersPrev: number;
  issues: IssueSnap[];
  /** Listing giám sát đã kiểm thứ hạng ở tuần gần nhất trong kỳ, và số listing nằm ở trang 1. */
  listings?: { checked: number; top: number };
}

export interface MatrixKpi {
  no: number;
  dept: Dept;
  tier: Tier;
  name: string;
  target: string;
  frequency: string;
  source: string;
  action: string;
  status: MatrixStatus;
  /** Số chính; null khi chưa đo được. */
  value: string | null;
  detail: string;
  /** Thanh tiến độ 0–100 và vạch mục tiêu (nếu có). */
  bar?: { fill: number; mark: number | null };
}

export interface PropertyKpiRow {
  id: string;
  name: string;
  occupancy: number | null;
  hkCostPct: number | null;
  cleanFive: number;
  cleanFiveNeed: number;
  lowReviews: number;
  checklistPct: number | null;
  late: number;
  cleanMinutes: number | null;
  openIssues: number;
}

export const OCCUPANCY_TARGET = 90;
export const HK_COST_OK = 10;
export const HK_COST_MAX = 12;
export const CLEAN_FIVE_PER_PROPERTY = 5;
export const FIVE_STAR_SYSTEM = 50;
export const LOW_SCORE = 3;
export const CLEAN_MINUTES_OK = 45;
export const KEY_MINUTES_OK = 15;
export const URGENT_MINUTES_OK = 45;

const r1 = (n: number) => Math.round(n * 10) / 10;
const num = (n: number) => String(r1(n)).replace(".", ",");
const pct = (n: number) => `${num(n)}%`;
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** Chỉ tiêu tháng quy về số ngày đã qua: tháng đang chạy thì 5 review/tháng mới cần ceil(5 × ngày đã qua ÷ số ngày). */
export const prorate = (monthly: number, daysElapsed: number, daysInMonth: number) =>
  daysElapsed >= daysInMonth ? monthly : Math.ceil((monthly * daysElapsed) / daysInMonth);

const minutesTxt = (m: number) => (m >= 120 ? `${num(m / 60)} giờ` : `${m} phút`);
const resolveMinutes = (i: IssueSnap) => (i.resolvedAt ? Math.max(0, Math.round((i.resolvedAt.getTime() - i.reportedAt.getTime()) / 60_000)) : null);
const short = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${num(n / 1e9)} tỷ`;
  if (a >= 1e6) return `${num(n / 1e6)} tr`;
  if (a >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
};

/** Ngưỡng "càng cao càng tốt": ok từ okAt, warn từ warnAt. */
const higher = (v: number, okAt: number, warnAt: number): MatrixStatus => (v >= okAt ? "ok" : v >= warnAt ? "warn" : "bad");
/** Ngưỡng "càng thấp càng tốt". */
const lower = (v: number, okAt: number, warnAt: number): MatrixStatus => (v <= okAt ? "ok" : v <= warnAt ? "warn" : "bad");

export function propertyRow(p: PropertySnap, daysElapsed: number, daysInMonth: number): PropertyKpiRow {
  const done = p.cleanings.filter((c) => c.done);
  return {
    id: p.id,
    name: p.name,
    occupancy: p.availableNights ? r1((p.soldNights / p.availableNights) * 100) : null,
    hkCostPct: p.revenue > 0 ? r1((p.hkCost / p.revenue) * 100) : null,
    cleanFive: p.reviews.filter((r) => r.cleanliness === 5).length,
    cleanFiveNeed: prorate(CLEAN_FIVE_PER_PROPERTY, daysElapsed, daysInMonth),
    lowReviews: p.reviews.filter((r) => r.overall !== null && r.overall > 0 && r.overall < LOW_SCORE).length,
    checklistPct: done.length ? r1((done.filter((c) => !c.missing).length / done.length) * 100) : null,
    late: p.cleanings.filter((c) => c.late).length,
    cleanMinutes: median(p.cleanings.map((c) => c.minutes).filter((m): m is number => m !== null)),
    openIssues: p.issues.filter((i) => !i.resolvedAt).length,
  };
}

export function buildKpiMatrix(opts: { props: PropertySnap[]; daysElapsed: number; daysInMonth: number; now?: Date }): MatrixKpi[] {
  const { props, daysElapsed, daysInMonth } = opts;
  const now = opts.now ?? new Date();
  const rows = props.map((p) => propertyRow(p, daysElapsed, daysInMonth));
  const cleanings = props.flatMap((p) => p.cleanings);
  const done = cleanings.filter((c) => c.done);
  const reviews = props.flatMap((p) => p.reviews);
  const issues = props.flatMap((p) => p.issues);
  const revenue = sum(props, (p) => p.revenue);
  const none = (detail: string): Pick<MatrixKpi, "status" | "value" | "detail"> => ({ status: "none", value: null, detail });
  const out: MatrixKpi[] = [];
  const add = (k: Omit<MatrixKpi, "no">) => out.push({ no: out.length + 1, ...k });

  // ---- Ban Giám đốc ----
  const avail = sum(props, (p) => p.availableNights), sold = sum(props, (p) => p.soldNights);
  const occ = avail ? (sold / avail) * 100 : null;
  add({
    dept: "bgd", tier: "KRI", name: "Tỷ lệ lấp đầy toàn hệ thống", target: `≥ ${OCCUPANCY_TARGET}% quỹ phòng`, frequency: "Tháng",
    source: "Đơn Dayladau, Airbnb trong app", action: "Điều chỉnh chiến lược giá, tung gói combo giờ/ngày.",
    ...(occ === null ? { status: "empty" as const, value: null, detail: "Chưa có đêm mở bán trong kỳ" }
      : { status: higher(occ, OCCUPANCY_TARGET, 80), value: pct(occ), detail: `${sold} đêm bán / ${avail} đêm mở bán`, bar: { fill: occ, mark: OCCUPANCY_TARGET } }),
  });
  const hk = sum(props, (p) => p.hkCost);
  const hkPct = revenue > 0 ? (hk / revenue) * 100 : null;
  add({
    dept: "bgd", tier: "KRI", name: "Chi phí buồng phòng / doanh thu", target: `8–${HK_COST_OK}%, tối đa ${HK_COST_MAX}%`, frequency: "Tháng",
    source: "Chi phí trực tiếp đã kê khai của cơ sở (trừ khoản bị từ chối)", action: "Rà soát định mức vật tư và nhân sự ở cơ sở vượt ngưỡng.",
    ...(hkPct === null ? { status: "empty" as const, value: null, detail: "Chưa có doanh thu trong kỳ" }
      : { status: lower(hkPct, HK_COST_OK, HK_COST_MAX), value: pct(hkPct), detail: `${short(hk)} chi phí / ${short(revenue)} doanh thu`, bar: { fill: Math.min(100, (hkPct / 20) * 100), mark: (HK_COST_MAX / 20) * 100 } }),
  });
  add({
    dept: "bgd", tier: "KRI", name: "Hài lòng và giữ chân chủ đầu tư", target: "100% duy trì hợp tác, 0 khiếu nại lớn", frequency: "Quý",
    source: "Đối soát trực tiếp với chủ đầu tư", action: "Họp đối soát, điều chỉnh cơ chế chia dòng tiền và vận hành.",
    ...none("Đánh giá bằng buổi đối soát, chưa ghi trong app"),
  });
  const ranked = props.reduce((n, p) => n + (p.listings?.checked ?? 0), 0);
  const top = props.reduce((n, p) => n + (p.listings?.top ?? 0), 0);
  add({
    dept: "bgd", tier: "PI", name: "Listing đạt top hiển thị", target: "≥ 80% listing ở trang 1", frequency: "Tuần",
    source: "Giám sát ghi mỗi tuần ở Chăm sóc listing", action: "Tối ưu ảnh, tiêu đề, giá giờ và điểm dịch vụ của listing.",
    ...(ranked ? { status: higher((top / ranked) * 100, 80, 60), value: pct((top / ranked) * 100), detail: `${top}/${ranked} listing đã kiểm nằm ở trang 1`, bar: { fill: (top / ranked) * 100, mark: 80 } }
      : none("Giám sát chưa ghi thứ hạng listing trong kỳ")),
  });
  add({
    dept: "bgd", tier: "WIN", name: "Listing bị phạt hoặc bị ẩn", target: "0 listing", frequency: "Hằng ngày",
    source: "Cảnh báo nền tảng, kiểm tra tay", action: "Khôi phục listing trong 2 giờ, xử lý dứt điểm khiếu nại.",
    ...none("Chưa có nguồn cảnh báo listing trong app"),
  });

  // ---- Giám sát buồng phòng ----
  const need = prorate(CLEAN_FIVE_PER_PROPERTY, daysElapsed, daysInMonth);
  const low = sum(rows, (r) => r.lowReviews);
  const pass = rows.filter((r) => r.cleanFive >= r.cleanFiveNeed && r.lowReviews === 0).length;
  add({
    dept: "gsbp", tier: "KRI", name: "Đánh giá vệ sinh 5 sao", target: `≥ ${CLEAN_FIVE_PER_PROPERTY} review sạch sẽ 5★/cơ sở, 0 review dưới ${LOW_SCORE}★`, frequency: "Tháng",
    source: "Đánh giá đồng bộ từ Dayladau", action: "Tái đào tạo buồng phòng tại cơ sở bị cảnh báo.",
    ...(!rows.length ? { status: "empty" as const, value: null, detail: "Chưa có cơ sở" }
      : {
        status: low > 0 ? "bad" as const : pass === rows.length ? "ok" as const : pass >= rows.length / 2 ? "warn" as const : "bad" as const,
        value: `${pass}/${rows.length} cơ sở`,
        detail: `Cần ${need} review 5★ đến hôm nay, ${low} review dưới ${LOW_SCORE}★`,
        bar: { fill: (pass / rows.length) * 100, mark: 100 },
      }),
  });
  const passed = done.filter((c) => !c.missing).length;
  const clPct = done.length ? (passed / done.length) * 100 : null;
  add({
    dept: "gsbp", tier: "PI", name: "Phòng đạt chuẩn checklist", target: "100% phòng đủ ảnh nghiệm thu", frequency: "Tuần",
    source: "Checklist dọn phòng có ảnh trong app", action: "Khen thưởng hoặc trừ thưởng buồng phòng theo ca.",
    ...(clPct === null ? { status: "empty" as const, value: null, detail: "Chưa có phòng dọn xong trong kỳ" }
      : { status: higher(clPct, 100, 90), value: pct(clPct), detail: `${passed}/${done.length} phòng đủ ảnh`, bar: { fill: clPct, mark: 100 } }),
  });
  add({
    dept: "gsbp", tier: "PI", name: "Đủ nhân sự dự phòng", target: "100% cơ sở có người backup", frequency: "Tuần",
    source: "Bảng nhân sự vận hành", action: "Tuyển cuốn chiếu và đào tạo thực địa ngay.",
    ...none("App chưa lưu danh sách người backup theo cơ sở"),
  });
  const late = cleanings.filter((c) => c.late).length;
  add({
    dept: "gsbp", tier: "WIN", name: "Phòng dọn trễ giờ khách vào", target: "0 phòng", frequency: "Hằng ngày, theo ca",
    source: "Giờ xong checklist so với giờ khách kế tiếp đến", action: "Giám sát hoặc backup vào dọn ứng cứu trong 15 phút.",
    ...(!cleanings.length ? { status: "empty" as const, value: null, detail: "Chưa có lượt dọn trong kỳ" }
      : { status: lower(late, 0, 2), value: `${late} phòng`, detail: `Trên ${cleanings.length} lượt dọn` }),
  });

  // ---- Nhân viên dọn dẹp ----
  const staff = new Map<string, { done: number; ok: number }>();
  for (const c of done) {
    if (!c.completedById) continue;
    const s = staff.get(c.completedById) ?? { done: 0, ok: 0 };
    s.done++;
    if (!c.missing) s.ok++;
    staff.set(c.completedById, s);
  }
  const staffOk = [...staff.values()].filter((s) => s.ok === s.done).length;
  add({
    dept: "nvdd", tier: "PI", name: "Phòng dọn đạt chuẩn của từng nhân viên", target: "100% phòng nghiệm thu đạt", frequency: "Hằng ngày, theo ca",
    source: "Checklist ảnh, người bấm hoàn thành", action: "Hướng dẫn sửa lại tại chỗ trước khi đón khách.",
    ...(!staff.size ? { status: "empty" as const, value: null, detail: "Chưa có nhân viên hoàn thành phòng trong kỳ" }
      : {
        status: staffOk === staff.size ? "ok" as const : (clPct ?? 0) >= 90 ? "warn" as const : "bad" as const,
        value: `${staffOk}/${staff.size} nhân viên`,
        detail: `Đạt 100%, trung bình ${num(passed / staff.size)} phòng đạt chuẩn/người`,
      }),
  });
  const mins = median(cleanings.map((c) => c.minutes).filter((m): m is number => m !== null));
  add({
    dept: "nvdd", tier: "WIN", name: "Thời gian dọn xong 1 phòng", target: `30–${CLEAN_MINUTES_OK} phút`, frequency: "Theo lượt khách",
    source: "Từ mục checklist đầu tiên đến lúc bấm xong", action: "Điều thêm người hỗ trợ khi phòng hư hại hoặc quá bẩn.",
    ...(mins === null ? { status: "empty" as const, value: null, detail: "Chưa có lượt dọn ghi giờ bắt đầu (app ghi từ bản này)" }
      : { status: lower(mins, CLEAN_MINUTES_OK, 60), value: minutesTxt(mins), detail: `Trung vị của ${cleanings.filter((c) => c.minutes !== null).length} lượt dọn` }),
  });

  // ---- CSKH ----
  const five = reviews.filter((r) => r.overall === 5).length;
  const fiveNeed = prorate(FIVE_STAR_SYSTEM, daysElapsed, daysInMonth);
  add({
    dept: "cskh", tier: "KRI", name: "Review 5 sao toàn hệ thống", target: `≥ ${FIVE_STAR_SYSTEM} review 5★/tháng`, frequency: "Tháng",
    source: "Đánh giá đồng bộ từ Dayladau", action: "Nhắn chăm sóc, tặng voucher cho khách sau lưu trú.",
    status: higher(five, fiveNeed, Math.ceil(fiveNeed * 0.8)), value: `${five} review`,
    detail: `Cần ${fiveNeed} đến hôm nay, trên ${reviews.length} đánh giá`,
    bar: { fill: Math.min(100, (five / FIVE_STAR_SYSTEM) * 100), mark: (fiveNeed / FIVE_STAR_SYSTEM) * 100 },
  });
  const orders = sum(props, (p) => p.orders), cancelled = sum(props, (p) => p.cancelledOrders);
  add({
    dept: "cskh", tier: "PI", name: "Giữ Đặt phòng ngay (không hủy từ chủ nhà)", target: "0 đơn chủ nhà hủy", frequency: "Tuần",
    source: "Trạng thái đơn trong app", action: "Cập nhật, khóa lịch phòng bảo trì kịp thời.",
    ...(!orders ? { status: "empty" as const, value: null, detail: "Chưa có đơn nhận phòng trong kỳ" }
      : { status: "info" as const, value: `${cancelled} đơn hủy`, detail: `Trên ${orders} đơn. App chưa tách khách hủy và chủ nhà hủy` }),
  });
  const hourly = sum(props, (p) => p.hourlyOrders), hourlyPrev = sum(props, (p) => p.hourlyOrdersPrev);
  const growth = hourlyPrev ? ((hourly - hourlyPrev) / hourlyPrev) * 100 : null;
  add({
    dept: "cskh", tier: "PI", name: "Tăng đặt phòng combo giờ", target: "+10% so với tháng trước", frequency: "Tuần",
    source: "Đơn thuê giờ, so cùng số ngày tháng trước", action: "Tối ưu khung giờ mở bán và giá khuyến mãi.",
    ...(growth === null
      ? hourly ? { status: "ok" as const, value: `${hourly} đơn`, detail: "Tháng trước cùng kỳ chưa có đơn thuê giờ" } : { status: "empty" as const, value: null, detail: "Chưa có đơn thuê giờ" }
      : { status: higher(growth, 10, 0), value: `${growth >= 0 ? "+" : "−"}${pct(Math.abs(growth))}`, detail: `${hourly} đơn, cùng kỳ tháng trước ${hourlyPrev}` }),
  });
  const keyMins = median(issues.filter((i) => i.category === "KEY").map(resolveMinutes).filter((m): m is number => m !== null));
  add({
    dept: "cskh", tier: "WIN", name: "Xử lý sự cố nhận phòng", target: `< ${KEY_MINUTES_OK} phút`, frequency: "Hằng ngày 24/7",
    source: "Sự cố \"Chìa khoá / thẻ từ\" báo trong app", action: "Hướng dẫn lại mã khoá hoặc điều người hỗ trợ tại chỗ.",
    ...(keyMins === null ? { status: "empty" as const, value: null, detail: "Chưa có sự cố chìa khoá đã xử lý trong kỳ. Cuộc gọi hotline chưa ghi vào app" }
      : { status: lower(keyMins, KEY_MINUTES_OK, 30), value: minutesTxt(keyMins), detail: "Trung vị từ lúc báo đến lúc đóng sự cố" }),
  });

  // ---- Kỹ thuật & bảo trì ----
  const resolved = issues.filter((i) => i.resolvedAt);
  const fixed = resolved.filter((i) => !i.recurred).length;
  const fixPct = resolved.length ? (fixed / resolved.length) * 100 : null;
  add({
    dept: "ktbt", tier: "KRI", name: "Sự cố khắc phục dứt điểm", target: "100% không tái phát trong 30 ngày", frequency: "Tháng",
    source: "Sự cố cơ sở vật chất trong app", action: "Thay đơn vị thợ nếu sửa không đạt.",
    ...(fixPct === null ? { status: "empty" as const, value: null, detail: "Chưa có sự cố đóng trong kỳ" }
      : { status: higher(fixPct, 100, 90), value: pct(fixPct), detail: `${fixed}/${resolved.length} sự cố không tái phát`, bar: { fill: fixPct, mark: 100 } }),
  });
  const repair = sum(props, (p) => p.repairCost);
  add({
    dept: "ktbt", tier: "PI", name: "Chi phí sửa chữa so với ngân sách", target: "Trong định mức bảo trì", frequency: "Tháng",
    source: "Chi phí loại sửa chữa, bảo trì", action: "Duyệt báo giá chi tiết trước khi sửa lớn.",
    status: "info", value: short(repair), detail: revenue > 0 ? `${pct((repair / revenue) * 100)} doanh thu. Chưa đặt định mức bảo trì` : "Chưa đặt định mức bảo trì",
  });
  const broken = issues.filter((i) => i.category === "BROKEN");
  const brokenMins = median(broken.map(resolveMinutes).filter((m): m is number => m !== null));
  const overdue = broken.filter((i) => !i.resolvedAt && now.getTime() - i.reportedAt.getTime() > URGENT_MINUTES_OK * 60_000).length;
  add({
    dept: "ktbt", tier: "WIN", name: "Xử lý sự cố khẩn cấp", target: `< 30–${URGENT_MINUTES_OK} phút (wifi, điều hoà, điện nước)`, frequency: "Theo vụ việc",
    source: "Sự cố \"Thiết bị hỏng\" báo trong app", action: "CSKH đổi phòng tương đương nếu quá 30 phút chưa xong.",
    ...(brokenMins === null && !overdue ? { status: "empty" as const, value: null, detail: "Chưa có sự cố thiết bị trong kỳ" }
      : {
        status: overdue ? "bad" as const : lower(brokenMins ?? 0, URGENT_MINUTES_OK, 90),
        value: brokenMins === null ? `${overdue} chưa xử lý` : minutesTxt(brokenMins),
        detail: `${brokenMins === null ? "" : "Trung vị thời gian xử lý, "}${overdue} sự cố mở quá ${URGENT_MINUTES_OK} phút`,
      }),
  });
  return out;
}

export function matrixSummary(kpis: MatrixKpi[]) {
  const c = (s: MatrixStatus) => kpis.filter((k) => k.status === s).length;
  return { ok: c("ok"), warn: c("warn"), bad: c("bad"), measured: c("info") + c("empty"), none: c("none"), total: kpis.length };
}

/** Bộ phận mỗi vai trò xem trên Bảng KPI: Admin xem đủ 5 bộ phận; quản lý cơ sở xem CSKH và giám sát buồng phòng; buồng phòng xem KPI của chính mình. */
export const DEPTS_BY_ROLE: Record<string, Dept[]> = {
  ADMIN: ["bgd", "gsbp", "nvdd", "cskh", "ktbt"],
  MANAGER: ["gsbp", "cskh"],
  HOUSEKEEPER: ["nvdd"],
};

/**
 * KPI cá nhân của một nhân viên buồng phòng: giữ số thứ tự của ma trận (6, 9, 10, 11) để khớp với bảng chung.
 * Chỉ dùng lượt dọn do người đó bấm xong (hoặc được giao mà chưa xong) và đánh giá của cơ sở được giao; không có số tiền.
 */
export function personalKpis(opts: { props: PropertySnap[]; userId: string; daysElapsed: number; daysInMonth: number }): MatrixKpi[] {
  const { props, userId, daysElapsed, daysInMonth } = opts;
  const all = buildKpiMatrix({ props, daysElapsed, daysInMonth });
  const mine = props.flatMap((p) => p.cleanings).filter((c) => c.completedById === userId || (!c.done && c.assigneeId === userId));
  const done = mine.filter((c) => c.done && c.completedById === userId);
  const passed = done.filter((c) => !c.missing).length;
  const pctDone = done.length ? (passed / done.length) * 100 : null;
  const late = mine.filter((c) => c.late).length;
  const mins = median(done.map((c) => c.minutes).filter((m): m is number => m !== null));
  const base = (no: number) => all.find((k) => k.no === no)!;
  const k6 = base(6);
  return [
    {
      ...base(10), dept: "nvdd", tier: "PI", name: "Phòng tôi dọn đạt chuẩn",
      ...(pctDone === null ? { status: "empty" as const, value: null, detail: "Bạn chưa hoàn thành phòng nào trong kỳ", bar: undefined }
        : { status: higher(pctDone, 100, 90), value: pct(pctDone), detail: `${passed}/${done.length} phòng đủ ảnh nghiệm thu`, bar: { fill: pctDone, mark: 100 } }),
    },
    {
      ...base(11), dept: "nvdd", tier: "WIN", name: "Thời gian dọn 1 phòng của tôi",
      ...(mins === null ? { status: "empty" as const, value: null, detail: "Chưa có lượt dọn ghi giờ bắt đầu" }
        : { status: lower(mins, CLEAN_MINUTES_OK, 60), value: minutesTxt(mins), detail: `Trung vị của ${done.filter((c) => c.minutes !== null).length} lượt dọn` }),
    },
    {
      ...base(9), dept: "nvdd", tier: "WIN", name: "Phòng tôi dọn trễ giờ khách vào",
      ...(!mine.length ? { status: "empty" as const, value: null, detail: "Bạn chưa có lượt dọn trong kỳ" }
        : { status: lower(late, 0, 2), value: `${late} phòng`, detail: `Trên ${mine.length} lượt dọn của bạn` }),
    },
    { ...k6, dept: "nvdd", tier: "KRI", name: "Đánh giá vệ sinh 5 sao của cơ sở" },
  ];
}
