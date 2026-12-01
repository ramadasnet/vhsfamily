FROM oven/bun:1.4.0 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
RUN bun run build:admin

FROM oven/bun:1.4.0-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=3004 VHS_REQUIRE_INFISICAL=1
COPY --from=build /app/.output-admin/ ./server-build/
COPY --from=build /app/server/preload.ts ./server/preload.ts
COPY --from=build /app/server/utils/infisical.ts ./server/utils/infisical.ts
USER bun
EXPOSE 3004
CMD ["bun", "--preload", "./server/preload.ts", "./server-build/server/index.mjs"]
