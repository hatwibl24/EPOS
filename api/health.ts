import {
  enforceApiSecurity,
  type ApiRequest,
  type ApiResponse,
} from './_lib/httpSecurity.ts';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const security = enforceApiSecurity(req, res, {
    allowedMethods: ['GET', 'OPTIONS'],
  });
  if (security.handled) {
    return;
  }

  res.status(200).json({
    ok: true,
    status: 'ok',
    aiStatus: 'disabled',
  });
}
