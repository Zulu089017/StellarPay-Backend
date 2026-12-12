import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildApp } from "../index.js";
import { resetDb } from "./helpers/db.js";
import { seedLendingEvent } from "./helpers/seed.js";

const USER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const USER_2 = "GCRYCZKNP7LC6EXKGKMGBBS6VDGIU5SCMFNXTESOIQUSWYBG3NDXR5YA";

vi.mock("../stellar/reader.js", () => ({
  isValidStellarAddress: (v: string) => /^G[A-Z0-9]{55}$/.test(v),
  getOnchainHealthFactor: vi.fn(async (user: string) =>
    user === USER
      ? {
          healthFactor: 0.9,
          status: "liquidatable" as const,
          collateralValueUsd: 100,
          debtValueUsd: 94.4,
        }
      : {
          healthFactor: 2.1,
          status: "ok" as const,
          collateralValueUsd: 100,
          debtValueUsd: 40,
        },
  ),
  getOnchainPosition: vi.fn(async () => ({
    collateral: { XLM: "10000000" },
    debt: { USDC: "5000000" },
  })),
}));

describe("GET /v1/liquidatable", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("returns only positions whose live health factor is below 1", async () => {
    await seedLendingEvent({ type: "supply", user: USER, asset: "XLM", amount: 1000n });
    await seedLendingEvent({ type: "supply", user: USER_2, asset: "XLM", amount: 1000n });

    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/liquidatable" });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        source: string;
        checked: number;
        positions: Array<Record<string, unknown>>;
      };
      expect(body.source).toBe("onchain");
      expect(body.checked).toBe(2);
      expect(body.positions).toHaveLength(1);
      expect(body.positions[0]).toMatchObject({
        user: USER,
        healthFactor: 0.9,
        maxRepay: { USDC: "2500000" },
      });
    } finally {
      await app.close();
    }
  });

  it("returns an empty scan when the indexer has no borrowers", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: "/v1/liquidatable" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ source: "onchain", positions: [], checked: 0, failed: 0 });
    } finally {
      await app.close();
    }
  });
});
