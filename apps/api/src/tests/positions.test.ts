import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildApp } from "../index.js";
import { resetDb } from "./helpers/db.js";

const VALID_USER = "GCRYCZKNP7LC6EXKGKMGBBS6VDGIU5SCMFNXTESOIQUSWYBG3NDXR5YA";

vi.mock("../stellar/reader.js", () => ({
  isValidStellarAddress: (v: string) => /^G[A-Z0-9]{55}$/.test(v),
  getOnchainPosition: vi.fn(async (user: string) => ({
    collateral: { XLM: "10000000" },
    debt: { USDC: "5000000" },
    user,
  })),
  getOnchainHealthFactor: vi.fn(async () => ({
    healthFactor: 1.7,
    status: "ok" as const,
    collateralValueUsd: 12.5,
    debtValueUsd: 5,
  })),
}));

describe("API /v1/positions/:user", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("returns the live on-chain position for a valid user", async () => {
    const { getOnchainPosition } = await import("../stellar/reader.js");
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: `/v1/positions/${VALID_USER}` });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body).toMatchObject({
        user: VALID_USER,
        collateral: { XLM: "10000000" },
        debt: { USDC: "5000000" },
        source: "onchain",
      });
      expect(getOnchainPosition).toHaveBeenCalledWith(VALID_USER);
    } finally {
      await app.close();
    }
  });

  it("rejects an invalid Stellar address with 400", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/positions/invalid-address" });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("returns 502 when the contract read fails instead of fabricated data", async () => {
    const { getOnchainPosition } = await import("../stellar/reader.js");
    vi.mocked(getOnchainPosition).mockRejectedValueOnce(new Error("rpc down"));
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: `/v1/positions/${VALID_USER}` });
      expect(res.statusCode).toBe(502);
      expect(res.json()).toEqual({ error: "on-chain position read failed" });
    } finally {
      await app.close();
    }
  });
});

describe("API /v1/health-factor/:user", () => {
  it("returns the on-chain health factor", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({
        method: "GET",
        url: `/v1/health-factor/${VALID_USER}`,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        user: VALID_USER,
        healthFactor: 1.7,
        status: "ok",
        source: "onchain",
      });
    } finally {
      await app.close();
    }
  });

  it("rejects an invalid address", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/health-factor/0x123" });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
