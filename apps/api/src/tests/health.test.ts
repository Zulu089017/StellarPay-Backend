import { describe, it, expect } from "vitest";
import { buildApp } from "../index.js";

describe("operational endpoints", () => {
  it("reports liveness and readiness with security headers", async () => {
    const app = await buildApp({ logger: false, rateLimit: false });
    try {
      const health = await app.inject({ method: "GET", url: "/health" });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ ok: true, service: "spg-api" });
      expect(health.headers["x-content-type-options"]).toBe("nosniff");
      expect(health.headers["x-frame-options"]).toBe("DENY");

      const ready = await app.inject({ method: "GET", url: "/ready" });
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({
        ok: true,
        service: "spg-api",
        checks: { database: "ok" },
      });
    } finally {
      await app.close();
    }
  });
});
