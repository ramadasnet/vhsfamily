VERSION:= $(shell date '+%y.%-V%u.1%H%M')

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

# Release to production: set the new version, commit, create a vX tag and push it to GitHub.
# The tag triggers the GitHub Actions workflow which builds and deploys to Cloudflare Workers.
deploy:
	@test "$$(git rev-parse --abbrev-ref HEAD)" = "master" || (echo "Releases must be created from the master branch." && exit 1)
	@git diff --quiet && git diff --cached --quiet || (echo "Commit or stash your changes before releasing." && exit 1)
	git pull --ff-only
	@test "$$(git rev-parse HEAD)" = "$$(git rev-parse '@{upstream}')" || (echo "Local master has unpushed commits, push or reset them before releasing." && exit 1)
	npm pkg set version=$(VERSION)
	git commit -m "Release v$(VERSION)" -- package.json
	git tag -a "v$(VERSION)" -m "Release v$(VERSION)"
	git push
	git push origin "v$(VERSION)"

# Deploy to Cloudflare Workers directly from this machine (build, remote D1 migrations, wrangler deploy)
deploy-local:
	bun run deploy

# Update dependencies (within their semver ranges) and set new version
update:
	bun update
	npm pkg set version=$(VERSION)
	$(MAKE) check

.PHONY: clean install build check typecheck test lint dev dev-local preview db-generate db-migrate db-migrate-remote deploy deploy-local update
