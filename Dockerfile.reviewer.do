# DigitalOcean Droplet — Reviewer dashboard (multi-stage)
# Stage 1: build the Vite SPA
FROM node:20-slim AS builder
WORKDIR /app
RUN npm install -g pnpm@10.27.0

# Install deps for reviewer-dashboard only
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY reviewer-dashboard/package.json ./reviewer-dashboard/

RUN pnpm install --frozen-lockfile --filter reviewer-dashboard --ignore-scripts

# Copy source files needed for the dashboard build
COPY docs/ ./docs/
COPY tools/security-results/ ./tools/security-results/
COPY reviewer-dashboard/ ./reviewer-dashboard/

RUN pnpm --filter reviewer-dashboard build

# Stage 2: nginx serves the built static assets
FROM nginx:alpine
COPY --from=builder /app/reviewer-dashboard/dist /usr/share/nginx/html
COPY nginx.reviewer.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
