import { describe, expect, it, vi } from "vitest";
import { pingBackendHealth, resolveBackendHealthUrl } from "../lib/api";

describe("backend health ping (#749)", () => {
  it("treats a missing API URL as unconfigured", async () => {
    expect(resolveBackendHealthUrl("")).toBeNull();
    await expect(pingBackendHealth(vi.fn(), "")).resolves.toBe("unconfigured");
  });

  it("pings VITE_API_URL/api/health and reports online or offline", async () => {
    expect(resolveBackendHealthUrl("https://api.example")).toBe(
      "https://api.example/api/health",
    );
    expect(resolveBackendHealthUrl("http://localhost:3000/api")).toBe(
      "http://localhost:3000/api/health",
    );

    const online = vi.fn().mockResolvedValue({ ok: true });
    await expect(pingBackendHealth(online, "https://api.example")).resolves.toBe("online");
    expect(online).toHaveBeenCalledWith("https://api.example/api/health", { method: "GET" });

    const offline = vi.fn().mockRejectedValue(new Error("network"));
    await expect(pingBackendHealth(offline, "https://api.example")).resolves.toBe("offline");
  });
});
