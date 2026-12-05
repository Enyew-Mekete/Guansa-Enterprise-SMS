import express from 'express';
import {dbContextMiddleware} from './middleware/dbContext.ts';
import {apiRouter} from './routes/index.ts';

/**
 * Express app that serves ONLY the /api routes.
 * Used by the Vercel serverless function (api/index.js).
 * (Local dev/prod still uses ../server.ts, which also serves the frontend.)
 */
export function createApiApp() {
  const app = express();
  app.set('etag', false);
  app.use(express.json({limit: '4mb'}));
  app.use(express.urlencoded({extended: true, limit: '4mb'}));

  app.use('/api', dbContextMiddleware, apiRouter);
  app.use('/api', (_req, res) => res.status(404).json({error: 'Not found'}));
  return app;
}
