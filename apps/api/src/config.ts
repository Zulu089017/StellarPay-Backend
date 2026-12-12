import "dotenv/config";
import { z } from "zod";

// Testnet contract IDs from StellarPay-Contracts/deployments/manifest.json
// (deployment v2, 2026-11-04). Override per environment; the API never
// fabricates an address when these are wrong — a bad ID surfaces as a
// failed Soroban simulation instead of silently returning zeroed data.
const DEFAULTS = {
  STELLAR_RPC: "https://soroban-testnet.stellar.org",
  STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  STELLAR_CONTROLLER: "CDEVH2BOD4SMPNEORPO33A47PWN6A2IBAUETSF6U4XJ6FZ7IMMVMYZUI",
  STELLAR_VAULT: "CC5Z2WNZD2VSAC6R2HGIHJIZY5LKSGT74SQ5SLBCHGPUS4N4G56USOXH",
  STELLAR_ORACLE: "CBXHLNCRHAO6JPKEBKKKRCQUN6FQ4PAYB7FJH7BEMGANELPVBEAN34WU",
  STELLAR_LENDING_POOL: "CCPTC2QKVXFA25CJRRQD7NZZ5WSA27EBWWJH4MFFKSM27SKNKB3H5JQL",
  STELLAR_LIQUIDATION: "CDG34DGA3GSYVGDIEAUJVLTX2XOD2UDAEPFBH2FGG3VUEFEQVFQR5RX7",
  // A funded testnet account used only as the simulation source. Read-only
  // simulations still need an existing account to build the envelope.
  STELLAR_SIM_SOURCE: "GC3IFSRJGLDW3LRFLTK7XA7QYZDSGTP35BD6J3PTSE3FU5BVKWA7OUPY",
};

const Env = z
  .object({
    DATABASE_URL: z.string().url(),
    STELLAR_RPC: z.string().url().default(DEFAULTS.STELLAR_RPC),
    STELLAR_NETWORK_PASSPHRASE: z.string().default(DEFAULTS.STELLAR_NETWORK_PASSPHRASE),
    STELLAR_CONTROLLER: z.string().default(DEFAULTS.STELLAR_CONTROLLER),
    STELLAR_VAULT: z.string().default(DEFAULTS.STELLAR_VAULT),
    STELLAR_ORACLE: z.string().default(DEFAULTS.STELLAR_ORACLE),
    STELLAR_LENDING_POOL: z.string().default(DEFAULTS.STELLAR_LENDING_POOL),
    STELLAR_LIQUIDATION: z.string().default(DEFAULTS.STELLAR_LIQUIDATION),
    STELLAR_SIM_SOURCE: z.string().default(DEFAULTS.STELLAR_SIM_SOURCE),
    // Comma-separated fallback when the deployed pool has no `assets()` view.
    STELLAR_MARKET_ASSETS: z.string().default("XLM,USDC"),
    PORT: z.coerce.number().int().positive().default(4000),
    HOST: z.string().default("0.0.0.0"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    CORS_ORIGINS: z.string().default("*"),
    // When set, the rate limiter uses a shared Redis counter (across pod
    // replicas) instead of the in-process fallback.
    REDIS_URL: z.string().url().optional(),
  })
  .superRefine((env, ctx) => {
    if (process.env.NODE_ENV === "production" && env.CORS_ORIGINS.trim() === "*") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["CORS_ORIGINS"],
        message: "CORS_ORIGINS must list explicit origins in production (wildcard is not allowed)",
      });
    }
  });

export const config = Env.parse(process.env);
