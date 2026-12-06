FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
RUN bun run --bun build:admin && bun build ./server/preload.ts --target bun --outfile .output-admin/preload.mjs

FROM oven/bun:1.4.5-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=3004 VHS_service=admin VHS_infisical_required=true
COPY --from=build /app/.output-admin/ ./server-build/
COPY --from=build /app/settings.json ./
USER bun
EXPOSE 3004
CMD ["bun", "--preload", "./server-build/preload.mjs", "./server-build/server/index.mjs"]
