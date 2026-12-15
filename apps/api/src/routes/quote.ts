import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { routeRateLimiter } from "../middleware/rate-limiter.js";

/** Quote endpoints are cheap but callable in tight loops by clients, so
 *  they get a stricter per-IP limit than the global 300/min. */
const QUOTE_MAX_PER_MIN = 60;

const QuoteWrap = z.object({
  sourceChain: z.enum(["ethereum", "polygon"]),
  token: z.string(),
  amount: z.string(),
  stellarDest: z.string(),
});

const QuoteUnwrap = z.object({
  amount: z.string(),
  sourceChain: z.enum(["ethereum", "polygon"]),
  sourceAddr: z.string(),
});

/**
 * Cross-chain bridge quotes are unavailable until real bridge deployments and
 * fee/gas sources are configured and verified. Returning a fixed fee/rate
 * would fabricate financial information, so both endpoints validate input and
 * then respond 503 until a live quote source exists.
 */
export async function quoteRoutes(app: FastifyInstance) {
  app.addHook("preHandler", routeRateLimiter("quote", QUOTE_MAX_PER_MIN));

  app.post("/v1/quote/wrap", async (req, reply) => {
    const body = QuoteWrap.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() });
    return reply.code(503).send({
      error: "bridge quotes unavailable",
      detail: "cross-chain bridge is disabled until verified deployments are configured",
    });
  });

  app.post("/v1/quote/unwrap", async (req, reply) => {
    const body = QuoteUnwrap.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() });
    return reply.code(503).send({
      error: "bridge quotes unavailable",
      detail: "cross-chain bridge is disabled until verified deployments are configured",
    });
  });
}
