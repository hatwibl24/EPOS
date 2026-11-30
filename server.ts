import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';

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

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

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
          'Gemini API key is not configured. Check GEMINI_API_KEY in Settings > Secrets.',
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
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
      const message =
        err instanceof Error ? err.message : 'Failed to generate AI overview.';
      const status =
        message.includes('403') || message.includes('PERMISSION_DENIED')
          ? 403
          : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : 500;
      res.status(status).json({
        error:
          status === 403
            ? 'Gemini API permission denied. Please verify GEMINI_API_KEY in Settings > Secrets.'
            : status === 429
            ? 'Gemini API rate limit reached. Please try again shortly.'
            : message,
      });
    }
  });

  app.post('/api/ai/ma-chat', async (req, res) => {
    const body = (req.body ?? {}) as {
      managerName?: string;
      message?: string;
      history?: Array<{ role: 'user' | 'model'; text: string }>;
      storeContext?: unknown;
    };

    const userMessage =
      typeof body.message === 'string' ? body.message.trim() : '';
    if (!userMessage) {
      res.status(400).json({ error: 'Please enter a message.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        error:
          'Gemini API key is not configured. Check GEMINI_API_KEY in Settings > Secrets.',
      });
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

    const systemInstruction = [
      `You are the Management & Analysis AI advisor inside a Point of Sale system helping ${
        body.managerName || 'the manager'
      }.`,
      'You have complete visibility into the manager’s live business data below (stores, branches, daily targets, full product inventory with cost/selling prices and stock levels, staff/workers, assistant managers, and sales/receipts).',
      'Give direct, practical, specific answers grounded strictly in the actual store numbers, product names, worker names, and targets in the data.',
      'Adapt naturally whether the manager runs 1 store or multiple stores—never assume multiple stores if only 1 store is present.',
      'Keep responses concise, easy to scan (short paragraphs or crisp bullet points), and actionable.',
      '',
      'LIVE BUSINESS DATA (JSON):',
      JSON.stringify(body.storeContext ?? {}),
    ].join('\n');

    try {
      const chat = ai.chats.create({
        model: 'gemini-4-hydrogen',
        config: {
          systemInstruction,
        },
        history: historyItems,
      });

      const response = await chat.sendMessage({ message: userMessage });
      const reply = (response.text ?? '').trim();

      if (!reply) {
        res.status(502).json({
          error: 'Received an empty response from Gemini. Please try again.',
        });
        return;
      }

      res.json({ reply });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to reach AI advisor.';
      const status =
        message.includes('403') || message.includes('PERMISSION_DENIED')
          ? 403
          : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : 500;
      res.status(status).json({
        error:
          status === 403
            ? 'Gemini API permission denied. Please verify GEMINI_API_KEY in Settings > Secrets.'
            : status === 429
            ? 'Gemini API rate limit reached. Please try again shortly.'
            : message,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

startServer();
