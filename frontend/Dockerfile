# One image for development, builds, Playwright and Lighthouse, so every tool runs on the
# same Node.js 24 runtime. Cloudflare Pages builds production from source, not from this image.
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

ARG PLAYWRIGHT_VERSION=1.65.2
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    ASTRO_TELEMETRY_DISABLED=1

RUN npx --yes "playwright@${PLAYWRIGHT_VERSION}" install --with-deps chromium \
    && apt-get install -y --no-install-recommends fonts-noto-core fonts-noto-cjk \
    && rm -rf /root/.npm /var/lib/apt/lists/*

COPY fontconfig.conf /etc/fonts/local.conf
RUN fc-cache -f

WORKDIR /app
