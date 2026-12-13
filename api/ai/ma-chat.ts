import { GoogleGenAI, Type } from '@google/genai';
import { ApiError, withApiHandler } from '../_lib/errors.ts';
import { enforceRateLimit } from '../_lib/slice2Service.ts';
import { requireAuthenticatedManager, type AuthRequest } from '../_lib/supabaseAuth.ts';
import { readJsonBody, requirePlainObject } from '../_lib/validation.ts';
import type { FunctionDeclaration } from '@google/genai';
import { type ApiRequest, type ApiResponse } from '../_lib/httpSecurity.ts';

/**
 * Sensitive key fragments that must never be forwarded to AI providers.
 * Keys are normalized by lowercasing and removing separators before matching.
 */
const SENSITIVE_KEY_PATTERNS = [
  'pin',
  'pinhash',
  'pinsalt',
  'password',
  'passwd',
  'passcode',
  'secret',
  'token',
  'apikey',
  'authorization',
  'authheader',
  'cookie',
  'setcookie',
  'credential',
  'privatekey',
  'clientsecret',
  'sessionid',
  'sessionkey',
  'otp',
  'verificationcode',
  'recoverycode',
  'blindindex',
] as const;

const EXACT_SENSITIVE_KEYS = new Set<string>([
  'pin',
  'pins',
  'auth',
  'jwt',
  'key',
  'salt',
  'hash',
  'cvv',
  'cvc',
  'ssn',
]);

const MAX_SANITIZE_DEPTH = 12;

export function isSensitiveFieldName(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!normalized) return false;
  if (EXACT_SENSITIVE_KEYS.has(normalized)) return true;
  if (
    normalized.startsWith('pin') &&
    (normalized === 'pin' ||
      normalized === 'pincode' ||
      normalized === 'pinhash' ||
      normalized === 'pinsalt' ||
      normalized === 'pinnumber' ||
      normalized === 'pinattempt' ||
      normalized === 'pinattempts' ||
      normalized === 'pinlockeduntil')
  ) {
    return true;
  }
  if (normalized.endsWith('pin') && normalized !== 'spin') {
    return true;
  }
  return SENSITIVE_KEY_PATTERNS.some(
    (pattern) => pattern !== 'pin' && normalized.includes(pattern)
  );
}

/**
 * Redacts common credential, token, and explicit PIN patterns embedded in free text.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\bAIza[0-9A-Za-z\-_]{20,}\b/g, '[REDACTED_API_KEY]')
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
      '[REDACTED_TOKEN]'
    )
    .replace(
      /\b(pin(?:\s*code|\s*number)?|passcode|password|passwd|otp|verification\s*code)(?:\s*[:=#]\s*|\s+-\s+)["']?[^\s"',;}{]{3,32}["']?/gi,
      '$1: [REDACTED]'
    )
    .replace(
      /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|token|secret|authorization|cookie)\s*[:=]\s*["']?[^\s"',;}{]{4,}["']?/gi,
      '$1: [REDACTED]'
    );
}

/**
 * Recursively strips sensitive keys and redacts credential-like strings before
 * structured context is ever serialized for an AI request.
 */
export function sanitizeAiPayload(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): unknown {
  if (value === null || value === undefined) return value;
  if (depth > MAX_SANITIZE_DEPTH) return '[TRUNCATED]';

  if (typeof value === 'string') {
    return redactSensitiveText(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[CIRCULAR]';
    seen.add(value);
    return value.map((item) => sanitizeAiPayload(item, depth + 1, seen));
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return '[CIRCULAR]';
    seen.add(value);
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>
    )) {
      if (isSensitiveFieldName(key)) {
        continue;
      }
      cleaned[key] = sanitizeAiPayload(entry, depth + 1, seen);
    }
    return cleaned;
  }

  return undefined;
}

/**
 * Sanitized tool declarations preserved for future authenticated backend use.
 * Staff PINs and authentication credentials are intentionally excluded from all
 * AI tool schemas; raw `contents` passthrough has also been removed.
 */
export const managerTools: FunctionDeclaration[] = [
  {
    name: 'add_worker',
    description:
      'Request creating a new cashier worker profile without setting a PIN. Worker PINs and credentials must be configured directly by an authorized manager outside the AI assistant.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fullName: {
          type: Type.STRING,
          description: 'Full name of the worker, e.g. Grace Akello.',
        },
        role: {
          type: Type.STRING,
          description: 'Always "Cashier".',
        },
        storeName: {
          type: Type.STRING,
          description:
            'Optional store name if the manager owns multiple stores.',
        },
      },
      required: ['fullName'],
    },
  },
  {
    name: 'update_worker_status',
    description: 'Suspend or reactivate an existing worker account in a store.',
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
          description:
            'Category like Pantry, Beverages, Dairy, Bakery, Household, Personal Care, or General.',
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
    description: 'Add more stock units to an existing product in a store.',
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
    description: 'Set or update the daily revenue target for a store.',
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
      'Request promoting an existing worker as Assistant Manager without touching credentials or PINs. PIN setup and resets must be handled directly by an authorized manager outside the AI assistant.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        personName: {
          type: Type.STRING,
          description:
            'Name of the existing worker to assign as Assistant Manager.',
        },
        contact: {
          type: Type.STRING,
          description: 'Optional business email or phone number.',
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

// Staff are managed in the database (Team settings), not by the assistant.
const ASSISTANT_TOOLS = managerTools.filter(
  (t) => t.name !== 'add_worker' && t.name !== 'assign_assistant_manager'
);

const MAX_CONTEXT_CHARS = 60_000;
const MAX_HISTORY = 20;
const MAX_MESSAGE_CHARS = 2_000;

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? redactSensitiveText(value).slice(0, max) : '';
}

