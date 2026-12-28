# The API server. Built from the repository root (see compose.yaml). Password hashing needs Node 24.7 or newer.
FROM node:24.14.1-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --ignore-scripts -w @trailmate/api -w @trailmate/shared && npm cache clean --force
COPY packages/shared packages/shared
COPY apps/api apps/api
USER node
WORKDIR /app/apps/api
# --lan listens on every address inside the container; only the proxy can reach it, no port is published
CMD ["node", "--import", "tsx", "src/server.ts", "--lan"]
