FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
RUN bun run --bun build && bun build ./server/preload.ts --target bun --outfile .output/preload.mjs

FROM oven/bun:1.4.5-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=3003
COPY --from=build /app/.output/ ./
COPY --from=build /app/settings.json ./
USER bun
EXPOSE 3003
CMD ["bun", "--preload", "./preload.mjs", "./server/index.mjs"]
