import crypto from 'node:crypto';
import { ApiError } from './errors.ts';
import { createSupabaseAdminClient } from './supabaseAuth.ts';
import { mapSlice2Error } from './slice2Service.ts';
import { validateUuid } from './validation.ts';

/**
 * Store data (products, sales, voids, shifts, credit, expenses).
 * The caller resolves the actor from a verified session; nothing about who is
 * acting, or who approved, is ever taken from the request body.
 */
export interface StoreActor {
  type: 'manager' | 'assistant_manager' | 'cashier';
  id: string;
  name: string;
  branchId?: string;
  deviceRef?: string;
}

export const STORE_OP_KINDS = [
  'product.create', 'products.import', 'product.update', 'stock.adjust',
  'sale.create', 'sale.refund', 'approval.submit', 'approval.resolve',
  'shift.open', 'shift.close', 'shift.review',
  'customer.create', 'expense.create', 'credit.repay',
] as const;

export const STORE_OP_MAX_BYTES = 500_000;

async function rpc<T>(fn: string, params: Record<string, unknown>): Promise<T> {
  let result;
  try {
    result = await createSupabaseAdminClient().rpc(fn, params);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'The database is not reachable right now. Try again shortly.');
  }
  const { error } = result;
  if (error) {
    const message = String(error.message ?? '');
    const known = /SLICE3_(CONFLICT|FORBIDDEN|NOT_FOUND|VALIDATION_ERROR): (.+)/.exec(message);
    if (known) {
      const status = { CONFLICT: 409, FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION_ERROR: 400 }[known[1] as 'CONFLICT'];
      throw new ApiError(status, known[1], known[2]);
    }
    // Bad data is final (retrying cannot fix it); anything else is worth a retry.
    if (/^(22|23)/.test(String(error.code ?? ''))) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Some of the details are not valid. Check them and try again.');
    }
    mapSlice2Error(error);
  }
  return result.data as T;
}

export async function applyStoreOp(actor: StoreActor, approver: StoreActor | null, body: Record<string, unknown>) {
  const kind = String(body.kind ?? '');
  if (!(STORE_OP_KINDS as readonly string[]).includes(kind)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Unknown operation.');
  }
  if (typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'data is required.');
  }
  return rpc<Record<string, unknown>>('slice3_apply_op', {
    p_actor: actor,
    p_approver: approver,
    p_store_id: validateUuid(body.storeId, 'storeId'),
    p_op_id: validateUuid(body.opId, 'opId'),
    p_kind: kind,
    p_data: body.data,
  });
}

export async function readStoreSnapshot(actor: StoreActor, storeId: string, knownVersion: unknown) {
  const known = Number(knownVersion);
  return rpc<Record<string, unknown>>('slice3_store_snapshot', {
    p_actor: actor,
    p_store_id: validateUuid(storeId, 'storeId'),
    p_known_version: knownVersion !== undefined && knownVersion !== '' && Number.isSafeInteger(known) ? known : null,
  });
}

// ---------------------------------------------------------------------------
// Approval tokens: proof that the server itself checked an approver's PIN.
// Bound to the worker session that asked, valid for 5 minutes.
// ---------------------------------------------------------------------------
const APPROVAL_TTL_MS = 5 * 60 * 1000;

function sign(payload: string): string {
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!secret) throw new ApiError(503, 'SUPABASE_ADMIN_NOT_CONFIGURED', 'The server is not configured.');
  const key = crypto.createHmac('sha256', secret).update('epos-approval-v1').digest();
  return crypto.createHmac('sha256', key).update(payload).digest('base64url');
}

export function issueApprovalToken(approver: StoreActor, sessionHash: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ a: approver, s: sessionHash, e: now + APPROVAL_TTL_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function readApprovalToken(raw: unknown, sessionHash: string, now = Date.now()): StoreActor | null {
  if (raw === undefined || raw === null) return null;
  const invalid = () => new ApiError(403, 'APPROVAL_EXPIRED', 'That approval has expired. Enter the PIN again.');
  const [payload, mac, extra] = typeof raw === 'string' ? raw.split('.') : [];
  if (!payload || !mac || extra !== undefined) throw invalid();
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw invalid();
  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { a: StoreActor; s: string; e: number };
  if (parsed.s !== sessionHash || parsed.e < now) throw invalid();
  return parsed.a;
}
