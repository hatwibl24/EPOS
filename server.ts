import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import healthHandler from './api/health.ts';
import maChatHandler from './api/ai/ma-chat.ts';
import maOverviewHandler from './api/ai/ma-overview.ts';

dotenv.config({ path: '.env.local' });
dotenv.config();

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.all('/api/health', (req, res) => {
    void healthHandler(req, res);
  });

  app.all('/api/ai/ma-overview', (req, res) => {
    void maOverviewHandler(req, res);
  });

  app.all('/api/ai/ma-chat', (req, res) => {
    void maChatHandler(req, res);
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProdMode =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start';

  let servedWithVite = false;
  if (!isProdMode) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      servedWithVite = true;
    } catch {
      servedWithVite = false;
    }
  }

  if (!servedWithVite) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res
          .status(404)
          .send('Build output not found. Run "npm run build" before starting.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

startServer();
