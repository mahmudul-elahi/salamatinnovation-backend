# syntax=docker/dockerfile:1
#
# Salamat POS & ERP API. One image runs the API and the worker; a second
# target applies migrations.
#
#   docker build -t salamat-api .                        # API and worker
#   docker build --target migrate -t salamat-migrate .   # migrations (+ seed)
#
#   docker run --env-file .env -e APP_ROLE=api -p 3000:3000 salamat-api
#   docker run --env-file .env salamat-api node dist/worker.js
#   docker run --env-file .env salamat-migrate
#
# Release order: run `migrate` once, then start API and worker containers.

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
# No database is needed to generate the client or compile.
RUN npx prisma generate && npm run build

# Keeps the dev tools (Prisma CLI, tsx) that migrations and the seed need.
FROM build AS migrate
ENV NODE_ENV=production
CMD ["sh", "-c", "npx prisma migrate deploy && npm run db:seed"]

FROM deps AS prod-deps
RUN npm prune --omit=dev

FROM node:24-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
# The generated Prisma client lives outside any package, so it is copied apart.
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/dist ./dist
# Fonts for PDFs (Noto, SIL Open Font License); dist/ reads them from here.
COPY --from=build /app/assets ./assets
COPY package.json ./
USER node
EXPOSE 3000
# For the API; a worker container (`node dist/worker.js`) serves no HTTP, so
# turn this off for it (`--no-healthcheck`, or `healthcheck: disable: true`).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "dist/main.js"]
