# Versalo

A landing page for Versalo, a fictional SaaS that translates Shopify stores into 30 languages, with a
small Laravel API that records signups.

```
Browser ──► Astro static site (CDN) ──POST /api/signups──► Laravel API (nginx + PHP-FPM) ──► PostgreSQL
```

The page, metadata, assets and form validation never depend on the API being up. The API is only
involved when a visitor submits a valid form, and a conversion event is only recorded after it
confirms the signup.

| Part       | Stack                                                                          |
|------------|--------------------------------------------------------------------------------|
| `frontend` | Astro 7 (static output, strictest TypeScript), one inline module, no framework |
| `backend`  | PHP 8.5, Laravel 13, PostgreSQL 17, `serversideup/php` nginx + PHP-FPM image   |
| Tooling    | Docker Compose, PHPUnit 12, PHPStan 2 (level 8) + Larastan 3, Pint, Playwright, Lighthouse CI |

## Running locally

Requires Docker (with Compose v2) and `make`. No PHP, Composer or Node.js is needed on the host.

```bash
make setup   # creates .env with generated secrets, builds images, installs dependencies, migrates
make up      # site: http://localhost:14321   API: http://localhost:18080
make down
```

Ports are bound to `127.0.0.1` and can be changed in `.env` (`WEB_PORT`, `API_PORT`). All containers,
volumes and the network belong to the Compose project `cthis-versalo`; `make clean` removes only those.

| Command              | What it does                                                               |
|----------------------|----------------------------------------------------------------------------|
| `make check`         | Everything CI runs: lint, analyse, typecheck, all tests, dependency audits |
| `make test-backend`  | PHPUnit against PostgreSQL (`versalo_test`)                                |
| `make test-frontend` | Production build, then the Playwright suite with a mocked API              |
| `make test-e2e`      | Playwright against the production API image and PostgreSQL (`versalo_e2e`) |
| `make lint` / `fmt`  | Pint check / fix                                                           |
| `make analyse`       | PHPStan level 8                                                            |
| `make typecheck`     | `astro check`                                                              |
| `make lighthouse`    | Five mobile Lighthouse runs against the production build, with assertions |
| `make build`         | Production frontend build and production API image                         |
| `make screenshots`   | Desktop and 390 px screenshots into `frontend/test-results/screenshots`    |

Development, test and end-to-end data live in three separate databases. The PHPUnit base test case
refuses to run unless the database name ends in `_test`.

## Signup API

`POST /api/signups` with JSON `{"name": string, "email": string}`.

| Status | Body                                           | When                                        |
|--------|------------------------------------------------|---------------------------------------------|
| 200    | `{"status": "received"}`                       | Valid input, whether or not the email is new |
| 422    | `{"message": string, "errors": {field: [string]}}` | Validation failed                       |
| 429    | `{"message": string}` + `Retry-After`          | More than 5 requests per minute from one IP |
| 500    | `{"message": "Server Error"}`                  | Unexpected failure; details are only logged  |

- Names are trimmed with inner whitespace collapsed (max 100); emails are trimmed and lower-cased
  (max 254, RFC-valid with a dotted domain).
- The insert is a single `INSERT … ON CONFLICT (email) DO NOTHING`. The unique index serializes
  concurrent submissions, only that conflict is ignored, and the first write wins, so an
  unauthenticated request can never overwrite an existing signup. Check constraints keep stored
  emails normalized and names non-blank even if a row is written some other way.
- Identical responses for new and existing emails make retries safe and avoid revealing who has
  signed up. Retries need no idempotency key because the operation is naturally idempotent: the
  only side effect is that one row.
- Database errors are logged with the SQLSTATE only, because Laravel's query exceptions embed the
  bound name and email.
- CORS allows `POST` from `CORS_ALLOWED_ORIGINS` only. CORS limits which pages can read responses;
  abuse protection is the rate limiter.

## Conversion event

After the API confirms a signup, and only then, the page runs exactly:

```js
window.dataLayer.push({event: "generate_lead", plan: "starter"})
```

