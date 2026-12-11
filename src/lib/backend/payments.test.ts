import { describe, expect, it } from "vitest";
import { hmacHex, safeEqual } from "./payments.server";

describe("webhook signatures", () => {
  it("matches only the exact body and secret", async () => {
    const sig = await hmacHex("s3cret", '{"a":1}');
    expect(safeEqual(sig, await hmacHex("s3cret", '{"a":1}'))).toBe(true);
    expect(safeEqual(sig, await hmacHex("s3cret", '{"a":2}'))).toBe(false);
    expect(safeEqual(sig, await hmacHex("other", '{"a":1}'))).toBe(false);
  });
});
