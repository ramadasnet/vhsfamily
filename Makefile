# Clean compiled resources and dependencies
clean:
	rm -rf ./.nuxt
	rm -rf ./.output
	rm -rf ./.wrangler
	rm -rf ./node_modules

# Install dependencies
install:
	bun install --frozen-lockfile

# Compile and build resources
build:
	bun run build

# Run type checking and linting
check:
	bun run typecheck
	bun run lint

# Run type checking only
typecheck:
	bun run typecheck

# Run the backend unit tests
test:
	bun run test

# Run ESLint only
lint:
	bun run lint

# Run the app locally (dev server with hot reload) and the Cloudflare Tunnel when configured
dev:
	bun run dev

# Run the dev server only, without the Cloudflare Tunnel
dev-local:
	bun run dev:local

# Run the production build locally
preview: build
	bun run preview

# Generate new database migrations from the Drizzle schema
db-generate:
	bun run db:generate

# Apply migrations to the local database
db-migrate:
	bun run db:migrate

# Apply migrations to the remote D1 database
db-migrate-remote:
	bun run db:migrate:remote

# Deploy to Cloudflare Workers (build, remote D1 migrations, wrangler deploy)
deploy:
	bun run deploy

# Update dependencies (within their semver ranges) and set new version
update:
	bun update
	npm pkg set version=$(shell date '+%y.%-V%u.1%H%M')
	$(MAKE) check

.PHONY: clean install build check typecheck test lint dev dev-local preview db-generate db-migrate db-migrate-remote deploy update
