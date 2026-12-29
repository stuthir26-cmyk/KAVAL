# One small image for every Night Shift service. Build from the repo root:
#   docker build -f deploy/nightshift/Dockerfile -t nightshift:v1 .
FROM node:22-alpine AS deps
WORKDIR /d
RUN npm install --no-audit --no-fund @fontsource-variable/geist@6.0.1 pg@8.23.1

FROM node:22-alpine
WORKDIR /app
COPY lab/ticketing/site ./site
COPY --from=deps /d/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2 ./site/geist.woff2
COPY --from=deps /d/node_modules ./node_modules
COPY deploy/nightshift/server.mjs deploy/nightshift/service.mjs deploy/nightshift/store.mjs deploy/nightshift/holds.mjs ./
USER 1000
EXPOSE 8080
CMD ["node", "server.mjs"]
