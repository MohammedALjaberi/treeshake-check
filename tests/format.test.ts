import { describe, it, expect } from "vitest";
import { formatBytes } from "../src/utils/format";

describe("formatBytes", () => {
  it("formats zero", () => {
    expect(formatBytes(0)).toBe("0 B");
  });

  it("formats bytes, KB and MB", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5 MB");
  });

  it("caps at GB for very large values", () => {
    expect(formatBytes(3 * 1024 ** 4)).toBe("3072 GB");
  });
});
