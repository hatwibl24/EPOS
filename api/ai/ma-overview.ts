import { GoogleGenAI, Type } from '@google/genai';
import type {
  GenerateContentParameters,
  GenerateContentResponse,
} from '@google/genai';

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

interface StoreMetricSnapshot {
  storeName: string;
  location: string;
  currency: string;
  todayRevenue: number;
  allTimeRevenue: number;
  estimatedProfit: number;
  marginPercent: number;
  dailyTarget: number;
  targetAttainmentPercent: number;
  todaySalesCount: number;
  avgBasket: number;
  cashToday: number;
  momoToday: number;
  lowStockCount: number;
  outOfStockCount: number;
  lowStockItems: string[];
  activeWorkersCount: number;
  topWorkers: Array<{ name: string; revenue: number; salesCount: number }>;
  topItems: Array<{ name: string; quantity: number; revenue: number }>;
  assistantManagerName: string | null;
}

interface MaAnalysisRequestBody {
  managerName?: string;
  question?: string;
  stores?: StoreMetricSnapshot[];
}

const PRIMARY_GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODELS = Array.from(
  new Set([
    PRIMARY_GEMINI_MODEL,
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
    'gemini-2.5-flash',
  ])
);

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

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isModelUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('404') ||
    lower.includes('not_found') ||
    lower.includes('not found') ||
    lower.includes('is not supported for') ||
    lower.includes('invalid model') ||
    lower.includes('unknown model')
  );
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout')
  );
}

async function generateWithModelFallback(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>
): Promise<GenerateContentResponse> {
  let lastError: unknown = null;

  for (const model of FALLBACK_GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await ai.models.generateContent({
          ...params,
          model,
        });
      } catch (err) {
        lastError = err;
        if (isModelUnavailableError(err)) {
          break;
        }
        if (isTransientError(err)) {
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 400));
            continue;
          }
          break;
        }
        throw err;
      }
    }
  }

  throw lastError ?? new Error('Failed to generate response from Gemini.');
}

function formatGeminiError(
  err: unknown,
  fallbackMessage: string
): { status: number; error: string } {
  const message = err instanceof Error ? err.message : fallbackMessage;
  const lower = message.toLowerCase();

  if (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return {
      status: 403,
      error:
        'Gemini API key was rejected. Check GEMINI_API_KEY in your Vercel environment variables or .env file.',
    };
  }
  if (lower.includes('429') || lower.includes('resource_exhausted')) {
    return {
      status: 429,
      error: 'Gemini API rate limit reached. Please try again shortly.',
    };
  }
  return { status: 500, error: message };
}

function parseRequestBody(req: ApiRequest): Record<string, unknown> {
  const raw = req.body;
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (Buffer.isBuffer(raw)) {
    try {
      return JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object') {
    return raw as Record<string, unknown>;
  }
  return {};
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const allowedOrigin = process.env.CORS_ORIGIN?.trim() || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const body = parseRequestBody(req) as MaAnalysisRequestBody;
  const stores = Array.isArray(body.stores) ? body.stores : [];

  if (stores.length === 0) {
    res.status(400).json({ error: 'No store data provided for analysis.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(400).json({
      error:
        'Gemini API key is not configured. Add GEMINI_API_KEY in Vercel Environment Variables or your .env file.',
    });
    return;
  }

  const question =
    typeof body.question === 'string' && body.question.trim().length > 0
      ? body.question.trim()
      : 'Provide a concise executive Management & Analysis overview comparing all stores, target progress, stock risks, and practical next actions.';

  const promptText = [
    `Manager: ${body.managerName || 'Store Manager'}`,
    `Request: ${question}`,
    '',
    'Live Store Metrics JSON:',
    JSON.stringify(stores, null, 2),
  ].join('\n');

  try {
    const response = await generateWithModelFallback(ai, {
      contents: promptText,
      config: {
        systemInstruction:
          'You are a concise, practical retail business analyst assisting a shop manager. Use the exact numbers, store names, currencies, targets, staff names, and low-stock items from the provided JSON. Avoid generic fluff and keep insights crisp, specific, and actionable.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: {
              type: Type.STRING,
              description:
                'A clear 2-3 sentence summary directly answering the request using actual store numbers and target progress.',
            },
            storeInsights: {
              type: Type.ARRAY,
              description: 'Per-store assessment and recommendation.',
              items: {
                type: Type.OBJECT,
                properties: {
                  storeName: { type: Type.STRING },
                  status: {
                    type: Type.STRING,
                    description:
                      'Short status label such as Ahead of Target, On Track, Needs Attention, or Low Stock Risk.',
                  },
                  recommendation: { type: Type.STRING },
                },
              },
            },
            priorityActions: {
              type: Type.ARRAY,
              description:
                '3 to 4 concrete next actions across targets, restocking, margins, or staff.',
              items: { type: Type.STRING },
            },
            riskAlerts: {
              type: Type.ARRAY,
              description:
                'Immediate inventory, target gap, or operational risks noticed in the data.',
              items: { type: Type.STRING },
            },
          },
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({
        error: 'Received an empty response from Gemini. Please try again.',
      });
      return;
    }

    const parsed = JSON.parse(rawText);
    res.status(200).json(parsed);
  } catch (err) {
    const formatted = formatGeminiError(
      err,
      'Failed to generate AI overview.'
    );
    res.status(formatted.status).json({ error: formatted.error });
  }
}
