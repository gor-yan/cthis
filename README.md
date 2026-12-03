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
| 429    | `{"message": "Too Many Requests"}` + `Retry-After` | More than 5 requests per minute from one IP |
| 404 / 405 / 413 | `{"message": "Not Found"}` etc.       | Any other path, method, or a body over 16 KB |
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

### HTTP surface

`POST /api/signups` (plus its CORS preflight) is the only public route. Laravel's `/up` health route
and the framework's default `storage/{path}` file-serving routes are disabled
(`HttpHardeningTest::test_only_the_signup_route_is_registered`). nginx runs a trimmed site
template (`backend/docker/nginx/http.conf.template`):

- Only `public/index.php` executes; every other path is a Laravel route or a JSON 404. Dotfiles,
  backups and config files are denied, and denials look like a 404.
- Errors nginx produces itself (404, 405, 413, 5xx) return the same short JSON as Laravel's, with
  no HTML error page naming the server.
- The container health check is PHP-FPM's ping at `/healthcheck`, allowed only from 127.0.0.1/::1.
- No `X-Powered-By`, `server_tokens off`, no cookies or sessions, and
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` on every response.
- The base image's nginx `real_ip` setup is not used: it trusted every private-network peer and
  took the client address from a client-supplied `CF-Connecting-IP` header, which let anyone
  bypass the rate limit. Proxy trust is decided only by Laravel's `TRUSTED_PROXIES`.

Outside our control: the `Server` header still says `nginx` (no version; removing it needs an
nginx module the image doesn't ship), and Reverhost's own proxy answers as `openresty` with its
own error pages, for example while the app is asleep.

### Retention

Signups are kept for 24 hours (`config/signups.php`). `php artisan signups:purge` prunes older rows
with Laravel's `MassPrunable` and also deletes expired rate-limit entries from the `cache` table,
which Laravel's database store otherwise only removes when the same key is read again.

- Locally, the `scheduler` service runs it every 15 minutes.
- In production it is run by `.github/workflows/retention.yml`, scheduled every 30 minutes,
  directly against the database, so it does not depend on the API host (which sleeps when idle).
  GitHub may delay scheduled runs, and disables them in repositories without activity for 60 days,
  so deletion happens some time after the 24 hours, not at exactly 24 hours. The workflow does
  nothing until it is configured (see Deployment), so configure it before the site goes public.

## Conversion event

After the API confirms a signup, and only then, the page runs exactly:

```js
window.dataLayer.push({event: "generate_lead", plan: "starter"})
```

`dataLayer` is initialised in `<head>` with `window.dataLayer = window.dataLayer || []`, so entries
pushed earlier (for example by a tag manager) are kept. No personal data is pushed.

**Semantics: at most one event per page load.** A submission blocks further submits until it ends,
and a confirmed signup replaces the form, so double clicks, repeated Enter presses and retries cannot
produce a second event. Validation errors, 4xx/5xx responses, timeouts and network failures never
push an event, and neither does a 2xx response whose body is not exactly the
`{"status": "received"}` contract.

**Cold starts.** The API host sleeps after an hour idle and answers 503 while waking, without CORS
headers, so the browser sees a network error. The form retries network errors and 502/503 within
one 20-second budget (1 s, 2 s, then 4 s apart, or `Retry-After` when readable), and gives up early
if the next wait would pass the deadline. 422, 429 and other errors are never retried. Retrying is
safe because the API is idempotent per email.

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
| `PUBLIC_API_URL` | `https://versalo-9aef9d39.easyhost.fun` | Form endpoint, CSP `connect-src` and `form-action` |

On Cloudflare Pages (`CF_PAGES` set) the build also refuses non-https or localhost URLs.

API runtime variables (full template: `reverhost.env.example`; the production image already sets
`APP_ENV=production`, `APP_DEBUG=false`, `DB_SSLMODE=require`, port 3000 and sizing for 256 MB):

| Variable                       | Notes                                                                    |
|--------------------------------|--------------------------------------------------------------------------|
| `APP_KEY`                      | `base64:` + 32 random bytes                                              |
| `DB_URL`                       | Laravel's variable name (not `DATABASE_URL`). Neon direct endpoint, `?sslmode=require` |
| `CORS_ALLOWED_ORIGINS`         | Comma-separated, e.g. the Pages URL                                      |
| `TRUSTED_PROXIES`              | Unset by default, so forwarded headers are ignored. Set only after verifying the platform's proxy (see Deployment); accepts `*` (immediate caller only) or comma-separated addresses/CIDR ranges |
| `SIGNUP_RATE_LIMIT_PER_MINUTE` | Default 5                                                                |

No credentials are committed or baked into images. Local secrets are generated into the ignored
`.env` by `make setup`.

## Deployment (prepared, not yet performed)

| Part     | Target           | Settings                                                                                      |
|----------|------------------|-----------------------------------------------------------------------------------------------|
| Frontend | Cloudflare Pages | Root `frontend`, build `npm ci && npm run build`, output `dist`, `NODE_VERSION=24`, plus the build variables above. `public/_headers` sets caching and security headers |
| API      | Reverhost (free) | Docker app `versalo`, public URL `https://versalo-9aef9d39.easyhost.fun`. Builds the last Dockerfile stage (`production`), listening on 0.0.0.0:3000 |
| Database | Neon (free)      | PostgreSQL 17, AWS us-east-2, TLS required                                                    |

