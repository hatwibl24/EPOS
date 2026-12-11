import { Type } from '@google/genai';
import type { FunctionDeclaration } from '@google/genai';
import {
  enforceApiSecurity,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/httpSecurity.ts';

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

const AI_DISABLED_MESSAGE =
  'AI Management Assistant is temporarily unavailable while authenticated manager sessions and server-backed store data are being implemented.';

/**
 * Security containment (Stage 4 – Slice 0A):
 * This endpoint fails closed with HTTP 503 unconditionally—even for approved
 * origins, because CORS is not authentication—until verified server-side
 * manager authentication and Supabase PostgreSQL-backed store context are introduced.
 */
export default async function handler(req: ApiRequest, res: ApiResponse) {
  const security = enforceApiSecurity(req, res, {
    allowedMethods: ['POST', 'OPTIONS'],
  });
  if (security.handled) {
    return;
  }

  res.setHeader('Retry-After', '3600');
  res.status(503).json({
    ok: false,
    code: 'AI_ASSISTANT_DISABLED',
    error: AI_DISABLED_MESSAGE,
  });
}
