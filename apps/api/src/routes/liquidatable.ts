import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import {
  getOnchainHealthFactor,
  getOnchainPosition,
  isValidStellarAddress,
} from "../stellar/reader.js";

const MAX_CANDIDATES = 25;
const CONCURRENCY = 5;

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

interface LiquidatableRow {
  user: string;
  healthFactor: number;
  collateral: Record<string, string>;
  debt: Record<string, string>;
  maxRepay: Record<string, string>;
  collateralValueUsd: number;
  debtValueUsd: number;
}

/**
 * Lists indexed borrowers whose on-chain health factor is below 1. Candidate
 * discovery uses the indexer's `LendingEvent` table (the contracts do not
 * expose borrower enumeration); every candidate is then re-checked against
 * the live contracts, so stale index rows cannot produce a false liquidation.
 */
export async function liquidatableRoutes(app: FastifyInstance) {
  app.get("/v1/liquidatable", async (req, reply) => {
    let users: string[];
    try {
      const rows = await prisma.lendingEvent.findMany({
        select: { user: true },
        distinct: ["user"],
        orderBy: { createdAt: "desc" },
        take: MAX_CANDIDATES * 4,
      });
      users = rows
        .map((r) => r.user)
        .filter(isValidStellarAddress)
        .slice(0, MAX_CANDIDATES);
    } catch (err) {
      req.log.error({ err }, "failed to load liquidation candidates");
      return reply.code(503).send({ error: "candidate index unavailable" });
    }

    if (users.length === 0) {
      return { source: "onchain", positions: [] as LiquidatableRow[], checked: 0, failed: 0 };
    }

    let failed = 0;
    const results = await mapLimit(users, CONCURRENCY, async (user) => {
      try {
        const [hf, position] = await Promise.all([
          getOnchainHealthFactor(user),
          getOnchainPosition(user),
        ]);
        if (hf.healthFactor === null || hf.healthFactor >= 1) return null;
        const maxRepay: Record<string, string> = {};
        for (const [asset, amount] of Object.entries(position.debt)) {
          const value = BigInt(amount);
          if (value > 0n) maxRepay[asset] = (value / 2n).toString();
        }
        return {
          user,
          healthFactor: hf.healthFactor,
          collateral: position.collateral,
          debt: position.debt,
          maxRepay,
          collateralValueUsd: hf.collateralValueUsd,
          debtValueUsd: hf.debtValueUsd,
        } satisfies LiquidatableRow;
      } catch (err) {
        failed += 1;
        req.log.warn({ err, user }, "liquidation candidate check failed");
        return null;
      }
    });

    if (failed === users.length) {
      return reply.code(502).send({ error: "on-chain liquidation scan failed" });
    }

    return {
      source: "onchain",
      positions: results.filter((r): r is LiquidatableRow => r !== null),
      checked: users.length,
      failed,
    };
  });
}
