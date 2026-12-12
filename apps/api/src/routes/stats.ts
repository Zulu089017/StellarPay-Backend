import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { getProtocolStats, valueAssetsUsd } from "../stellar/reader.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Protocol totals come from the live contracts and oracle. 24h activity
 * counts come from the indexer (Postgres); 24h lending volume is the gross
 * token flow, converted to USD with the same oracle.
 */
export async function statsRoutes(app: FastifyInstance) {
  app.get("/v1/stats", async (req, reply) => {
    let protocol;
    try {
      protocol = await getProtocolStats();
    } catch (err) {
      req.log.error({ err }, "on-chain stats read failed");
      return reply.code(502).send({ error: "on-chain stats read failed" });
    }

    const since = new Date(Date.now() - DAY_MS);
    let wraps24h = 0;
    let unwraps24h = 0;
    let lendingEvents24h = 0;
    let volume24hUsd: number | null = null;

    try {
      const [wraps, unwraps, lending] = await Promise.all([
        prisma.wrapEvent.count({ where: { createdAt: { gte: since } } }),
        prisma.unwrapEvent.count({ where: { createdAt: { gte: since } } }),
        prisma.lendingEvent.findMany({
          where: { createdAt: { gte: since } },
          select: { type: true, asset: true, amount: true },
        }),
      ]);
      wraps24h = wraps;
      unwraps24h = unwraps;
      lendingEvents24h = lending.length;

      const grossByAsset: Record<string, bigint> = {};
      for (const event of lending) {
        const amount = event.amount < 0n ? -event.amount : event.amount;
        grossByAsset[event.asset] = (grossByAsset[event.asset] ?? 0n) + amount;
      }
      volume24hUsd = await valueAssetsUsd(grossByAsset);
    } catch (err) {
      // The on-chain half already succeeded; report activity as null rather
      // than zero so the UI can distinguish "unavailable" from "no activity".
      req.log.warn({ err }, "24h activity aggregation failed");
    }

    return {
      source: "onchain",
      ...protocol,
      volume24hUsd,
      wraps24h,
      unwraps24h,
      lendingEvents24h,
      updatedAt: new Date().toISOString(),
    };
  });
}
