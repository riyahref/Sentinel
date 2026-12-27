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

# The API as seen from this container. Fixed at build time; see next.config.js.
ARG API_INTERNAL_URL=http://api:3000
ENV API_INTERNAL_URL=$API_INTERNAL_URL

COPY packages/shared ./packages/shared
COPY apps/dashboard ./apps/dashboard

RUN npm run build:shared
RUN npm run build --workspace @sentinel/dashboard

# Stage 2: Runner
FROM node:24-alpine AS runner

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
COPY --from=builder /app/apps/dashboard/.next ./apps/dashboard/.next
COPY --from=builder /app/apps/dashboard/next.config.js ./apps/dashboard/next.config.js

EXPOSE 3001

USER node

CMD ["npm", "run", "start", "--workspace", "@sentinel/dashboard"]
