// Ảnh checklist tải thẳng từ điện thoại: máy chủ chỉ nhận đường dẫn đúng dạng link mình đã cấp.
import { describe, expect, it } from "vitest";
import { BUCKET, isDirectPhotoPath } from "@/lib/storage";

const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("isDirectPhotoPath", () => {
  it("nhận đúng thư mục, ngày, uuid, .jpg", () => {
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}.jpg`, "cleaning")).toBe(true);
    expect(isDirectPhotoPath(`${BUCKET}/area-checks/2026-12-12/${uuid}.jpg`, "area-checks")).toBe(true);
  });
  it("từ chối thư mục khác, đường dẫn lạ, ảnh nhỏ, bucket khác", () => {
    expect(isDirectPhotoPath(`${BUCKET}/area-checks/2026-12-12/${uuid}.jpg`, "cleaning")).toBe(false);
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/../expenses/${uuid}.jpg`, "cleaning")).toBe(false);
    expect(isDirectPhotoPath(`${BUCKET}/thumbs/cleaning/2026-12-12/${uuid}.jpg`, "cleaning")).toBe(false);
    expect(isDirectPhotoPath(`other/cleaning/2026-12-12/${uuid}.jpg`, "cleaning")).toBe(false);
    expect(isDirectPhotoPath(`${BUCKET}/cleaning/2026-12-12/${uuid}.mp4`, "cleaning")).toBe(false);
  });
});
