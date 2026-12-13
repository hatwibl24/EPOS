import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import healthHandler from './api/health.ts';
import authSessionHandler from './api/auth/session.ts';
import maChatHandler from './api/ai/ma-chat.ts';
import managerWorkspaceHandler from './api/manager/workspace.ts';
import managerProfileHandler from './api/manager/profile.ts';
import managerOnboardingHandler from './api/manager/onboarding.ts';
import managerPinHandler from './api/manager/pin.ts';
import managerBusinessesHandler from './api/manager/businesses.ts';
import managerStoresHandler from './api/manager/businesses/[businessId]/stores.ts';
import managerBranchesHandler from './api/manager/businesses/[businessId]/stores/[storeId]/branches.ts';
import managerAccountHandler from './api/manager/account/[action].ts';
import terminalHandler from './api/terminal/[action].ts';
import { applySecurityHeaders } from './api/_lib/httpSecurity.ts';

dotenv.config({ path: '.env.local' });
dotenv.config();

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!req.path.startsWith('/api/')) {
        next(err);
        return;
      }
      applySecurityHeaders(res);
      const errType =
        typeof err === 'object' && err !== null && 'type' in err
          ? String((err as { type?: unknown }).type)
          : '';
      if (errType === 'entity.too.large') {
        res.status(413).json({
          ok: false,
          code: 'PAYLOAD_TOO_LARGE',
          error: 'Request body exceeds the maximum allowed size.',
        });
        return;
      }
      if (err instanceof SyntaxError || errType === 'entity.parse.failed') {
        res.status(400).json({
          ok: false,
          code: 'INVALID_JSON',
          error: 'Request body must be valid JSON.',
        });
        return;
      }
      console.error('[server] Unhandled API middleware error');
      res.status(500).json({
        ok: false,
        code: 'INTERNAL_ERROR',
        error: 'An unexpected server error occurred.',
      });
    }
  );

  app.all('/api/health', (req, res) => {
    void healthHandler(req, res);
  });

  app.all('/api/auth/session', (req, res) => {
    void authSessionHandler(req, res);
  });

  app.all('/api/manager/workspace', (req, res) => {
    void managerWorkspaceHandler(req, res);
  });

  app.all('/api/manager/profile', (req, res) => {
    void managerProfileHandler(req, res);
  });

  app.all('/api/manager/onboarding', (req, res) => {
    void managerOnboardingHandler(req, res);
  });

  app.all('/api/manager/pin', (req, res) => {
    void managerPinHandler(req, res);
  });

  app.all('/api/manager/businesses/:businessId/stores/:storeId/branches', (req, res) => {
    void managerBranchesHandler(req, res);
  });

  app.all('/api/manager/businesses/:businessId/stores', (req, res) => {
    void managerStoresHandler(req, res);
  });

  app.all('/api/manager/businesses', (req, res) => {
    void managerBusinessesHandler(req, res);
  });

  app.all('/api/manager/account/:action', (req, res) => {
    void managerAccountHandler(req, res);
  });

  app.all('/api/terminal/:action', (req, res) => {
    void terminalHandler(req, res);
  });

  app.all('/api/ai/ma-chat', (req, res) => {
    void maChatHandler(req, res);
  });

  app.all('/api/*', (_req, res) => {
    applySecurityHeaders(res);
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
