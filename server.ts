import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import type { FunctionDeclaration, GenerateContentParameters, GenerateContentResponse } from '@google/genai';

dotenv.config({ path: '.env.local' });
dotenv.config();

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

function formatGeminiError(err: unknown, fallbackMessage: string): {
  status: number;
  error: string;
} {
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
        'Gemini API key was rejected. Check GEMINI_API_KEY in your .env file or server environment variables.',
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const allowedOrigin = process.env.CORS_ORIGIN?.trim() || '*';
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(getConfiguredApiKey()),
      model: PRIMARY_GEMINI_MODEL,
    });
  });

  app.post('/api/ai/ma-overview', async (req, res) => {
    const body = (req.body ?? {}) as MaAnalysisRequestBody;
    const stores = Array.isArray(body.stores) ? body.stores : [];

    if (stores.length === 0) {
      res.status(400).json({ error: 'No store data provided for analysis.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        error:
          'Gemini API key is not configured. Set GEMINI_API_KEY in your .env file or server environment variables.',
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
      res.json(parsed);
    } catch (err) {
      const formatted = formatGeminiError(
        err,
        'Failed to generate AI overview.'
      );
      res.status(formatted.status).json({ error: formatted.error });
    }
  });

  const managerTools: FunctionDeclaration[] = [
    {
      name: 'add_worker',
      description:
        'Add a new cashier or supervisor worker to a store. Use when the manager asks to add, hire, or register a new staff member.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          fullName: {
            type: Type.STRING,
            description: 'Full name of the worker, e.g. Grace Akello.',
          },
          role: {
            type: Type.STRING,
            description: 'Either "Cashier" or "Supervisor". Default is Cashier.',
          },
          pin: {
            type: Type.STRING,
            description:
              'Exactly 4 digits for signing in (e.g. "4567"). If the manager did not give a PIN, pick a clean unused 4-digit PIN.',
          },
          storeName: {
            type: Type.STRING,
            description:
              'Optional store name if the manager owns multiple stores.',
          },
        },
        required: ['fullName', 'pin'],
      },
    },
    {
      name: 'update_worker_status',
      description:
        'Suspend or reactivate an existing worker account in a store.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          workerName: {
            type: Type.STRING,
            description: 'Name of the existing worker.',
          },
          status: {
            type: Type.STRING,
            description: 'Either "Active" or "Suspended".',
          },
          storeName: {
            type: Type.STRING,
            description: 'Optional store name.',
          },
        },
        required: ['workerName', 'status'],
      },
    },
    {
      name: 'add_product',
      description:
        'Add a new product item into store inventory with prices and starting stock.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Product name, e.g. Sugar (1kg).',
          },
          category: {
            type: Type.STRING,
            description: 'Category like Pantry, Beverages, Dairy, Bakery, Household, Personal Care, or General.',
          },
          costPrice: {
            type: Type.NUMBER,
            description: 'Buying/cost price per unit.',
          },
          sellingPrice: {
            type: Type.NUMBER,
            description: 'Selling price per unit.',
          },
          initialStock: {
            type: Type.NUMBER,
            description: 'Starting stock quantity in the store.',
          },
          lowStockThreshold: {
            type: Type.NUMBER,
            description: 'Optional alert level (default 10).',
          },
          storeName: {
            type: Type.STRING,
            description: 'Optional store name.',
          },
        },
        required: ['name', 'costPrice', 'sellingPrice', 'initialStock'],
      },
    },
    {
      name: 'restock_product',
      description:
        'Add more stock units to an existing product in a store.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          productName: {
            type: Type.STRING,
            description: 'Name of the existing product.',
          },
          quantityToAdd: {
            type: Type.NUMBER,
            description: 'Number of units to add to current stock.',
          },
          storeName: {
            type: Type.STRING,
            description: 'Optional store name.',
          },
        },
        required: ['productName', 'quantityToAdd'],
      },
    },
    {
      name: 'update_product_price',
      description:
        'Change the selling price or cost price of an existing product.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          productName: {
            type: Type.STRING,
            description: 'Name of the existing product.',
          },
          sellingPrice: {
            type: Type.NUMBER,
            description: 'New selling price per unit.',
          },
          costPrice: {
            type: Type.NUMBER,
            description: 'Optional new cost price per unit.',
          },
        },
        required: ['productName'],
      },
    },
    {
      name: 'set_store_target',
      description:
        'Set or update the daily revenue target for a store.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          dailyTarget: {
            type: Type.NUMBER,
            description: 'Daily sales target amount in the store currency.',
          },
          storeName: {
            type: Type.STRING,
            description: 'Optional store name.',
          },
        },
        required: ['dailyTarget'],
      },
    },
    {
      name: 'assign_assistant_manager',
      description:
        'Promote an existing worker or assign a person as the Assistant Manager for a store.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          personName: {
            type: Type.STRING,
            description: 'Name of the worker or person to make Assistant Manager.',
          },
          contact: {
            type: Type.STRING,
            description: 'Optional email or phone number for sign in.',
          },
          pin: {
            type: Type.STRING,
            description: 'Optional 4-digit PIN (defaults to worker PIN if existing worker).',
          },
          storeName: {
            type: Type.STRING,
            description: 'Optional store name.',
          },
        },
        required: ['personName'],
      },
    },
    {
      name: 'run_books_audit',
      description:
        'Balance the books and run a full daily & inventory audit for one store or all stores: verifies every receipt, calculates cash to count in the drawer, mobile money totals, profit, unlisted items sold, and low/out-of-stock issues.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          storeName: {
            type: Type.STRING,
            description: 'Optional store name. Omit to audit all owned stores.',
          },
        },
      },
    },
  ];

  app.post('/api/ai/ma-chat', async (req, res) => {
    const body = (req.body ?? {}) as {
      managerName?: string;
      message?: string;
      history?: Array<{ role: 'user' | 'model'; text: string }>;
      contents?: unknown[];
      storeContext?: unknown;
    };

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        error:
          'Gemini API key is not configured. Set GEMINI_API_KEY in your .env file or server environment variables.',
      });
      return;
    }

    let requestContents: unknown[] = [];

    if (Array.isArray(body.contents) && body.contents.length > 0) {
      requestContents = body.contents;
    } else {
      const userMessage =
        typeof body.message === 'string' ? body.message.trim() : '';
      if (!userMessage) {
        res.status(400).json({ error: 'Please enter a message.' });
        return;
      }

      const historyItems = Array.isArray(body.history)
        ? body.history
            .filter(
              (m) =>
                (m.role === 'user' || m.role === 'model') &&
                typeof m.text === 'string' &&
                m.text.trim().length > 0
            )
            .slice(-16)
            .map((m) => ({
              role: m.role,
              parts: [{ text: m.text }],
            }))
        : [];

      requestContents = [
        ...historyItems,
        { role: 'user', parts: [{ text: userMessage }] },
      ];
    }

    const systemInstruction = [
      `You are a friendly, smart shop assistant helping ${
        body.managerName || 'the manager'
      } run their business.`,
      '',
      'LANGUAGE & STYLE RULES (VERY IMPORTANT):',
      '- Write in very simple, everyday plain English that any shop owner immediately understands.',
      '- Do NOT dump long walls of text or complicated business words like "SKU velocity", "margin compression", or "attainment ratio". Say simple things like "profit made", "items running low", "money in cash drawer", or "daily goal".',
      '- Keep every reply short, clear, and easy to read in 5-10 seconds. Break info into short lines with clean "-" dashes if listing items.',
      '- NEVER put raw asterisks or stars like ** or * in your text. Write plain clean sentences and headings.',
      '- Adapt naturally to 1 store vs multiple stores—never mention other stores if the manager only owns 1 store.',
      '',
      'DOING REAL TASKS:',
      '- You CAN actually make changes in the shop when asked! Use your tools immediately whenever the manager asks you to:',
      '  * add a new worker / cashier / supervisor (add_worker)',
      '  * suspend or activate a worker (update_worker_status)',
      '  * add or fill in a new product (add_product)',
      '  * restock an existing item (restock_product)',
      '  * change product prices (update_product_price)',
      '  * set a daily sales target (set_store_target)',
      '  * pick an assistant manager (assign_assistant_manager)',
      '  * balance books, check cash drawer, or audit the shop (run_books_audit)',
      '- After calling a tool, confirm clearly in 1-2 simple sentences what you did with the exact details.',
      '',
      'LIVE BUSINESS DATA (JSON):',
      JSON.stringify(body.storeContext ?? {}),
    ].join('\n');

    try {
      const response = await generateWithModelFallback(ai, {
        contents: requestContents as GenerateContentParameters['contents'],
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: managerTools }],
        },
      });

      const functionCalls = response.functionCalls;
      if (functionCalls && functionCalls.length > 0) {
        res.json({
          type: 'tool_calls',
          functionCalls,
          modelContent: response.candidates?.[0]?.content ?? null,
        });
        return;
      }

      const reply = (response.text ?? '').trim();
      if (!reply) {
        res.status(502).json({
          error: 'Received an empty response from Gemini. Please try again.',
        });
        return;
      }

      res.json({ type: 'message', reply });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Failed to reach AI advisor.');
      res.status(formatted.status).json({ error: formatted.error });
    }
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