/**
 * AI Management Assistant (Gemini, server-side key).
 * - Signed-in, email-verified managers only (Supabase token checked server-side).
 * - 30 messages per manager per 10 minutes.
 * - Store context is sanitized (PINs, hashes, tokens, passwords removed) and capped.
 * - The model only *proposes* actions; the app runs them with the manager's own
 *   permissions. Staff changes are left to Team settings.
 */
export default withApiHandler(
  {
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  },
  async (req: ApiRequest, res: ApiResponse) => {
    const manager = await requireAuthenticatedManager(req as AuthRequest);
    await enforceRateLimit(`ai:chat:${manager.id}`, 30, 600);

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ApiError(
        503,
        'AI_NOT_CONFIGURED',
        'The AI assistant is not set up yet: add GEMINI_API_KEY in Vercel and redeploy.'
      );
    }

    const body = requirePlainObject(readJsonBody(req, { maxBytes: 600_000 }));
    const message = cleanText(body.message, MAX_MESSAGE_CHARS).trim();
    if (!message) throw new ApiError(400, 'VALIDATION_ERROR', 'Type a message for the assistant.');

    const managerName = cleanText(body.managerName, 120) || 'Manager';
    const history = (Array.isArray(body.history) ? body.history : [])
      .slice(-MAX_HISTORY)
      .map((h) => {
        const item = (h ?? {}) as { role?: unknown; text?: unknown };
        const role = item.role === 'model' ? 'model' : 'user';
        return { role, parts: [{ text: cleanText(item.text, MAX_MESSAGE_CHARS) }] };
      })
      .filter((h) => h.parts[0].text.length > 0);

    let context = '';
    try {
      context = JSON.stringify(sanitizeAiPayload(body.storeContext ?? {}));
    } catch {
      context = '{}';
    }
    if (context.length > MAX_CONTEXT_CHARS) context = `${context.slice(0, MAX_CONTEXT_CHARS)}…[truncated]`;

    const systemInstruction = [
      `You are EPOS, the AI management assistant for ${managerName}, who runs retail shops in Uganda.`,
      'Answer briefly and practically, with numbers from the store data. Use the store currency.',
      'When the manager asks you to change something you have a tool for, call the tool; otherwise explain how to do it in the app.',
      'Never ask for or reveal PINs, passwords or codes. Adding staff or changing staff PINs is done in Team settings, not by you.',
      `Today is ${new Date().toISOString().slice(0, 10)}.`,
      'STORE DATA (JSON):',
      context,
    ].join('\n');

    let response;
    try {
      const ai = new GoogleGenAI({ apiKey });
      response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL?.trim() || 'gemini-flash-latest',
        contents: [...history, { role: 'user', parts: [{ text: message }] }],
        config: {
          systemInstruction,
          temperature: 0.3,
          tools: [{ functionDeclarations: ASSISTANT_TOOLS }],
        },
      });
    } catch (error) {
      const status = (error as { status?: number })?.status ?? 0;
      if (status === 429) {
        throw new ApiError(429, 'AI_BUSY', 'The AI is busy right now. Try again in a minute.');
      }
      if (status === 400 || status === 403 || status === 404) {
        throw new ApiError(503, 'AI_CONFIG_ERROR', 'The AI key or model name is not valid. Check GEMINI_API_KEY / GEMINI_MODEL in Vercel.');
      }
      throw new ApiError(503, 'AI_UNAVAILABLE', 'The AI assistant could not answer right now. Try again shortly.');
    }

    const allowedNames = new Set(ASSISTANT_TOOLS.map((t) => t.name));
    const functionCalls = (response.functionCalls ?? [])
      .filter((fc) => fc?.name && allowedNames.has(fc.name))
      .map((fc) => ({ name: fc.name as string, args: (sanitizeAiPayload(fc.args ?? {}) ?? {}) as Record<string, unknown> }));
    const reply = redactSensitiveText((response.text ?? '').trim());

    res.status(200).json({
      ok: true,
      type: functionCalls.length > 0 ? 'tool_calls' : 'message',
      ...(functionCalls.length > 0 ? { functionCalls } : {}),
      reply,
    });
  }
);
