# StellarPay Backend

The off-chain half of StellarPay: the public API, the cross-chain bridge
middleware, the relayer, the event indexer and two support packages. Everything
here talks to the deployed Soroban contracts on Stellar Testnet and to the EVM
`Bridge` on the source chains.

- Repository: `StellarPay-Backend`
- License: Apache-2.0
- Runtime: Node.js >= 22.5 (the API tests use `testcontainers`, which needs it)
- Package manager: **npm workspaces** (no pnpm, no Turborepo)
- Status: **testnet, pre-audit**, no hosted API, EVM bridge not deployed

## Services

| Path                    | Package                    | Purpose                                                                 | Port |
| ----------------------- | -------------------------- | ----------------------------------------------------------------------- | ---- |
| `apps/api`              | `@stellarpay/api`          | REST + WebSocket API: markets, positions, events, quotes, health factor | 4000 |
| `services/payment`      | `@stellarpay/bridge`       | Wrap (EVM → Stellar) and unwrap → `Bridge.release` (Stellar → EVM)      | 4100 |
| `services/indexer`      | `@stellarpay/indexer`      | Soroban + EVM event indexer, `X-1…X-4` reconciler                       | 4200 |
| `services/cron`         | `@stellarpay/relayer`      | Transaction submission / retry loop                                     | 4300 |
| `services/notification` | `@stellarpay/notification` | WebSocket fan-out helper                                                | —    |
| `services/analytics`    | `@stellarpay/analytics`    | TVL / protocol analytics helpers                                        | —    |

API reference: [`docs/api.md`](docs/api.md).

## What the backend reads from the chain

The backend never imports another StellarPay repository. It is configured with
contract IDs and RPC endpoints through environment variables:

| Value                               | Where it comes from                                     |
| ----------------------------------- | ------------------------------------------------------- |
| `lending_controller` contract ID    | `STELLAR_CONTROLLER`                                    |
| wrapped asset / pool / oracle IDs   | `STELLAR_EVENT_CONTRACTS`, `STELLAR_POOL` (indexer)     |
| EVM `Bridge` addresses              | `ETHEREUM_BRIDGE`, `POLYGON_BRIDGE` (bridge middleware) |
| REST/WS endpoint the frontend calls | `PORT` + `CORS_ORIGINS` on the API                      |

Current testnet IDs (deployment 2026-11-04):

```
lending_controller  CDEVH2BOD4SMPNEORPO33A47PWN6A2IBAUETSF6U4XJ6FZ7IMMVMYZUI
lending_pool        CCPTC2QKVXFA25CJRRQD7NZZ5WSA27EBWWJH4MFFKSM27SKNKB3H5JQL
oracle              CBXHLNCRHAO6JPKEBKKKRCQUN6FQ4PAYB7FJH7BEMGANELPVBEAN34WU
collateral_vault    CC5Z2WNZD2VSAC6R2HGIHJIZY5LKSGT74SQ5SLBCHGPUS4N4G56USOXH
liquidation         CDG34DGA3GSYVGDIEAUJVLTX2XOD2UDAEPFBH2FGG3VUEFEQVFQR5RX7
```

No EVM `Bridge` is deployed: those addresses are placeholders and the release
path stays disabled until a deployment exists. `GET /v1/markets` reads live
Soroban state through `apps/api/src/stellar/reader.ts` (not the indexer tables)
and returns 502 rather than fabricated numbers when the chain cannot be read.

## Install

```bash
git clone https://github.com/Zulu089017/StellarPay-Backend.git
cd StellarPay-Backend
npm ci
npm run prisma:generate
```

## Local development

```bash
docker compose up -d          # Postgres 16 (:5432) + Redis 7 (:6379)

# each service reads its own .env
cp apps/api/.env.example          apps/api/.env
cp services/payment/.env.example  services/payment/.env
cp services/indexer/.env.example  services/indexer/.env
cp services/cron/.env.example     services/cron/.env

npm run prisma:db:push -w @stellarpay/api     # create tables
npm run dev:api                               # http://localhost:4000/health
npm run dev:bridge                            # http://localhost:4100/health
npm run dev:indexer                           # http://localhost:4200/health
npm run dev:relayer
```

## Build, type-check, lint, test

```bash
npm run build       # prisma generate + tsc for every workspace
npm run typecheck   # prisma generate + tsc --noEmit for every workspace
npm run lint        # eslint for every workspace
npm test            # vitest for every workspace
```

The suite totals **167 tests**: API 41, indexer 57, bridge 56, notification 6,
analytics 6, relayer 1.

Single workspace:

```bash
npm run typecheck -w @stellarpay/api
npm test -w @stellarpay/bridge
```

`apps/api` integration tests start a real Postgres container with
`testcontainers`, so **Docker must be running**. The suite fails fast with a
clear message when `docker info` does not succeed.

