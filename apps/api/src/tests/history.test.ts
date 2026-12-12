import { describe, it, expect, beforeEach } from "vitest";
import { buildApp } from "../index.js";
import { prisma } from "../db.js";
import { resetDb } from "./helpers/db.js";
import { seedLendingEvent } from "./helpers/seed.js";

const USER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

describe("GET /v1/history/:user", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("merges lending, wrap, and unwrap indexer rows newest-first", async () => {
    await seedLendingEvent({
      type: "supply",
      user: USER,
      asset: "XLM",
      amount: 1000n,
      createdAt: new Date("2026-08-01T10:00:00Z"),
    });
    await prisma.wrapEvent.create({
      data: {
        id: "wrap_hist",
        txHash: "0x" + "11".repeat(32),
        ledger: 1n,
        chainId: 1,
        sourceAddr: "0xabc",
        to: USER,
        amount: 500n,
        salt: "0x" + "22".repeat(32),
        createdAt: new Date("2026-08-02T10:00:00Z"),
      },
    });
    await prisma.unwrapEvent.create({
      data: {
        id: "unwrap_hist",
        txHash: "0x" + "33".repeat(32),
        ledger: 2n,
        user: USER,
        amount: 250n,
        chainId: 137,
        sourceAddr: "0xdef",
        nonce: "0x" + "44".repeat(32),
        released: true,
        status: "released",
        createdAt: new Date("2026-08-03T10:00:00Z"),
      },
    });

    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: `/v1/history/${USER}` });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        source: string;
        items: Array<Record<string, unknown>>;
      };
      expect(body.source).toBe("indexer");
      expect(body.items).toHaveLength(3);
      expect(body.items[0]).toMatchObject({
        type: "bridge",
        direction: "unwrap",
        status: "released",
      });
      expect(body.items[1]).toMatchObject({ type: "bridge", direction: "wrap" });
      expect(body.items[2]).toMatchObject({
        type: "supply",
        asset: "XLM",
        amount: "1000",
        chain: "stellar",
      });
    } finally {
      await app.close();
    }
  });

  it("returns an empty list for an account with no activity", async () => {
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: "GET", url: `/v1/history/${USER}` });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ user: USER, source: "indexer", items: [] });
    } finally {
      await app.close();
    }
  });
});
