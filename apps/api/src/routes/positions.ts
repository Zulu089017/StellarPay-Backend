import type { FastifyInstance } from "fastify";
import {
  getOnchainHealthFactor,
  getOnchainPosition,
  isValidStellarAddress,
} from "../stellar/reader.js";

/**
 * Positions and health factor are read directly from the deployed Soroban
 * contracts. There is no database fallback: if the RPC/simulation fails the
 * client gets an error instead of a fabricated health factor.
 */
export async function positionsRoutes(app: FastifyInstance) {
  app.get<{ Params: { user: string } }>("/v1/positions/:user", async (req, reply) => {
    const user = req.params.user;
    if (!isValidStellarAddress(user)) {
      return reply.code(400).send({ error: "invalid Stellar address" });
    }
    try {
      const position = await getOnchainPosition(user);
      return { user, ...position, source: "onchain", updatedAt: new Date().toISOString() };
    } catch (err) {
      req.log.error({ err, user }, "on-chain position read failed");
      return reply.code(502).send({ error: "on-chain position read failed" });
    }
  });

  app.get<{ Params: { user: string } }>("/v1/health-factor/:user", async (req, reply) => {
    const user = req.params.user;
    if (!isValidStellarAddress(user)) {
      return reply.code(400).send({ error: "invalid Stellar address" });
    }
    try {
      const hf = await getOnchainHealthFactor(user);
      return { user, ...hf, source: "onchain", updatedAt: new Date().toISOString() };
    } catch (err) {
      req.log.error({ err, user }, "on-chain health factor read failed");
      return reply.code(502).send({ error: "on-chain health factor read failed" });
    }
  });
}
