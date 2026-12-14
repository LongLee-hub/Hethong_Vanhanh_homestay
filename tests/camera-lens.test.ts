import { describe, expect, it } from "vitest";
import { buildLenses } from "@/lib/camera-lens";

const cam = (deviceId: string, label: string) => ({ deviceId, label, kind: "videoinput", groupId: "", toJSON: () => ({}) }) as MediaDeviceInfo;

describe("buildLenses", () => {
  it("dùng zoom khi camera cho zoom dưới 1", () => {
    const l = buildLenses({ min: 0.5, max: 10 }, [], "a");
    expect(l.map((x) => x.label)).toEqual(["0.5x", "1x", "2x"]);
    expect(l[0]).toMatchObject({ kind: "zoom", zoom: 0.5 });
  });
  it("đổi sang camera siêu rộng của iPhone", () => {
    const l = buildLenses(null, [cam("a", "Back Camera"), cam("u", "Back Ultra Wide Camera"), cam("d", "Back Dual Wide Camera")], "a");
    expect(l.map((x) => x.label)).toEqual(["0.5x", "1x"]);
    expect(l[0]).toMatchObject({ kind: "device", deviceId: "u" });
  });
  it("nhận tên tiếng Việt", () => {
    const l = buildLenses({ min: 1, max: 5 }, [cam("a", "Camera mặt sau"), cam("u", "Camera góc siêu rộng mặt sau")], "a");
    expect(l.map((x) => x.label)).toEqual(["0.5x", "1x", "2x"]);
  });
  it("không có ống rộng, không zoom: không hiện nút", () => {
    expect(buildLenses(null, [cam("a", "camera2 0, facing back")], "a")).toEqual([]);
  });
});
