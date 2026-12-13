import { withApiHandler } from '../_lib/errors.ts';
import type { ApiRequest, ApiResponse } from '../_lib/httpSecurity.ts';
import { createManagerPinService } from '../_lib/managerPinService.ts';
import { requireAuthenticatedManager } from '../_lib/supabaseAuth.ts';
import { readJsonBody } from '../_lib/validation.ts';

const managerPinService = createManagerPinService();

export default withApiHandler(
  {
    allowedMethods: ['GET', 'PUT', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  },
  async (req: ApiRequest, res: ApiResponse) => {
    const identity = await requireAuthenticatedManager(req);

    if (req.method === 'GET') {
      const status = await managerPinService.getPinStatus(identity);
      res.status(200).json({
        ok: true,
        ...status,
      });
      return;
    }

    const body = readJsonBody(req);

    if (req.method === 'PUT') {
      const result = await managerPinService.setPin(identity, body);
      res.status(200).json({
        ok: true,
        ...result,
      });
      return;
    }

    const result = await managerPinService.verifyPin(identity, body);
    res.status(200).json({
      ok: true,
      ...result,
    });
  }
);
