import type {NextFunction, Request, Response} from 'express';
import {
  commitRequestContext,
  DatabaseUnavailableError,
  ensureDbInitialized,
  runWithDbRequest,
} from '../db/store.ts';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function dbContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Prevent browser, CDN, and service-worker caching of live ERP API responses.
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');

  if (req.path === '/health') {
    void ensureDbInitialized()
      .catch(() => undefined)
      .finally(() => next());
    return;
  }

  const writable = MUTATING_METHODS.has(req.method.toUpperCase());

  void runWithDbRequest({writable}, (ctx) => {
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      res.once('finish', done);
      res.once('close', done);
      res.once('error', done);

      const origJson = res.json.bind(res);
      const origSend = res.send.bind(res);
      let responseStarted = false;

      res.json = ((body?: unknown): Response => {
        if (responseStarted) {
          return origJson(body);
        }
        responseStarted = true;

        if (!ctx.dirty || ctx.committed || res.statusCode >= 500) {
          return origJson(body);
        }

        commitRequestContext(ctx)
          .then(() => {
            if (!res.headersSent) {
              origJson(body);
            } else {
              done();
            }
          })
          .catch((err) => {
            console.error('[DB] Commit failed before JSON response:', err);
            if (!res.headersSent) {
              res.status(500);
              origJson({error: 'Database persistence failed. Please retry.'});
            } else {
              done();
            }
          });
        return res;
      }) as Response['json'];

      res.send = ((body?: unknown): Response => {
        if (responseStarted) {
          return origSend(body);
        }
        responseStarted = true;

        if (!ctx.dirty || ctx.committed || res.statusCode >= 500) {
          return origSend(body);
        }

        commitRequestContext(ctx)
          .then(() => {
            if (!res.headersSent) {
              origSend(body);
            } else {
              done();
            }
          })
          .catch((err) => {
            console.error('[DB] Commit failed before response send:', err);
            if (!res.headersSent) {
              res.status(500);
              origJson({error: 'Database persistence failed. Please retry.'});
            } else {
              done();
            }
          });
        return res;
      }) as Response['send'];

      next();
    });
  }).catch((err: unknown) => {
    if (res.headersSent) return;
    if (err instanceof DatabaseUnavailableError) {
      res.status(503).json({error: err.message});
      return;
    }
    console.error('[API] Database request initialization error:', err);
    res.status(500).json({error: 'Database connection error'});
  });
}
