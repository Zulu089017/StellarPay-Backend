# Contributing to the StellarPay Backend

## Setup

```bash
git clone https://github.com/Zulu089017/StellarPay-Backend.git
cd StellarPay-Backend
npm ci
npm run prisma:generate
docker compose up -d
```

## Before you open a pull request

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

`npm test` for `@stellarpay/api` needs Docker (testcontainers). Do not disable
the container, skip a test or weaken an assertion to get a green run.

## Rules

- Do not import from another StellarPay repository. Cross-repo contracts are the
  REST/WS API, the database schema and the on-chain interfaces.
- Never commit a secret. Only `.env.example` files are tracked.
- Amounts are decimal strings, never floats.
- Every schema change needs the matching Prisma migration for all services that
  share the database (`apps/api`, `services/indexer`, `services/payment`,
  `services/cron` all carry a `prisma/schema.prisma` copy).

## Commit messages

Conventional Commits, for example `feat(api): expose /v1/liquidations`.
