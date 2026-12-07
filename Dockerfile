# Hearthmarch server image: one Node 22 process that serves the static client,
# the WebSocket endpoint (/ws) and GET /healthz on $PORT (default 8787).
#
#   docker build -t hearthmarch .
#   docker run --rm --init -p 8787:8787 hearthmarch
#
# The hosts described in docs/HOSTING.md build this file as it is.

# ---- Stage 1: install all dependencies and build ----------------------------
FROM node:22-slim AS build
WORKDIR /app

# Dependencies first, so this layer is reused until package*.json change.
# --include=dev: Vite, esbuild and TypeScript are devDependencies and are
# needed to build, whatever NODE_ENV happens to be.
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund

# Vite writes the client to dist/client; esbuild bundles the server (with
# `ws` inside) into dist/server/index.js.
COPY . .
RUN npm run build

# ---- Stage 2: runtime --------------------------------------------------------
FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

# The server bundle has no runtime npm dependencies, so there is no
# node_modules here. package.json is kept only for "type": "module", which
# tells Node that dist/server/index.js is an ES module.
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist

# Unprivileged user that ships with the official Node image.
USER node

EXPOSE 8787

# Uses Node's built-in fetch, so the image needs no curl or wget. Hosting
# platforms run their own check against /healthz and ignore this one; it is
# for plain `docker run` and Compose.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Node is process 1 in the container, where SIGTERM is ignored unless the
# program handles it. The server should handle SIGTERM (hosts send it before
# every restart); without a handler the container is killed after the grace
# period instead. `docker run --init` also works around it.
CMD ["node", "dist/server/index.js"]
