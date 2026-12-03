COMPOSE := docker compose
API     := $(COMPOSE) exec -T api
# For tasks that need neither the database nor a running server, so they work from a cold start (CI).
API_RUN := $(COMPOSE) run --rm --no-deps -T api
WEB     := $(COMPOSE) run --rm --no-deps -T web

# Placeholder origins for builds that never leave the machine; tests mock or replace the API.
# CI is forwarded (only when set) so Playwright enables forbidOnly and GitHub annotations in Actions.
WEB_TEST := $(COMPOSE) run --rm --no-deps -T -e CI -e SITE_URL=https://versalo.example -e PUBLIC_API_URL=https://api.versalo.example web
WEB_E2E  := $(COMPOSE) --profile e2e run --rm --no-deps -T -e CI web-e2e

# Deployment. Each commit is staged into its own folder from committed files only, so nothing is ever
# overwritten or deleted; old folders under .deploy/build can be removed by hand.
COMMIT        := $(shell git rev-parse --short HEAD)
STAGE         := .deploy/build/$(COMMIT)
RELEASE_IMAGE := cthis-versalo-api:release
# Reverhost CLI, pinned, in a throwaway container that sees only .deploy/: its login token stays in
# .deploy/home, never in the host's home directory. The npm cache lives in the container's /tmp and
# disappears with it (a cache on the bind mount failed npm's integrity checks). A TTY is allocated
# only when there is one, so `login` stays interactive and scripted calls also work.
EZHST_VERSION := 1.3.5
NODE_IMAGE    := node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
TTY_FLAG      := $(shell [ -t 0 ] && echo -t)
EZHST := docker run --rm -i $(TTY_FLAG) -v "$(CURDIR)/.deploy:/deploy" -w /deploy/build/$(COMMIT) \
	-e HOME=/deploy/home -e npm_config_cache=/tmp/npm-cache -e npm_config_update_notifier=false \
	$(NODE_IMAGE) npx --yes ezhst@$(EZHST_VERSION)

.DEFAULT_GOAL := help
.PHONY: help setup up down logs migrate fmt lint analyse typecheck test test-backend test-frontend \
        test-e2e audit build lighthouse screenshots smoke purge check clean \
        deploy-stage ezhst release-image prod-migrate

help:
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-14s %s\n", $$1, $$2}'

.env:
	@sed -e "s|^APP_KEY=.*|APP_KEY=base64:$$(openssl rand -base64 32)|" \
	     -e "s|^DB_PASSWORD=.*|DB_PASSWORD=$$(openssl rand -hex 24)|" \
	     -e "s|^HOST_UID=.*|HOST_UID=$$(id -u)|" \
	     -e "s|^HOST_GID=.*|HOST_GID=$$(id -g)|" .env.example > .env
	@echo "Created .env with generated local secrets."

setup: .env ## Build images, install dependencies, migrate the database
	$(COMPOSE) build
	$(COMPOSE) run --rm --no-deps -T api composer install --no-interaction --no-progress
	$(WEB) npm ci
	$(COMPOSE) up -d --wait db api
	$(API) php artisan migrate --force

up: .env ## Start the API, scheduler, database and Astro dev server; returns once all are healthy
	$(COMPOSE) up -d --wait db api scheduler web
	@. ./.env; echo "Site: http://localhost:$${WEB_PORT}  API: http://localhost:$${API_PORT}"

down: ## Stop this project's containers
	$(COMPOSE) --profile e2e down --remove-orphans

logs: ## Follow container logs
	$(COMPOSE) logs -f

migrate: ## Run database migrations
	$(API) php artisan migrate --force

purge: ## Delete signups older than 24 hours and expired cache entries now
	$(API) php artisan signups:purge

fmt: ## Format backend code
	$(API_RUN) vendor/bin/pint

lint: ## Check backend formatting
	$(API_RUN) composer lint

analyse: ## PHPStan level 8
	$(API_RUN) composer analyse

