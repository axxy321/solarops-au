// Known client-side routes (mirrors the <Route> list in src/App.tsx).
// Used by the production server (server.ts) and tested in
// tests/round12_product_fixes.test.ts so an unknown URL gets a real HTTP
// 404 instead of the home shell with a 200 (soft-404), while every real
// SPA route still serves the shell. The Vercel rewrites in vercel.json
// carry the same list: there is deliberately no catch-all `/(.*)` rewrite
// to /index.html any more, so Vercel itself 404s unknown paths.
import { GUIDES } from './guides.ts';

/** Exact SPA paths (no dynamic segment). */
export const KNOWN_SPA_PATHS: readonly string[] = [
  '/',
 '/login',
  '/admin',
  '/admin/login',
  '/admin/reference',
  '/onboarding',
  '/dashboard',
  '/jobs',
  '/customers',
  '/quotes',
  '/dnsps',
  '/installs',
  '/stc',
  '/handovers',
  '/invoices',
  '/service',
  '/complaints',
  '/operations',
  '/growth',
  '/settings',
  '/calculator',
  '/pricing',
  '/manual',
  '/stc-trust',
  '/privacy',
  '/terms',
  '/guides',
];

/** Dynamic SPA routes with one opaque segment (id / token). */
const PARAM_ROUTE_RE = /^\/(jobs|accept|portal)\/[^/]+$/;

/** True for a path the client router can render; false for unknown URLs. */
export function isKnownSpaRoute(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if ((KNOWN_SPA_PATHS as readonly string[]).includes(path)) return true;
  if (PARAM_ROUTE_RE.test(path)) return true;
  // /guides/:slug is only a real route for a published guide slug — an
  // unknown slug is a 404, not the guides shell.
  const guide = path.match(/^\/guides\/([^/]+)$/);
  if (guide) return GUIDES.some((g) => g.slug === guide[1]);
  return false;
}
