# Stage 1: Builder
FROM node:26-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/platform/package.json ./packages/platform/
COPY packages/api/package.json ./packages/api/
COPY packages/collector/package.json ./packages/collector/
COPY packages/worker/package.json ./packages/worker/
COPY packages/notifier/package.json ./packages/notifier/
COPY packages/ai-worker/package.json ./packages/ai-worker/
COPY apps/dashboard/package.json ./apps/dashboard/

RUN npm ci

COPY packages/shared ./packages/shared
COPY packages/platform ./packages/platform
COPY packages/api ./packages/api

RUN npm run build:packages
RUN npm run build --workspace @sentinel/api

# Stage 2: Runner
FROM node:26-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/platform/package.json ./packages/platform/
COPY packages/api/package.json ./packages/api/
COPY packages/collector/package.json ./packages/collector/
COPY packages/worker/package.json ./packages/worker/
COPY packages/notifier/package.json ./packages/notifier/
COPY packages/ai-worker/package.json ./packages/ai-worker/
COPY apps/dashboard/package.json ./apps/dashboard/

RUN npm ci --omit=dev

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/platform/dist ./packages/platform/dist
COPY --from=builder /app/packages/api/dist ./packages/api/dist
COPY --from=builder /app/packages/api/src/db/migrations ./packages/api/dist/db/migrations
COPY --from=builder /app/packages/api/src/db/migrations ./packages/api/src/db/migrations

EXPOSE 3000

USER node

CMD ["node", "packages/api/dist/server.js"]
