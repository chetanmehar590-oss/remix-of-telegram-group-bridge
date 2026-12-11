import { describe, expect, it } from "vitest";
import { forwardCreate } from "./backend/forwarding";
import { errorText } from "./api-client";

const oid = (n: number) => n.toString(16).padStart(24, "0");
const base = { name: "Hi", targetIds: [oid(1)], accountId: oid(9999), messageType: "Custom message", message: "Hi", idempotencyKey: "abcdefgh-1234" };

describe("forwarding group limit per task", () => {
  it("rejects more than 1,000 target groups in one task", () => {
    const r = forwardCreate.safeParse({ ...base, targetIds: Array.from({ length: 1001 }, (_, i) => oid(i + 1)) });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path[0]).toBe("targetIds");
  });
  it("accepts 1,000 target groups with no source group", () => {
    expect(forwardCreate.safeParse({ ...base, targetIds: Array.from({ length: 1000 }, (_, i) => oid(i + 1)) }).success).toBe(true);
  });
  it("shows the field problem instead of bare Invalid input", () => {
    expect(errorText("Invalid input", [{ path: "targetIds", message: "Too big" }])).toBe("Invalid input — Groups: Too big");
    expect(errorText("Delay too low", undefined)).toBe("Delay too low");
  });
});
