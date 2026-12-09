VERSION:= $(shell date '+%g %V %u %H %M' | awk '{print $$1"."($$2+0)$$3"."($$4*100+$$5)}')

# The Nuxt app (web frontend + API used by every client) lives in ./web
WEB:= web

# Clean compiled resources and dependencies
clean:
	rm -rf ./$(WEB)/.nuxt
	rm -rf ./$(WEB)/.nuxt-admin
	rm -rf ./$(WEB)/.output
	rm -rf ./$(WEB)/.output-admin
	rm -rf ./$(WEB)/node_modules

# Install dependencies
install:
	cd $(WEB) && bun install --frozen-lockfile

# Compile and build resources
build:
	cd $(WEB) && bun run build

# Run type checking and the backend unit tests (ESLint is not installed, see the lint target)
check:
	cd $(WEB) && bun run typecheck
	cd $(WEB) && bun run test

# Run type checking only
typecheck:
	cd $(WEB) && bun run typecheck

# Run the backend unit tests
test:
	cd $(WEB) && bun run test

# Run ESLint only
lint:
	cd $(WEB) && bun run lint

# Run the app locally (dev server with hot reload) and the Cloudflare Tunnel when configured
dev:
	cd $(WEB) && bun run dev

# Run the dev server only, without the Cloudflare Tunnel
dev-local:
	cd $(WEB) && bun run dev:local

# Run the production build locally
preview: build
	cd $(WEB) && bun run start

# Generate new database migrations from the Drizzle schema
db-generate:
	cd $(WEB) && bun run db:generate

# Apply migrations to the local database
db-migrate:
	cd $(WEB) && bun run db:migrate

# Apply migrations to the remote D1 database
db-migrate-remote:
	cd $(WEB) && bun run db:migrate:remote

# Push committed changes on master to trigger the production workflow.
deploy:
	@test "$$(git rev-parse --abbrev-ref HEAD)" = "master" || (echo "Deployments must be pushed from the master branch." && exit 1)
	@test -z "$$(git status --porcelain)" || (echo "Commit or stash your changes before deploying." && exit 1)
	git fetch origin master
	@git merge-base --is-ancestor FETCH_HEAD HEAD || (echo "Fast-forward or rebase local master before deploying." && exit 1)
	git push origin HEAD:master

# Update dependencies (within their semver ranges) and set new version
update:
	cd $(WEB) && bun update
	cd $(WEB) && npm pkg set version=$(VERSION)
	$(MAKE) check

.PHONY: clean install build check typecheck test lint dev dev-local preview db-generate db-migrate db-migrate-remote deploy update
