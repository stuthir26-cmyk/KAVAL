# One small image for every Atlas service. Build from the repo root:
#   docker build -f deploy/atlas/Dockerfile -t atlas:v5 .
FROM node:22-alpine AS deps
WORKDIR /d
RUN npm install --no-audit --no-fund @fontsource-variable/geist@6.0.1 pg@8.23.1

FROM node:22-alpine
WORKDIR /app
COPY lab/site ./site
COPY --from=deps /d/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2 ./site/geist.woff2
COPY --from=deps /d/node_modules ./node_modules
COPY deploy/atlas/server.mjs deploy/atlas/pricing.mjs ./
USER 1000
EXPOSE 8080
CMD ["node", "server.mjs"]