`dataLayer` is initialised in `<head>` with `window.dataLayer = window.dataLayer || []`, so entries
pushed earlier (for example by a tag manager) are kept. No personal data is pushed.

**Semantics: at most one event per page load.** A request in flight blocks further submits, and a
confirmed signup replaces the form, so double clicks, repeated Enter presses and retries after a
failure cannot produce a second event. Validation errors, 4xx/5xx responses, timeouts and network
failures never push an event.

Limitations, accepted deliberately: a reload or another tab starts a new page lifecycle and can
send another event for the same person, and the server's response does not say whether the email
was new (that would enable enumeration). Deduplicating across sessions belongs in the analytics
platform, not in persistent browser tracking. If the API commits a signup but the response is lost
(for example a timeout), no event is sent for that attempt; a retry then succeeds and sends it.

## Configuration

Frontend build variables (both required; the build fails without them):

| Variable         | Example                         | Used for                                  |
|------------------|---------------------------------|-------------------------------------------|
| `SITE_URL`       | `https://versalo.pages.dev`     | Canonical URL, `og:url`, `og:image`       |
| `PUBLIC_API_URL` | `https://<app>.koyeb.app`       | Form endpoint and CSP `connect-src`       |

On Cloudflare Pages (`CF_PAGES` set) the build also refuses non-https or localhost URLs.

API runtime variables (production image defaults in `backend/Dockerfile`):

| Variable                       | Notes                                                                    |
|--------------------------------|--------------------------------------------------------------------------|
| `APP_KEY`                      | `base64:` + 32 random bytes                                              |
| `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` | Or `DB_URL`                           |
| `DB_SSLMODE`                   | `require` for Neon                                                       |
| `CORS_ALLOWED_ORIGINS`         | Comma-separated, e.g. the Pages URL                                      |
| `TRUSTED_PROXIES`              | Leave unset unless the app is reachable only through the platform proxy; `*` then trusts the immediate caller only |
| `SIGNUP_RATE_LIMIT_PER_MINUTE` | Default 5                                                                |

No credentials are committed or baked into images. Local secrets are generated into the ignored
`.env` by `make setup`.

## Deployment (planned, not yet performed)

| Part     | Target           | Settings                                                                                      |
|----------|------------------|-----------------------------------------------------------------------------------------------|
| Frontend | Cloudflare Pages | Root `frontend`, build `npm ci && npm run build`, output `dist`, `NODE_VERSION=24`, plus the build variables above. `public/_headers` sets caching and security headers |
| API      | Koyeb (free)     | Dockerfile `backend/Dockerfile`, target `production`, port 8080, health check `/up`. Migrations run on start |
| Database | Neon (free)      | PostgreSQL 17, `DB_SSLMODE=require`                                                           |

Known constraints of the free tiers: the Koyeb instance scales to zero after an hour without
traffic (a few seconds of cold start on the first signup afterwards), and Neon suspends compute
after five idle minutes. Neither affects page delivery. Cold-start latency should be measured
after deployment before adding any mitigation.

## Testing

- **PHPUnit** (`backend/tests`): persistence, normalization, validation of every field rule
  including types and boundaries, duplicates and retries, check and unique constraints, a second
  database session blocking on the unique index during a concurrent insert, rate limiting, forwarded
  header handling, CORS, and a database failure that returns a generic 500 without leaking data.
- **Playwright, mocked API** (`frontend/tests/mocked`): required content, metadata and OG image,
  field errors and focus, success without navigation, the exact event and its count, existing
  `dataLayer` entries, repeated submits, slow, failing and rate-limited responses with retry,
  keyboard use, CSP violations, and horizontal overflow at 320, 390, 768, 1280 and 1680 px.
- **Playwright, integration** (`frontend/tests/integration`): real signups through the production
  API image, CORS and PostgreSQL, including concurrent identical submissions.
- **Lighthouse CI** asserts mobile performance ≥ 0.95, accessibility, SEO = 1, best practices ≥ 0.95
  and CLS ≤ 0.05 locally. External PageSpeed Insights must be checked against the deployed URL.
