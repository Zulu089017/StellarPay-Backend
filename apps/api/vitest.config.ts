import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    // The `config.ts` Zod schema requires the Stellar / controller fields
    // at module load (`import { config } from "./config.js"` in `index.ts`).
    // These are set here (applied to each worker before the module graph is
    // evaluated) so `buildApp` / `PrismaClient` boot successfully even when
    // `global-setup.ts` (globalSetup) is what normally provides them.
    //
    // DATABASE_URL is deliberately NOT set here: `global-setup.ts` starts a
    // Postgres container and exports its random mapped port. A static
    // `localhost:5432` value here would override that URL in every worker and
    // the suite would silently test a developer's local database (or fail with
    // "Can't reach database server" when none is running).
    env: {
      STELLAR_RPC: "https://horizon-testnet.stellar.org",
      STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
      STELLAR_CONTROLLER: "CABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    },
    // testcontainers startup is 5-15s on first run; allow generous timeouts
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // `forks` avoids the Prisma WASM-loader issue with `threads`. Vitest 4+
    // removed `poolOptions.forks.singleFork`; `fileParallelism: false` is the
    // supported way to run test files serially so they can share the single
    // globalSetup container/database without racing on `resetDb()`.
    pool: "forks",
    fileParallelism: false,
    globalSetup: ["./src/tests/helpers/global-setup.ts"],
    setupFiles: ["./src/tests/helpers/setup-env.ts"],
    include: ["src/tests/**/*.test.ts"],
  },
});