## Configuration

Every service has its own `.env.example`. Only templates are committed; `.env`
is gitignored.

| File                            | Key variables                                                                                                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/.env.example`         | `DATABASE_URL`, `STELLAR_RPC`, `STELLAR_NETWORK_PASSPHRASE`, `STELLAR_CONTROLLER`, `PORT`, `CORS_ORIGINS`, `REDIS_URL`                                                                        |
| `services/payment/.env.example` | `ETHEREUM_RPC`, `POLYGON_RPC`, `SOLANA_RPC`, `ETHEREUM_BRIDGE`, `POLYGON_BRIDGE`, `STELLAR_RPC`, `STELLAR_CONTROLLER`, `RELAYER_SECRET`, `ATTESTER_KEYS`/`_FILE`, `EVM_ATTESTER_KEYS`/`_FILE` |
| `services/indexer/.env.example` | `DATABASE_URL`, `SOROBAN_RPC`, `STELLAR_EVENT_CONTRACTS`, `STELLAR_POOL`, `RECONCILE_SOURCE_ACCOUNT`, `RECONCILE_WRAPPED_ASSETS`                                                              |
| `services/cron/.env.example`    | `DATABASE_URL`, source-chain RPCs, `RELAYER_SECRET`                                                                                                                                           |

`RELAYER_SECRET` and `ATTESTER_KEYS` are the high-value secrets. Prefer the
mounted-file variables (`ATTESTER_KEYS_FILE`, `EVM_ATTESTER_KEYS_FILE`) so keys
never sit in plaintext environment variables.

CORS: set `CORS_ORIGINS` to the frontend origin in production (comma-separated).
`*` is the local default only.

## Deployment

Each service is a Docker image built from the repository root:

```bash
docker build -f docker/api.Dockerfile     -t stellarpay-api:0.1.0     .
docker build -f docker/bridge.Dockerfile  -t stellarpay-bridge:0.1.0  .
docker build -f docker/indexer.Dockerfile -t stellarpay-indexer:0.1.0 .
docker build -f docker/relayer.Dockerfile -t stellarpay-relayer:0.1.0 .
```

Run the API with
`docker run -p 4000:4000 --env-file apps/api/.env stellarpay-api:0.1.0`. Any
container host (Render, Fly.io, ECS, Kubernetes) works; only `PORT` and the
environment variables differ. Postgres and Redis are managed services in
production — do not run them inside the API container.

The API exposes `/health` for liveness, `/ready` for database readiness (503
when Postgres is unreachable) and `/metrics` for Prometheus. All three are
excluded from rate limiting so probes cannot trip it.

## CI and security

- CI runs typecheck, lint, format check, tests and build for every workspace on
  Node 22 on every push and pull request.
- `npm audit --audit-level=high` is **blocking**; CodeQL analyzes the TypeScript
  source and Dependabot tracks npm, Docker and GitHub Actions.
- `npm audit` reports **0 high/critical** and 4 moderate advisories as of
  2026-12-31. Root `overrides` pin `axios` to `^1.23.0` and `ws` to `^8.23.4`
  (transitive dependencies of `@stellar/stellar-sdk` and `ethers`). The
  remaining moderates are in dev tooling (`minimatch`, `stream-json`, `uuid`)
  and are documented rather than force-upgraded.
- API auth tokens must use `HS256`, carry a valid `exp` claim and a role from
  `{user, admin, service}`; regression tests cover these rules.
- Branch protection (`main`), secret scanning, push protection, Dependabot
  alerts and read-only default workflow permissions are enabled and verified.
  `CODEOWNERS` assigns review to `@ZuLu0890`; actions are pinned to commit SHAs.
  See the
  [2026-12-31 remediation record](https://github.com/Zulu089017/StellarPay-Documentation/blob/main/security-remediation-2026-12-31.md).
- Report vulnerabilities through [`SECURITY.md`](SECURITY.md), not public
  issues. Community participation follows
  [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

## Known limitations

- No hosted API or dashboard. Everything here is intended to run locally or on
  infrastructure you control.
- The unwrap → `Bridge.release` path is implemented and unit-tested but has
  never run against a deployed EVM `Bridge` (none exists). Chains configured
  with the zero placeholder bridge/token address stay disabled.
- Solana is a watcher scaffold, not a working bridge.
- The reconciler has not run against a deployment with real activity.
- The deployed Testnet WASM predates the current contract source; see the
  [verification status](https://github.com/Zulu089017/StellarPay-Documentation/blob/main/verification-status.md)
  and
  [`release-checklist.md`](https://github.com/Zulu089017/StellarPay-Documentation/blob/main/release-checklist.md).

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

Apache-2.0 — see [`LICENSE`](LICENSE).
