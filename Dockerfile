# A wrapper around the same zero-dependency server as start.sh (ADR-0005). The data bundle is mounted, not baked in.
FROM node:22-alpine AS build
WORKDIR /src/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY app/ ./
RUN npm run build

FROM node:22-alpine
WORKDIR /twin
COPY --chown=node:node server/ server/
COPY --from=build --chown=node:node /src/dist/ dist/
ENV PORT=8080
# The server binds to localhost by default, which nothing outside a container can reach.
ENV HOST=0.0.0.0
EXPOSE 8080
USER node
CMD ["node", "server/index.mjs"]
