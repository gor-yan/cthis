// @ts-check
import { defineConfig, envField } from 'astro/config';

/**
 * Canonical and Open Graph URLs must be absolute and must never point at a developer
 * machine in production, so the build refuses to guess them.
 * @param {string} name
 */
function requiredUrl(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} must be set (see README).`);
  }
  const url = new URL(value);
  if (process.env.CF_PAGES && (url.protocol !== 'https:' || url.hostname === 'localhost')) {
    throw new Error(`${name} must be a public https URL for production builds.`);
  }
  return url;
}

const site = requiredUrl('SITE_URL');
const api = requiredUrl('PUBLIC_API_URL');

export default defineConfig({
  site: site.origin,
  trailingSlash: 'ignore',
  // No Markdown code blocks on this site; Shiki's inline styles would also conflict with the CSP.
  markdown: { syntaxHighlight: false },
  build: {
    format: 'directory',
    // A single small stylesheet; inlining it removes a render-blocking request.
    inlineStylesheets: 'always',
  },
  env: {
    schema: {
      PUBLIC_API_URL: envField.string({ context: 'client', access: 'public', url: true }),
    },
  },
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        `connect-src 'self' ${api.origin}`,
        `form-action ${api.origin}`,
        "base-uri 'self'",
        "object-src 'none'",
      ],
    },
  },
});
