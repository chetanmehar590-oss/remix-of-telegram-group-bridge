import { describe, it, expect, vi, beforeEach } from "vitest";
const stub = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  db: vi.fn(),
  construct: vi.fn(),
}));
vi.mock("mongodb", () => ({
  MongoClient: class {
    options = { dbName: "yonic" };
    constructor(uri: unknown, options: unknown) {
      stub.construct(uri, options);
    }
    connect = stub.connect;
    close = stub.close;
    db = stub.db;
  },
}));
import { withDb } from "./mongo.server";
beforeEach(() => {
  vi.unstubAllEnvs();
  stub.connect.mockReset().mockResolvedValue(undefined);
  stub.close.mockReset().mockResolvedValue(undefined);
  stub.db.mockReset().mockReturnValue({ databaseName: "yonic" });
  stub.construct.mockClear();
});
describe("MongoDB connection handling", () => {
  it("rejects an unconfigured database without attempting a connection", async () => {
    vi.stubEnv("MONGO_URI", "");
    await expect(withDb(async () => null)).rejects.toMatchObject({ status: 503 });
    expect(stub.construct).not.toHaveBeenCalled();
  });
  it("closes connections and hides raw provider errors on failure", async () => {
    vi.stubEnv("MONGO_URI", "mongodb://test.invalid/yonic");
    stub.connect.mockRejectedValue(new Error("provider credential detail"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(withDb(async () => null)).rejects.toMatchObject({
      status: 503,
      message: "Database connection failed",
    });
    expect(stub.close).toHaveBeenCalledOnce();
    expect(consoleSpy).toHaveBeenCalledWith("MongoDB connection failed");
    consoleSpy.mockRestore();
  });
  it("closes the per-request connection after successful reads", async () => {
    vi.stubEnv("MONGO_URI", "mongodb://test.invalid/yonic");
    expect(await withDb(async () => 42)).toBe(42);
    expect(stub.construct).toHaveBeenCalledWith(
      "mongodb://test.invalid/yonic",
      expect.objectContaining({ maxPoolSize: 1 }),
    );
    expect(stub.close).toHaveBeenCalledOnce();
  });
  it("closes the connection when an operation fails", async () => {
    vi.stubEnv("MONGO_URI", "mongodb://test.invalid/yonic");
    await expect(
      withDb(async () => {
        throw new Error("operation failed");
      }),
    ).rejects.toThrow("operation failed");
    expect(stub.close).toHaveBeenCalledOnce();
  });
});
