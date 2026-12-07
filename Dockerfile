# Hearthmarch server image: one Node 22 process that serves the built client,
# the WebSocket endpoint (/ws), GET /healthz and GET /api/info on $PORT
# (default 8787).
#
#   docker build -t hearthmarch .
#   docker run --rm -p 8787:8787 hearthmarch      # then open http://localhost:8787
#
# The hosts described in docs/HOSTING.md build this file as it is. The client
# and the server come out of the same build on purpose: a page and a server
# from different commits refuse to play together.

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

# The server bundle has no runtime npm dependencies (`ws` is bundled in), so
# there is no node_modules here. package.json is kept for "type": "module",
# which tells Node that dist/server/index.js is an ES module, and for the
# version number that /api/info reports.
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist

# Unprivileged user that ships with the official Node image.
USER node

EXPOSE 8787

# For plain `docker run` and Compose. It uses Node's built-in fetch, so the
# image needs no curl or wget. The hosts in docs/HOSTING.md check /healthz
# themselves, as configured in render.yaml and fly.toml.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Node is process 1 in the container, where SIGTERM is ignored unless the
# program handles it. server/index.ts does: on SIGTERM (hosts send it before
# every restart) it closes the sockets and exits within a second, so no
# `--init` wrapper is needed.
CMD ["node", "dist/server/index.js"]
