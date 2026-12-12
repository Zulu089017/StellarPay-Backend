import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

interface HistoryItem {
  hash: string;
  type: "supply" | "withdraw" | "borrow" | "repay" | "liquidation" | "bridge";
  direction?: "wrap" | "unwrap";
  asset: string;
  amount: string;
  timestamp: string;
  status: string;
  chain: "stellar" | "evm";
  chainId?: number;
}

/**
 * Unified activity for a Stellar account. Lending rows and Stellar-side
 * wrap/unwrap rows are matched by the account itself; EVM bridge rows are
 * matched through their Stellar destination. Everything is indexer data —
 * the route never invents history for an account with no rows.
 */
export async function historyRoutes(app: FastifyInstance) {
  app.get<{ Params: { user: string }; Querystring: { limit?: string } }>(
    "/v1/history/:user",
    async (req) => {
      const user = req.params.user;
      const limit = Math.min(Math.max(parseInt(req.query.limit ?? "100", 10) || 100, 1), 200);

      const [lending, wraps, unwraps, bridge] = await Promise.all([
        prisma.lendingEvent.findMany({
          where: { user },
          orderBy: { createdAt: "desc" },
          take: limit,
        }),
        prisma.wrapEvent.findMany({
          where: { to: user },
          orderBy: { createdAt: "desc" },
          take: limit,
        }),
        prisma.unwrapEvent.findMany({
          where: { user },
          orderBy: { createdAt: "desc" },
          take: limit,
        }),
        prisma.bridgeEvent.findMany({
          where: { OR: [{ sender: user }, { stellarDest: user }] },
          orderBy: { createdAt: "desc" },
          take: limit,
        }),
      ]);

      const items: HistoryItem[] = [];

      for (const event of lending) {
        const type = event.type as HistoryItem["type"];
        items.push({
          hash: event.txHash,
          type,
          asset: event.asset,
          amount: event.amount.toString(),
          timestamp: event.createdAt.toISOString(),
          status: "confirmed",
          chain: "stellar",
        });
      }

      for (const event of wraps) {
        items.push({
          hash: event.txHash,
          type: "bridge",
          direction: "wrap",
          asset: "wrapped",
          amount: event.amount.toString(),
          timestamp: event.createdAt.toISOString(),
          status: "confirmed",
          chain: "evm",
          chainId: event.chainId,
        });
      }

      for (const event of unwraps) {
        items.push({
          hash: event.txHash,
          type: "bridge",
          direction: "unwrap",
          asset: "wrapped",
          amount: event.amount.toString(),
          timestamp: event.createdAt.toISOString(),
          status: event.status,
          chain: "stellar",
          chainId: event.chainId,
        });
      }

      for (const event of bridge) {
        items.push({
          hash: event.stellarTxHash ?? event.txHash,
          type: "bridge",
          direction: event.type === "released" ? "unwrap" : "wrap",
          asset: event.token,
          amount: event.amount.toString(),
          timestamp: event.createdAt.toISOString(),
          status: "confirmed",
          chain: "evm",
        });
      }

      items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      return { user, source: "indexer", items: items.slice(0, limit) };
    },
  );
}
