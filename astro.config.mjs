// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

const NOINDEX = ['/cart/', '/checkout/', '/order/', '/account/'];

// Medusa: with only PUBLIC_MEDUSA_BACKEND_URL set (Railway), read the publishable key from the backend's
// /public/storefront-config so it doesn't have to be copied into the storefront's variables by hand.
const backend = (process.env.PUBLIC_MEDUSA_BACKEND_URL ?? '').replace(/\/$/, '');
if (backend && !process.env.PUBLIC_MEDUSA_PUBLISHABLE_KEY) {
  try {
    const res = await fetch(`${backend}/public/storefront-config`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { publishable_key } = await res.json();
    if (publishable_key) process.env.PUBLIC_MEDUSA_PUBLISHABLE_KEY = publishable_key;
  } catch (e) {
    // Without the key the site builds in standalone mode (orders by email / form).
    console.warn(`[medusa] Couldn't read the publishable key from ${backend}: ${e instanceof Error ? e.message : e}`);
  }
}

export default defineConfig({
  site: 'https://hullcases.com',
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [
    sitemap({
      filter: (page) => !NOINDEX.some((p) => new URL(page).pathname.startsWith(p)),
    }),
  ],
  // Redirects for old live-site and Medusa-theme URLs live in public/_redirects only (real 301s
  // on Cloudflare). Don't add an Astro `redirects` block as well: the same paths would be written
  // to dist/_redirects twice and Cloudflare rejects the deploy ("Duplicate rule for path").
});
