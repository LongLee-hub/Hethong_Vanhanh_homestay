// Video nghiệm thu cho mục checklist (ví dụ "Wifi vào được, máy chiếu/TV mở Netflix"). Dùng được cả ở trình duyệt lẫn máy chủ.
// Video tải thẳng từ điện thoại lên Supabase Storage (link tải lên có chữ ký), không đi qua máy chủ app,
// vì Vercel chỉ nhận request tối đa 4.5MB trong khi video 10–15 giây thường 10–40MB.

/** Giới hạn mỗi video. Gói Supabase miễn phí chặn file trên 50MB. */
export const MAX_VIDEO_MB = 50;
export const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024;

/** Loại video nhận và đuôi file lưu tương ứng. iPhone quay ra video/quicktime (.mov), Android thường là video/mp4. */
export const VIDEO_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
  "video/3gpp": "3gp",
};

/** Thư mục chứa video checklist dọn phòng trong bucket. */
export const CLEANING_VIDEO_FOLDER = "cleaning-videos";

/** Đường dẫn đã lưu ("bucket/…/x.mp4") là video hay ảnh, xét theo đuôi file. */
export const isVideo = (stored: string | null | undefined) => !!stored && /\.(mp4|mov|webm|m4v|3gp)$/i.test(stored);
