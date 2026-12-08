import 'dotenv/config';
import fs from 'node:fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApiRouter } from './server/routes.ts';
import { isKnownSpaRoute } from './src/shared/spaRoutes.ts';
import { ensurePrivateStorageBucket, getAdminClient, getSupabaseEnv } from './server/supabase.ts';
import { seedOfficialReferenceDataIfEmpty } from './server/referenceSeed.ts';

async function startServer() {
  // Fail fast in production: OTP codes must be verifiable across restarts
  // and instances, which needs a stable configured HMAC secret.
  if (process.env.NODE_ENV === 'production' && !(process.env.OTP_HMAC_SECRET || '').trim()) {
    throw new Error('OTP_HMAC_SECRET is required in production. Set it in the environment.');
  }
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);

  // Parse JSON everywhere except Paddle webhook which verifies raw body
  app.use((req, res, next) => {
    if (req.path === '/api/webhooks/paddle') return next();
    return express.json({ limit: '4mb' })(req, res, next);
  });

  // Mount API routes
  app.use('/api', createApiRouter());

  if (!isProd) {
    const disableHmr = process.env.DISABLE_HMR === 'true';

    // When HMR is disabled (DISABLE_HMR=true), Vite 8 still injects /@vite/client
    // which attempts to open a WebSocket on port 24678 and throws "WebSocket closed without opened.".
    // Serve a clean WebSocket-free shim with the exact 5 exports required by Vite dev modules.
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      // Real 404, not a soft-404: unknown URLs must not return the home
      // shell with a 200. Known SPA routes still get the shell (200) so
      // the client router renders them; unknown paths get the same shell
      // with a 404 status, so the client NotFoundPage renders and
      // crawlers see a genuine 404.
      if (isKnownSpaRoute(req.path)) {
        res.sendFile(path.join(distDir, 'index.html'));
      } else {
        // Branded 404 (Round 29): the generated dist/404.html carries the
        // "Page not found" copy with noindex and no home-page meta. The
        // home shell used to be sent here with a 404 status, so crawlers
        // saw a 404 titled and bodied as the home page. Fall back to the
        // shell only when a build has not generated 404.html yet.
        const notFoundFile = path.join(distDir, '404.html');
        res.status(404).sendFile(fs.existsSync(notFoundFile) ? notFoundFile : path.join(distDir, 'index.html'));
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SolarOps AU server listening on http://0.0.0.0:${PORT}`);

    // Idempotently ensure official AU reference tables & private storage bucket exist
    // (NEVER creates fake companies, users, customers, or jobs)
    if (getSupabaseEnv().isConfigured) {
      void (async () => {
        try {
          const admin = getAdminClient();
          await Promise.all([
            seedOfficialReferenceDataIfEmpty(admin),
            ensurePrivateStorageBucket(),
          ]);
        } catch {
          // Schema may not be migrated yet; handled gracefully by setup endpoints
        }
      })();
    }
  });
}

startServer();
