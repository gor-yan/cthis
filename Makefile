COMPOSE := docker compose
API     := $(COMPOSE) exec -T api
WEB     := $(COMPOSE) run --rm --no-deps -T web

# Placeholder origins for builds that never leave the machine; tests mock or replace the API.
WEB_TEST := $(COMPOSE) run --rm --no-deps -T -e SITE_URL=https://versalo.example -e PUBLIC_API_URL=https://api.versalo.example web
WEB_E2E  := $(COMPOSE) --profile e2e run --rm --no-deps -T web-e2e

.DEFAULT_GOAL := help
.PHONY: help setup up down logs migrate fmt lint analyse typecheck test test-backend test-frontend \
        test-e2e audit build lighthouse screenshots smoke purge check clean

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
	$(API) vendor/bin/pint

lint: ## Check backend formatting
	$(API) composer lint

analyse: ## PHPStan level 8
	$(API) composer analyse

typecheck: ## Astro and TypeScript checks
	$(WEB_TEST) npm run check

test: test-backend test-frontend ## Backend and mocked browser tests

test-backend: ## PHPUnit against PostgreSQL (versalo_test)
	$(COMPOSE) up -d --wait db api
	$(API) composer test

test-frontend: ## Production build plus mocked-API Playwright suite
	$(WEB_TEST) sh -c 'npm run build && npm test'

test-e2e: ## Browser suite against the production API image and PostgreSQL (versalo_e2e)
	$(COMPOSE) --profile e2e up -d --build --wait db api-e2e
	$(WEB_E2E) sh -c 'npm run build && npm run test:integration'

audit: ## Composer and npm security advisories
	$(API) composer audit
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

clean: ## Remove this project's containers and volumes (deletes local data)
	$(COMPOSE) --profile e2e down --volumes --remove-orphans
