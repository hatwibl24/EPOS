interface ApiRequest {
  method?: string;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

function getConfiguredApiKey(): string | null {
  const candidates = [
    process.env.GEMINI_API_KEY?.trim(),
    process.env.GOOGLE_API_KEY?.trim(),
  ];
  for (const key of candidates) {
    if (key && key !== 'MY_GEMINI_API_KEY') {
      return key;
    }
  }
  return null;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const allowedOrigin = process.env.CORS_ORIGIN?.trim() || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const primaryModel =
    process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';

  res.status(200).json({
    ok: true,
    aiConfigured: Boolean(getConfiguredApiKey()),
    model: primaryModel,
  });
}
