import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {createServer as createViteServer} from 'vite';
import {flushPostgresWrites, initDb} from './server/db/store.ts';
import {dbContextMiddleware} from './server/middleware/dbContext.ts';
import {apiRouter} from './server/routes/index.ts';

async function startServer() {
  const app = express();
  app.set('etag', false);
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({limit: '15mb'}));
  app.use(express.urlencoded({extended: true, limit: '15mb'}));

  // Initialize PostgreSQL (or local dev store) on boot
  await initDb();

  // API Routes (request-scoped PostgreSQL snapshot + serialized transactional commits)
  app.use('/api', dbContextMiddleware, apiRouter);

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    if (!enableHmr) {
      process.env.DISABLE_HMR = 'true';
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: enableHmr,
        ws: {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Guansa Ma'ed Server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = async () => {
    await flushPostgresWrites();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
