import express from 'express';
import { createApiRouter } from '../server/routes.ts';

// Vercel serverless entrypoint for the SolarOps AU API.
// The Express app is mounted at /api (same as server.ts) and Vercel
// rewrites /api/* to this function; the Vite SPA is served statically
// from dist/ by Vercel. No server is started here — Vercel invokes the
// exported app per request.
const app = express();

app.set('trust proxy', 1);

app.use((req, res, next) => {
  if (req.path === '/api/webhooks/paddle') return next();
  return express.json({ limit: '4mb' })(req, res, next);
});

app.use('/api', createApiRouter());

export default app;
