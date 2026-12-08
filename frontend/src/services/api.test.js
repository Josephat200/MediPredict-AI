import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

describe("api", () => {
  it("sends cookies and JSON, and returns the response body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({ status: "ok" }),
    }));
    await expect(api("/api/v1/health")).resolves.toEqual({ status: "ok" });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/health"),
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("surfaces API errors instead of returning success-shaped data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: { get: () => "application/json" },
      json: async () => ({ detail: "No trained model." }),
    }));
    await expect(api("/api/v1/predictions", { method: "POST" })).rejects.toThrow("No trained model.");
  });
});