Reverhost has no Git integration: its CLI uploads a folder and builds it with a Dockerfile stored on
the app. Everything runs through `make` in throwaway containers that see only the ignored `.deploy/`
directory, so the CLI's login token, npm cache and production secrets never leave it:

```bash
make deploy-stage                      # committed backend files only -> .deploy/build/<commit>
make ezhst ARGS="login"                # interactive; the token is stored under .deploy/home
make ezhst ARGS="projects list"
make ezhst ARGS="link --project <project-slug> --app versalo"
make ezhst ARGS='build set --root-dir ""'
make ezhst ARGS="build dockerfile set -f Dockerfile"
make ezhst ARGS="env import /deploy/secrets/reverhost.env"   # from reverhost.env.example
make prod-migrate                      # one-off, before deploying; reads .deploy/secrets/migrate.env
make ezhst ARGS="deploy --json"
make ezhst ARGS="deployments log"; make ezhst ARGS="logs --tail 200"
```

- The staged folder excludes tests, vendor, `.env` files and tooling config. The CLI itself skips
  `.env*`, `.git` and its link file; it only talks to `api.reverhost.com`.
- Migrations never run on container start. `make prod-migrate` runs `artisan migrate --force` once
  from the production image against Neon's direct (non-pooled) endpoint. Destructive commands
  (`migrate:fresh`, `db:wipe`) are refused in production by `DB::prohibitDestructiveCommands`.
- Retention job: set the repository secrets `APP_KEY` and `DATABASE_URL` (Neon direct endpoint
  with `sslmode=require`; the workflow passes it to Laravel as `DB_URL`) and the repository variable
  `RETENTION_ENABLED=true`, then run it once manually.

After deploying, before relying on it:

1. `make smoke SITE=https://<site> API=https://versalo-9aef9d39.easyhost.fun` checks HTTPS, canonical
   and Open Graph URLs, the OG image, that `/up`, `/healthcheck` and dotfiles are not public, CORS
   for the site origin, and a real signup with exactly one lead event.
2. Client IP handling: Reverhost does not document its proxy headers. The nginx access log
   (`make ezhst ARGS="logs"`) shows the connecting address and `X-Forwarded-For` per request. With
   `TRUSTED_PROXIES` unset, every visitor may share the proxy's address and therefore one
   5-per-minute limit: send signups from two networks and compare `x-ratelimit-remaining`. Only if
   they share a counter, set `TRUSTED_PROXIES` to the exact proxy addresses seen in the log, then
   check that a client-supplied `X-Forwarded-For` does not change its counter.
3. After an hour idle, submit the form and confirm it succeeds through the cold start.
4. Run PageSpeed Insights (mobile) against the public URL.

Free-tier constraints: 256 MB RAM and 0.5 CPU (Reverhost's agent guide says 512 MB / 1 CPU; the
image is sized for the smaller figure), sleep after an hour without traffic, 10 builds a day,
builds stop after 20 minutes. Neon suspends compute after five idle minutes. Cloudflare Pages
preview URLs are not in `CORS_ALLOWED_ORIGINS`, so signups work only on the production URL.

## Testing

- **PHPUnit** (`backend/tests`): persistence, normalization, validation of every field rule
  including types and boundaries, duplicates and retries, check and unique constraints, a second
  database session blocking on the unique index during a concurrent insert, rate limiting, forwarded
  header handling (unset, `*` and CIDR), CORS, a database failure that returns a generic 500 without
  leaking data, the 24-hour retention and cache cleanup, the test-database guard itself, and the HTTP
  surface: the single registered route, bare 404/405/413/429 bodies, and no cookies.
- **Playwright, mocked API** (`frontend/tests/mocked`): required content and demo disclosure,
  metadata and OG image, field errors and focus, success without navigation, the exact event and its
  count, existing `dataLayer` entries, repeated submits, slow, timed-out, failing, rate-limited,
  oversized and malformed-2xx responses, cold-start retries on a frozen clock (backoff, `Retry-After`,
  the 20 s budget, exhausted retries, clicks during a wait), the exact keyboard tab order with visible focus, CSP
  violations, real Arabic and Japanese fonts in the test browser, and horizontal overflow at 320,
  390, 768, 1280 and 1680 px in every demo language.
- **Playwright, integration** (`frontend/tests/integration`): real signups through the production
  API image and CORS, with stored rows checked in PostgreSQL, including concurrent identical
  submissions, the no-JavaScript form post, and the 16 KB body limit. `hardening.spec.ts` requests
  the production image through nginx like a public client: sensitive paths and diagnostics are 404,
  methods, security headers, no version or framework disclosure, and spoofed forwarding headers
  cannot reset the rate limit.
- **Lighthouse CI** asserts mobile performance ≥ 0.90, accessibility and SEO = 1, best practices
  ≥ 0.95 and CLS ≤ 0.05 locally. External PageSpeed Insights must be checked against the deployed URL.

The browser image installs Noto Sans Arabic and Noto Sans CJK JP and prefers them through
`frontend/fontconfig.conf`; without that, Chromium on Linux falls back to FreeMono for Arabic.
