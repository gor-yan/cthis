import { createHash } from 'node:crypto';

// Astro hashes the scripts and styles it bundles; content rendered with is:inline or
// set:html must be registered explicitly or the meta CSP blocks it.
export function cspHash(content: string): `sha256-${string}` {
  return `sha256-${createHash('sha256').update(content).digest('base64')}`;
}
