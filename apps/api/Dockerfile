# API image (ADR-0046). Nx builds; Docker only packages.
#
# The build context is the `api:prune` output, never the repository root:
#   npx nx run api:docker-build
# which runs, after `api:prune`:
#   docker build -f apps/api/Dockerfile apps/api/dist
#
# Runs the server by default, with the OpenTelemetry SDK preloaded (ADR-0049).
# The release step runs `node migrate.js` instead, untraced.
FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app

# Dependencies first: a code-only change reuses this layer.
COPY package.json package-lock.json ./
COPY workspace_modules ./workspace_modules
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .

# The image's own sha-<short> tag, passed by image.yml. Telemetry reports it
# as service.version (ADR-0049); set last so it never busts the npm ci layer.
ARG VERSION=unknown
ENV SERVICE_VERSION=$VERSION

USER node
EXPOSE 3000
CMD ["node", "--require", "./instrumentation.js", "main.js"]
