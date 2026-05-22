# DigitalOcean App Platform / Droplet Dockerfile.
# Kept separate from the AWS-targeted Dockerfile so the gov-VPN / ECR Public
# workarounds in the latter don't apply here. Source images come from Docker Hub
# (DO supports this directly).
FROM node:20-slim

WORKDIR /app

RUN npm install -g pnpm@9.15.4

# Copy package manifests for dependency install
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY api/package.json ./api/
COPY shared/package.json ./shared/
COPY web/package.json ./web/

# Install production dependencies only (skips test/build-only deps).
RUN pnpm install --frozen-lockfile --prod --ignore-scripts && pnpm store prune

# Copy pre-built dist artefacts (build locally with `pnpm -r build` before
# `docker build`, or replace this stage with a multi-stage build that compiles
# inside the image — keeping it simple here).
COPY shared/dist/ ./shared/dist/
COPY api/dist/ ./api/dist/
COPY web/dist/ ./web/dist/

# DO App Platform routes traffic to whichever port the container exposes via
# the HTTP_PORT env var (defaults to 8080). Honour both.
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

# Run migrations on boot, then start the API.
WORKDIR /app/api
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/index.js"]
