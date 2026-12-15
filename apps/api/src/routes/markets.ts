import type { FastifyInstance } from "fastify";
import { getOnchainMarkets } from "../stellar/reader.js";

/**
 * Markets are read directly from the deployed Soroban lending pool and its
 * on-chain interest-rate model. Indexed database rows are never used to
 * derive totals or APYs, so the API cannot contradict chain state.
 */
export async function marketsRoutes(app: FastifyInstance) {
  app.get("/v1/markets", async (req, reply) => {
    try {
      return await getOnchainMarkets();
    } catch (err) {
      req.log.error({ err }, "on-chain markets read failed");
      return reply.code(502).send({ error: "on-chain markets read failed" });
    }
  });

  app.get<{ Params: { asset: string } }>("/v1/markets/:asset", async (req, reply) => {
    const asset = decodeURIComponent(req.params.asset);
    if (!/^[A-Za-z0-9_]{1,32}$/.test(asset)) {
      return reply.code(400).send({ error: "invalid asset symbol" });
    }
    try {
      const [market] = await getOnchainMarkets([asset]);
      if (!market) {
        return reply.code(404).send({ error: "market not found" });
      }
      return market;
    } catch (err) {
      req.log.error({ err, asset }, "on-chain market read failed");
      return reply.code(502).send({ error: "on-chain market read failed" });
    }
  });
}
