import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildApp } from "../index.js";
import { prisma } from "../db.js";
import { resetDb } from "./helpers/db.js";
import { seedLendingEvent } from "./helpers/seed.js";

vi.mock("../stellar/reader.js", () => ({
  getProtocolStats: vi.fn(async () => ({
    tvlUsd: 1_250_000,
    totalBorrowUsd: 500_000,
    utilization: 0.4,
    markets: [
      {
        asset: "XLM",
        totalSupply: "10000000000",
        totalBorrow: "4000000000",
        borrowIndex: "1234567890123456789",
        utilization: 0.4,
        supplyApy: 0.0252,
        borrowApy: 0.07,
      },
    ],
  })),
  valueAssetsUsd: vi.fn(async (amounts: Record<string, bigint>) =>
    Object.values(amounts).reduce((sum, amount) => sum + Number(amount) / 10, 0),
  ),
}));

const USER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

describe("GET /v1/stats", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("returns live protocol totals plus indexed 24h activity", async () => {
    await seedLendingEvent({ type: "supply", user: USER, asset: "XLM", amount: 1000n });
    await seedLendingEvent({ type: "borrow", user: USER, asset: "XLM", amount: 400n });
    await seedLendingEvent({
      type: "supply",
      user: USER,
      asset: "XLM",
      amount: 9999n,
      createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
    });
    await prisma.wrapEvent.create({
      data: {
        id: "wrap_stats",
        txHash: "0x" + "11".repeat(32),
        ledger: 1n,
        chainId: 1,
        sourceAddr: "0xabc",
        to: USER,
        amount: 100n,
        salt: "0x" + "22".repeat(32),
        createdAt: new Date(),
      },
    });

    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/stats" });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body).toMatchObject({
        source: "onchain",
        tvlUsd: 1_250_000,
        totalBorrowUsd: 500_000,
        utilization: 0.4,
        lendingEvents24h: 2,
        wraps24h: 1,
        unwraps24h: 0,
      });
      // 1000 + 400 from the last 24h only.
      expect(body.volume24hUsd).toBeCloseTo(140);
    } finally {
      await app.close();
    }
  });

  it("returns 502 when the on-chain read fails", async () => {
    const { getProtocolStats } = await import("../stellar/reader.js");
    vi.mocked(getProtocolStats).mockRejectedValueOnce(new Error("rpc down"));
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/stats" });
      expect(res.statusCode).toBe(502);
      expect(res.json()).toEqual({ error: "on-chain stats read failed" });
    } finally {
      await app.close();
    }
  });
});
