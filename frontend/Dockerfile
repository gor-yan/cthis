# One image for development, builds, Playwright and Lighthouse, so every tool runs on the
# same Node.js 24 runtime. Cloudflare Pages builds production from source, not from this image.
FROM node:24-bookworm-slim

ARG PLAYWRIGHT_VERSION=1.65.2
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    ASTRO_TELEMETRY_DISABLED=1

RUN npx --yes "playwright@${PLAYWRIGHT_VERSION}" install --with-deps chromium \
    && rm -rf /root/.npm /var/lib/apt/lists/*

WORKDIR /app
