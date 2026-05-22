# DigitalOcean Droplet — Web frontend (multi-stage)
# Stage 1: build the Vite SPA
FROM node:20-slim AS builder
WORKDIR /app
RUN npm install -g pnpm@9.15.4

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY api/package.json ./api/
COPY shared/package.json ./shared/
COPY web/package.json ./web/

RUN pnpm install --frozen-lockfile --ignore-scripts

COPY shared/ ./shared/
COPY web/ ./web/

RUN pnpm --filter @ship/shared build
RUN pnpm --filter @ship/web build

# Stage 2: nginx serves static assets and proxies API/WS calls
FROM nginx:alpine AS runtime
COPY --from=builder /app/web/dist/ /usr/share/nginx/html/
COPY nginx.do.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
