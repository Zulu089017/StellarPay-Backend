import { describe, it, expect, vi } from "vitest";
import { buildApp } from "../index.js";

const XLM_MARKET = {
  asset: "XLM",
  totalSupply: "10000000000",
  totalBorrow: "4000000000",
  borrowIndex: "1234567890123456789",
  utilization: 0.4,
  supplyApy: 0.0252,
  borrowApy: 0.07,
};

const USDC_MARKET = {
  asset: "USDC",
  totalSupply: "20000000",
  totalBorrow: "0",
  borrowIndex: "1000000000000000000",
  utilization: 0,
  supplyApy: 0,
  borrowApy: 0.02,
};

vi.mock("../stellar/reader.js", () => ({
  getOnchainMarkets: vi.fn(async (assets?: string[]) => {
    const all = [XLM_MARKET, USDC_MARKET];
    return assets ? all.filter((m) => assets.includes(m.asset)) : all;
  }),
}));

describe("GET /v1/markets", () => {
  it("returns on-chain market stats from the Soroban pool", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/markets" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([XLM_MARKET, USDC_MARKET]);
    } finally {
      await app.close();
    }
  });

  it("returns 502 when the on-chain read fails instead of DB-fabricated stats", async () => {
    const { getOnchainMarkets } = await import("../stellar/reader.js");
    vi.mocked(getOnchainMarkets).mockRejectedValueOnce(new Error("rpc down"));
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/markets" });
      expect(res.statusCode).toBe(502);
      expect(res.json()).toEqual({ error: "on-chain markets read failed" });
    } finally {
      await app.close();
    }
  });
});

describe("GET /v1/markets/:asset", () => {
  it("returns on-chain stats for a single asset", async () => {
    const { getOnchainMarkets } = await import("../stellar/reader.js");
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/markets/XLM" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(XLM_MARKET);
      expect(getOnchainMarkets).toHaveBeenCalledWith(["XLM"]);
    } finally {
      await app.close();
    }
  });

  it("rejects malformed asset symbols with 400", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/markets/XLM%20DROP" });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("returns 404 when the chain does not list the asset", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/markets/DOGE" });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("returns 502 when the chain read fails", async () => {
    const { getOnchainMarkets } = await import("../stellar/reader.js");
    vi.mocked(getOnchainMarkets).mockRejectedValueOnce(new Error("rpc down"));
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/markets/XLM" });
      expect(res.statusCode).toBe(502);
    } finally {
      await app.close();
    }
  });
});
