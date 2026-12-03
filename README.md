# Versalo

A landing page for Versalo, a fictional SaaS that translates Shopify stores into 30 languages, with a
small Laravel API that records signups. Built for an engineering assessment: the page says so in a
banner and beside the form, submissions create no account and send no email, and they are deleted
automatically after 24 hours.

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
make up      # returns once healthy; site: http://localhost:14321   API: http://localhost:18080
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
| `make screenshots`   | Desktop and 390 px screenshots (plus Arabic and Japanese demo) into `frontend/test-results/screenshots` |
| `make purge`         | Run the retention job now (the local `scheduler` service runs it every 15 minutes) |
| `make smoke SITE=… API=…` | Post-deployment checks against the public URLs                       |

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
- Without JavaScript the form still posts natively to the API, which stores the signup and answers
  with the JSON body above; no conversion event is sent in that case.

### Retention

Signups are kept for 24 hours (`config/signups.php`). `php artisan signups:purge` prunes older rows
with Laravel's `MassPrunable` and also deletes expired rate-limit entries from the `cache` table,
which Laravel's database store otherwise only removes when the same key is read again.

- Locally, the `scheduler` service runs it every 15 minutes.
- In production it is run every 30 minutes by `.github/workflows/retention.yml`, because the free
  Koyeb instance sleeps when idle and an in-app scheduler would not run. The workflow stays
  disabled until it is configured (see Deployment).

## Conversion event

After the API confirms a signup, and only then, the page runs exactly:

```js
window.dataLayer.push({event: "generate_lead", plan: "starter"})
```

`dataLayer` is initialised in `<head>` with `window.dataLayer = window.dataLayer || []`, so entries
pushed earlier (for example by a tag manager) are kept. No personal data is pushed.

**Semantics: at most one event per page load.** A request in flight blocks further submits, and a
confirmed signup replaces the form, so double clicks, repeated Enter presses and retries after a
failure cannot produce a second event. Validation errors, 4xx/5xx responses, timeouts (15 s) and
network failures never push an event, and neither does a 2xx response whose body is not exactly the
`{"status": "received"}` contract.

The event marks an acknowledged submission, not a newly created lead: a repeated email is
deliberately indistinguishable from a new one.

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
| `TRUSTED_PROXIES`              | Unset by default, so forwarded headers are ignored. Set only after verifying the platform's proxy (see Deployment); accepts `*` (immediate caller only) or comma-separated addresses/CIDR ranges |
| `SIGNUP_RATE_LIMIT_PER_MINUTE` | Default 5                                                                |

No credentials are committed or baked into images. Local secrets are generated into the ignored
`.env` by `make setup`.

## Deployment (planned, not yet performed)

| Part     | Target           | Settings                                                                                      |
|----------|------------------|-----------------------------------------------------------------------------------------------|
| Frontend | Cloudflare Pages | Root `frontend`, build `npm ci && npm run build`, output `dist`, `NODE_VERSION=24`, plus the build variables above. `public/_headers` sets caching and security headers |
| API      | Koyeb (free)     | Dockerfile `backend/Dockerfile`, target `production`, port 8080, health check `/up`. Migrations run on start |
| Database | Neon (free)      | PostgreSQL 17, `DB_SSLMODE=require`                                                           |

Retention job: set the repository secrets `APP_KEY` and `DATABASE_URL` (Neon connection string with
`sslmode=require`) and the repository variable `RETENTION_ENABLED=true`.

After deploying, before relying on it:

1. `make smoke SITE=https://<site> API=https://<api>` checks HTTPS, canonical and Open Graph URLs,
   the OG image, `/up`, CORS for the site origin, and a real signup with exactly one lead event.
2. Client IP handling: with `TRUSTED_PROXIES` unset, every visitor may share the proxy's address and
   therefore one 5-per-minute limit. Send signups from two different networks and compare
   `x-ratelimit-remaining`. If they share a counter, find the addresses Koyeb connects from and set
   `TRUSTED_PROXIES` to exactly those ranges, then repeat the check, including that a spoofed
   `X-Forwarded-For` from a client does not change its counter.
3. Measure the cold-start latency of the first signup after an hour idle (the smoke signup test
   allows 20 s; the page itself times out after 15 s).
4. Run PageSpeed Insights (mobile) against the public URL.

Known constraints of the free tiers: the Koyeb instance scales to zero after an hour without
traffic, and Neon suspends compute after five idle minutes. Neither affects page delivery.
GitHub disables scheduled workflows in repositories without activity for 60 days.

## Testing

- **PHPUnit** (`backend/tests`): persistence, normalization, validation of every field rule
  including types and boundaries, duplicates and retries, check and unique constraints, a second
  database session blocking on the unique index during a concurrent insert, rate limiting, forwarded
  header handling (unset, `*` and CIDR), CORS, a database failure that returns a generic 500 without
  leaking data, the 24-hour retention and cache cleanup, and the test-database guard itself.
- **Playwright, mocked API** (`frontend/tests/mocked`): required content and demo disclosure,
  metadata and OG image, field errors and focus, success without navigation, the exact event and its
  count, existing `dataLayer` entries, repeated submits, slow, timed-out, failing, rate-limited,
  oversized and malformed-2xx responses, the exact keyboard tab order with visible focus, CSP
  violations, real Arabic and Japanese fonts in the test browser, and horizontal overflow at 320,
  390, 768, 1280 and 1680 px in every demo language.
- **Playwright, integration** (`frontend/tests/integration`): real signups through the production
  API image and CORS, with stored rows checked in PostgreSQL, including concurrent identical
  submissions, the no-JavaScript form post, and the 16 KB body limit.
- **Lighthouse CI** asserts mobile performance ≥ 0.90, accessibility and SEO = 1, best practices
  ≥ 0.95 and CLS ≤ 0.05 locally. External PageSpeed Insights must be checked against the deployed URL.

The browser image installs Noto Sans Arabic and Noto Sans CJK JP and prefers them through
`frontend/fontconfig.conf`; without that, Chromium on Linux falls back to FreeMono for Arabic.
