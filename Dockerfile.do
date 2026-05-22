# DigitalOcean Droplet — API (multi-stage)
# Stage 1: build shared + api TypeScript
FROM node:20-slim AS builder
WORKDIR /app
RUN npm install -g pnpm@9.15.4

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY api/package.json ./api/
COPY shared/package.json ./shared/
COPY web/package.json ./web/

RUN pnpm install --frozen-lockfile --ignore-scripts

COPY shared/ ./shared/
COPY api/ ./api/

RUN pnpm --filter @ship/shared build
RUN pnpm --filter @ship/api build

# Stage 2: production runtime — prod deps + compiled artifacts only
FROM node:20-slim AS runtime
WORKDIR /app
RUN npm install -g pnpm@9.15.4

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY api/package.json ./api/
COPY shared/package.json ./shared/
COPY web/package.json ./web/

RUN pnpm install --frozen-lockfile --prod --ignore-scripts && pnpm store prune

COPY --from=builder /app/shared/dist/ ./shared/dist/
COPY --from=builder /app/api/dist/ ./api/dist/

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

WORKDIR /app/api
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/index.js"]
