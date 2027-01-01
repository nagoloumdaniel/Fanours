# Trois images d'un même build : --target web | api | worker.
# Aucun secret à la construction ; la configuration arrive à l'exécution.
# Sans --target (Railway), la variable de service SERVICE choisit l'image : api ou worker.
ARG SERVICE=worker
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
ENV NODE_ENV=production
WORKDIR /app

FROM base AS build
ENV NODE_ENV=development CI=true HUSKY=0 NEXT_TELEMETRY_DISABLED=1
# Lue au build par les réécritures de Next.
ARG API_URL=http://api:4000
ENV API_URL=$API_URL
RUN npm install --global pnpm@11.13.1
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build \
  && pnpm --filter @fanours/web deploy --legacy --prod /out/web \
  && pnpm --filter @fanours/api deploy --legacy --prod /out/api \
  && pnpm --filter @fanours/worker deploy --legacy --prod /out/worker

FROM base AS web
COPY --from=build --chown=node:node /out/web ./
USER node
EXPOSE 3000
HEALTHCHECK CMD wget -qO /dev/null http://127.0.0.1:3000/robots.txt || exit 1
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000"]

FROM base AS api
COPY --from=build /out/api ./
USER node
EXPOSE 4000
HEALTHCHECK CMD wget -qO /dev/null http://127.0.0.1:4000/healthz || exit 1
CMD ["node", "dist/main.js"]

FROM base AS worker
COPY --from=build /out/worker ./
USER node
HEALTHCHECK CMD ["node", "dist/health.js"]
CMD ["node", "dist/main.js"]

FROM ${SERVICE} AS final