typecheck: ## Astro and TypeScript checks
	$(WEB_TEST) npm run check

test: test-backend test-frontend ## Backend and mocked browser tests

test-backend: ## PHPUnit against PostgreSQL (versalo_test)
	$(COMPOSE) up -d --wait db api
	$(API) composer test

test-frontend: ## Production build plus mocked-API Playwright suite
	$(WEB_TEST) sh -c 'npm run build && npm run test:unit && npm test'

test-e2e: ## Browser suite against the production API image and PostgreSQL (versalo_e2e)
	$(COMPOSE) --profile e2e up -d --build --wait db api-e2e
	$(COMPOSE) --profile e2e exec -T api-e2e php artisan migrate --force --no-interaction
	$(WEB_E2E) sh -c 'npm run build && npm run test:integration'

audit: ## Composer and npm security advisories
	$(API_RUN) composer audit
	$(WEB) npm audit

build: ## Production frontend build and production API image
	$(WEB_TEST) npm run build
	$(COMPOSE) --profile e2e build api-e2e

lighthouse: ## Local mobile Lighthouse against the production build
	$(WEB_TEST) sh -c 'npm run build && npm run lighthouse'

screenshots: ## Desktop and 390px screenshots of the production build (frontend/test-results/screenshots)
	$(WEB_TEST) sh -c 'npm run build && mkdir -p test-results/screenshots && node scripts/screenshots.mjs'

smoke: ## Post-deployment checks: make smoke SITE=https://<site> API=https://<api>
	@test -n "$(SITE)" -a -n "$(API)" || { echo "Usage: make smoke SITE=https://<site> API=https://<api>"; exit 2; }
	$(COMPOSE) run --rm --no-deps -T -e SMOKE_SITE_URL=$(SITE) -e SMOKE_API_URL=$(API) web npm run test:smoke

check: lint analyse typecheck test test-e2e audit ## Everything CI runs

deploy-stage: ## Stage committed backend files (no tests, vendor or .env) into .deploy/build/<commit>
	@git diff --quiet HEAD -- backend || { echo "backend/ has uncommitted changes; commit them first."; exit 1; }
	@test ! -e $(STAGE) || { echo "$(STAGE) already exists; it was staged from this same commit."; exit 1; }
	@mkdir -p $(STAGE) .deploy/home .deploy/secrets
	git archive --format=tar HEAD:backend -- . ':(exclude)tests' ':(exclude)phpunit.xml' ':(exclude)phpstan.neon' ':(exclude)pint.json' \
		| tar -x -C $(STAGE)
	@test ! -f .deploy/reverhost.json || cp .deploy/reverhost.json $(STAGE)/.reverhost.json
	@echo "Staged $(COMMIT):"; cd $(STAGE) && find . -type f | sort

ezhst: ## Reverhost CLI in a container, in the staged folder: make ezhst ARGS="deploy --json"
	@test -d $(STAGE) || { echo "Run make deploy-stage first."; exit 1; }
	@mkdir -p .deploy/home
	$(EZHST) $(ARGS)
	@test ! -f $(STAGE)/.reverhost.json || cp $(STAGE)/.reverhost.json .deploy/reverhost.json

release-image: ## Build the production API image for one-off production commands
	docker build --target production --tag $(RELEASE_IMAGE) backend

prod-migrate: release-image ## Migrate production; reads .deploy/secrets/migrate.env (APP_KEY, DB_URL = Neon direct endpoint)
	@test -f .deploy/secrets/migrate.env || { echo "Missing .deploy/secrets/migrate.env (see README)."; exit 1; }
	docker run --rm --entrypoint php --env-file .deploy/secrets/migrate.env $(RELEASE_IMAGE) artisan migrate --force --no-interaction

clean: ## Remove this project's containers and volumes (deletes local data)
	$(COMPOSE) --profile e2e down --volumes --remove-orphans
