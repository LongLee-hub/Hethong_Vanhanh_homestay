// Ba khu của công việc chung buồng phòng làm mỗi ngày ở mỗi cơ sở (ngoài dọn phòng):
// khu vực chung, khu giặt sấy, kho amenities. Checklist có sẵn dưới đây dùng khi Admin chưa lưu mẫu nào;
// Admin / Quản lý sửa được ở trang Checklist giống checklist dọn phòng.
import type { ChecklistItem } from "./tasks";

export const AREAS = ["COMMON", "LAUNDRY", "AMENITY"] as const;
export type Area = (typeof AREAS)[number];
export const isArea = (v: unknown): v is Area => typeof v === "string" && (AREAS as readonly string[]).includes(v);

/** Loại mẫu trong bảng checklist_templates của từng khu. */
export const areaTemplateType = (a: Area) => `AREA_${a}` as const;

export const AREA_INFO: Record<Area, { name: string; scope: string; slug: string }> = {
  COMMON: { name: "Khu vực chung", scope: "Sảnh, hành lang, cầu thang, bếp chung, rác", slug: "khu-vuc-chung" },
  LAUNDRY: { name: "Giặt sấy", scope: "Máy giặt, máy sấy, đồ vải sạch và bẩn", slug: "giat-say" },
  AMENITY: { name: "Kho amenities", scope: "Đồ dùng dự trữ: giấy, dầu gội, bàn chải, nước, đồ vải", slug: "kho-amenities" },
};
export const areaBySlug = (slug: string): Area | null => AREAS.find((a) => AREA_INFO[a].slug === slug) ?? null;

export const AREA_CHECKLIST: Record<Area, ChecklistItem[]> = {
  COMMON: [
    { item: "Sảnh, hành lang, cầu thang: quét và lau sàn, không rác, không tóc", done: false, needPhoto: true,
      hint: "Đứng đầu hành lang, chụp dọc theo sàn lấy được cả cầu thang hoặc cửa sảnh." },
    { item: "Cửa ra vào, tay nắm, kính: sạch, không dấu tay", done: false },
    { item: "Thùng rác chung: đổ rác, thay túi mới, nắp đậy kín", done: false, needPhoto: true,
      hint: "Mở nắp, chụp thấy túi mới bên trong." },
    { item: "Đèn sảnh, hành lang, cầu thang: bật thử, đủ sáng, không bóng hỏng", done: false },
    { item: "Bếp chung, bàn chung (nếu có): sạch, không còn đồ thừa, bồn rửa trống", done: false },
    { item: "Khu để giày, hộp khoá, biển chỉ dẫn: gọn, đúng chỗ", done: false, needPhoto: true,
      hint: "Ảnh toàn cảnh khu cửa vào, thấy rõ hộp khoá và kệ giày." },
  ],
  LAUNDRY: [
    { item: "Đồ bẩn từ các phòng đã cho vào máy giặt hoặc gửi giặt ngoài", done: false },
    { item: "Đồ đã giặt: sấy khô hẳn, không ẩm, không mùi", done: false },
    { item: "Ga, vỏ gối, khăn sạch: gấp theo bộ, xếp lên kệ đúng chỗ", done: false, needPhoto: true,
      hint: "Chụp thẳng kệ đồ sạch, đếm được số bộ." },
    { item: "Lưới lọc xơ vải máy sấy, lồng giặt: vệ sinh sạch", done: false, needPhoto: true,
      hint: "Rút lưới lọc ra, chụp cận mặt lưới đã sạch." },
    { item: "Bột giặt, nước xả: còn đủ dùng (sắp hết thì báo sự cố Thiếu đồ dùng)", done: false },
    { item: "Sàn khu giặt: khô, không đọng nước, không để đồ bẩn dưới sàn", done: false },
  ],
  AMENITY: [
    { item: "Kho sắp xếp gọn, đúng khu: giấy, dầu gội, sữa tắm, bàn chải, nước, cà phê và trà", done: false, needPhoto: true,
      hint: "Đứng ở cửa kho, chụp toàn cảnh các kệ." },
    { item: "Giấy vệ sinh, bàn chải, kem đánh răng dự trữ: đủ cho ít nhất 2 ngày", done: false },
    { item: "Can dầu gội, sữa tắm dự trữ: còn đủ châm cho các phòng", done: false },
    { item: "Nước uống, cà phê, trà: đủ cho các phòng có khách đến hôm nay", done: false },
    { item: "Ga, gối, khăn dự trữ: đủ ít nhất 1 bộ cho mỗi phòng", done: false, needPhoto: true,
      hint: "Chụp kệ đồ vải dự trữ, đếm được số bộ." },
    { item: "Món nào dưới mức tối thiểu: đã báo sự cố Thiếu đồ dùng", done: false },
    { item: "Khoá kho, cất chìa đúng chỗ", done: false },
  ],
};
