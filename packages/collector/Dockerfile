# Stage 1: Builder
FROM node:24-alpine AS builder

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
COPY packages/collector ./packages/collector

RUN npm run build:packages
RUN npm run build --workspace @sentinel/collector

# Stage 2: Runner
FROM node:24-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
# DNS lookups use these threads (4 by default). Names whose DNS server hangs would otherwise delay every other check.
ENV UV_THREADPOOL_SIZE=64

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
COPY --from=builder /app/packages/collector/dist ./packages/collector/dist

USER node

CMD ["node", "packages/collector/dist/server.js"]
