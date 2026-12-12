# Build from the repository root:
#   docker build -f docker/bridge.Dockerfile -t stellarpay-bridge:0.1.0 .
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
RUN npm run prisma:generate -w @stellarpay/bridge && npm run build -w @stellarpay/bridge

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/services/payment/package.json ./package.json
COPY --from=build /repo/services/payment/dist ./dist
COPY --from=build /repo/services/payment/prisma ./prisma
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s \
  CMD wget -qO- http://127.0.0.1:${PORT:-4100}/health || exit 1
CMD ["node", "dist/index.js"]
