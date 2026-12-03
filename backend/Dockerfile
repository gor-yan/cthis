# Reverhost rejects "# syntax=" directives, so none is declared here.
# Pinned by tag and multi-arch index digest (amd64 + arm64) for reproducible builds.
ARG PHP_IMAGE=serversideup/php:8.5.13-fpm-nginx-alpine3.24-v5.2.2@sha256:5d1114b8da10f997258bc656cc0b8d454548904c3997ad124f5ab3be11959212

FROM ${PHP_IMAGE} AS base
# The site template replaces serversideup's (see its header for why). The API accepts two short
# strings, so anything larger is rejected at the edge.
ENV NGINX_SERVER_TOKENS=off \
    NGINX_CLIENT_MAX_BODY_SIZE=16k \
    PHP_POST_MAX_SIZE=16K \
    PHP_FILE_UPLOADS=Off \
    HEALTHCHECK_PATH=/healthcheck
COPY docker/nginx/http.conf.template /etc/nginx/site-opts.d/http.conf.template
COPY docker/php/zzzz-versalo.ini /usr/local/etc/php/conf.d/zzzz-versalo.ini

# Development: source is bind-mounted and dependencies are installed by `make setup`.
# On Linux, bind mounts keep host ownership, so www-data takes the host user's IDs.
FROM base AS dev
ARG USER_ID=82
ARG GROUP_ID=82
USER root
RUN docker-php-serversideup-set-id www-data "${USER_ID}:${GROUP_ID}" \
    && docker-php-serversideup-set-file-permissions --owner "${USER_ID}:${GROUP_ID}" --service nginx
USER www-data

FROM base AS vendor
COPY --chown=www-data:www-data composer.json composer.lock ./
RUN composer install --no-dev --no-interaction --no-progress --prefer-dist --no-scripts --no-autoloader
COPY --chown=www-data:www-data . .
RUN composer dump-autoload --no-dev --optimize --classmap-authoritative \
    && php artisan package:discover --ansi

# The last stage, so hosts that build without --target (Reverhost) get this one.
FROM base AS production
# No credentials are baked in: APP_KEY, DB_URL and CORS_ALLOWED_ORIGINS come from the platform.
# Port 3000 is Reverhost's fixed routing port. Sized for 256 MB RAM / 0.5 CPU. Migrations run as
# a separate one-off command (make prod-migrate), never on container start.
# This API has no Blade views, so `optimize` runs with --except=views.
ENV APP_ENV=production \
    APP_DEBUG=false \
    LOG_CHANNEL=stderr \
    LOG_LEVEL=warning \
    CACHE_STORE=database \
    DB_CONNECTION=pgsql \
    DB_SSLMODE=require \
    NGINX_HTTP_PORT=3000 \
    PHP_OPCACHE_ENABLE=1 \
    PHP_OPCACHE_MEMORY_CONSUMPTION=64 \
    PHP_MEMORY_LIMIT=128M \
    PHP_FPM_PM_MAX_CHILDREN=4 \
    AUTORUN_ENABLED=true \
    AUTORUN_LARAVEL_MIGRATION=false \
    AUTORUN_LARAVEL_STORAGE_LINK=false \
    AUTORUN_LARAVEL_VIEW_CACHE=false \
    SHOW_WELCOME_MESSAGE=false
COPY --from=vendor --chown=www-data:www-data /var/www/html /var/www/html
EXPOSE 3000
