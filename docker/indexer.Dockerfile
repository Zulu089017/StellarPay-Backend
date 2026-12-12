# Build from the repository root:
#   docker build -f docker/indexer.Dockerfile -t stellarpay-indexer:0.1.0 .
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY services/payment/package.json services/payment/
COPY services/indexer/package.json services/indexer/
COPY services/cron/package.json services/cron/
COPY services/notification/package.json services/notification/
COPY services/analytics/package.json services/analytics/
RUN npm ci
COPY . .
RUN npm run prisma:generate -w @stellarpay/indexer && npm run build -w @stellarpay/indexer

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/services/indexer/package.json ./package.json
COPY --from=build /repo/services/indexer/dist ./dist
COPY --from=build /repo/services/indexer/prisma ./prisma
EXPOSE 4200
HEALTHCHECK --interval=30s --timeout=5s \
  CMD wget -qO- http://127.0.0.1:${PORT:-4200}/health || exit 1
CMD ["node", "dist/index.js"]
