# Web service (Owner Admin Panel + User Mini App + /api). Koyeb: builder = Dockerfile.
FROM node:22-slim AS build
WORKDIR /app
# Install with bun from the committed bun.lock (npm install crashes on this dependency tree).
RUN npm install -g bun@1.3.3 --no-audit --no-fund
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile
COPY . .
RUN npm run build:koyeb

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8000
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.output ./.output
COPY --from=build /app/server ./server
COPY --from=build /app/worker ./worker
EXPOSE 8000
# SERVICE_ROLE=worker runs the background worker from this same image.
CMD ["node", "server/start.mjs"]
