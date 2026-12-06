# Production image for Cloud Run (infra/README.md).
# Build: docker build -t couples-budget .

FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY scripts ./scripts
RUN npm ci

FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The Prisma client is created at import time and needs a URL, but nothing connects during the
# build. The real DATABASE_URL comes from Secret Manager at runtime.
RUN npx prisma generate && \
    DATABASE_URL="postgresql://build:build@localhost:5432/build" npm run build

# Distroless runtime: only Node, glibc, CA certificates and tzdata; no shell, package manager,
# npm or npx. The runtime only runs the standalone server (migrations run on the deploy runner),
# so the rest of Debian would only add vulnerabilities. Its entrypoint is `node`, and the
# nonroot user is uid 65532.
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:205ca5a5517c7c6177471aa27774daa918e87e291796688877eded3b01e3f8b6 AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=nonroot:nonroot /app/.next/standalone ./
COPY --from=build --chown=nonroot:nonroot /app/.next/static ./.next/static
USER nonroot
EXPOSE 8080
CMD ["server.js"]
