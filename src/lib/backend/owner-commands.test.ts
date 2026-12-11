import { describe, expect, it } from "vitest";
import { parseOwnerCommand } from "./owner-commands";
describe("parseOwnerCommand", () => {
  it("parses /setplan", () => expect(parseOwnerCommand("/setplan 123456789 Pro 30")).toEqual({ kind: "setplan", telegramId: 123456789, plan: "pro", days: 30 }));
  it("rejects missing parts", () => expect(parseOwnerCommand("/setplan 123456789 pro")?.kind).toBe("error"));
  it("rejects bad days", () => { expect(parseOwnerCommand("/setplan 123456789 pro 0")?.kind).toBe("error"); expect(parseOwnerCommand("/setplan 123456789 pro 4000")?.kind).toBe("error"); });
  it("rejects non-numeric id", () => expect(parseOwnerCommand("/setplan abc pro 30")?.kind).toBe("error"));
  it("ignores other text", () => expect(parseOwnerCommand("/start")).toBeNull());
});
