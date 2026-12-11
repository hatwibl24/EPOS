import type { Branch, SalePaymentSplit, SaleRecord } from '../types/pos';
import { formatCurrency, formatDateTime, formatDayDate, formatTime } from './format';
import { escapeHtml, PRINT_DOCUMENT_CSP } from './htmlEscape';

export interface ReceiptBuildOptions {
  receiptFooterMessage?: string;
  showStoreContactOnReceipt?: boolean;
  vatEnabled?: boolean;
  vatRate?: number;
}

const DEFAULT_CURRENCY = 'UGX';
const DEFAULT_VAT_RATE = 18;
const MAX_VAT_RATE = 100;
const DEFAULT_FOOTER_HTML = 'Thank you for shopping with us';
const DEFAULT_FOOTER_TEXT = 'Thank you for shopping with us!';

export function safeFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function safeText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

export function normalizeCurrency(currency: unknown): string {
  if (typeof currency !== 'string') return DEFAULT_CURRENCY;
  const trimmed = currency.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_CURRENCY;
}

/**
 * Validates VAT configuration strictly before display or tax arithmetic.
 * Returns 0 when disabled or when given malformed/non-finite inputs (NaN,
 * Infinity, strings, objects, negative numbers), clamping valid numbers to
 * [0, 100] with at most 2 decimal places.
 */
export function normalizeVatRate(vatEnabled?: unknown, vatRate?: unknown): number {
  if (vatEnabled !== true) return 0;
  if (vatRate === undefined || vatRate === null) return DEFAULT_VAT_RATE;
  if (typeof vatRate !== 'number' || !Number.isFinite(vatRate) || vatRate <= 0) {
    return 0;
  }
  const clamped = Math.min(MAX_VAT_RATE, vatRate);
  return Math.round(clamped * 100) / 100;
}

export function calculateIncludedVat(netTotal: number, vatPct: number): number {
  if (!Number.isFinite(netTotal) || netTotal <= 0) return 0;
  if (!Number.isFinite(vatPct) || vatPct <= 0 || vatPct > MAX_VAT_RATE) return 0;
  return Math.round((netTotal * vatPct) / (100 + vatPct));
}

/**
 * Guards receipt status against missing or unexpected non-string runtime values.
 */
export function normalizeReceiptStatus(status: unknown): string | null {
  if (typeof status !== 'string') return null;
  const trimmed = status.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getAmountPaidLabel(paymentMethod: unknown): string {
  switch (paymentMethod) {
    case 'Mobile Money':
      return 'Amount Sent';
    case 'Card':
      return 'Card Charged';
    case 'Credit':
      return 'Credit Amount';
    case 'Cash':
    default:
      return 'Cash Tendered';
  }
}

export function getSafeSplitPayments(
  sale: Partial<SaleRecord> | null | undefined
): SalePaymentSplit[] {
  if (!sale || !Array.isArray(sale.splitPayments)) return [];
  return sale.splitPayments.filter(
    (entry): entry is SalePaymentSplit => Boolean(entry && typeof entry === 'object')
  );
}

export function formatPaymentDisplay(
  sale: Partial<SaleRecord>,
  currency: string
): string {
  const safeCurrency = normalizeCurrency(currency);
  const splits = getSafeSplitPayments(sale);
  if (splits.length > 1) {
    return splits
      .map((sp) => {
        const method = safeText(sp.method, 'Payment');
        const provider = safeText(sp.mobileMoneyProvider).trim();
        const amount = formatCurrency(safeFiniteNumber(sp.amount, 0), safeCurrency);
        return method === 'Mobile Money' && provider
          ? `${provider}: ${amount}`
          : `${method}: ${amount}`;
      })
      .join(' | ');
  }
  const method = safeText(sale.paymentMethod, 'Cash');
  const provider = safeText(sale.mobileMoneyProvider).trim();
  if (method === 'Mobile Money' && provider) {
    return `Mobile Money (${provider})`;
  }
  return method;
}

export function formatPaymentSummary(sale: Partial<SaleRecord>): string {
  const splits = getSafeSplitPayments(sale);
  if (splits.length > 1) {
    return `Split (${splits.map((sp) => safeText(sp.method, 'Payment')).join(' + ')})`;
  }
  const method = safeText(sale.paymentMethod, 'Cash');
  const provider = safeText(sale.mobileMoneyProvider).trim();
  if (method === 'Mobile Money' && provider) {
    return `Mobile Money (${provider})`;
  }
  return method;
}

export function getSafeReceiptTotals(sale: Partial<SaleRecord>): {
  refundedTotal: number;
  netTotal: number;
} {
  const status = normalizeReceiptStatus(sale.status);
  const refunds = Array.isArray(sale.refunds) ? sale.refunds : [];
  const refundedTotal = refunds.reduce(
    (sum, rf) =>
      sum + Math.max(0, safeFiniteNumber(rf && typeof rf === 'object' ? rf.totalRefunded : 0, 0)),
    0
  );
  if (status === 'Voided') {
    return { refundedTotal, netTotal: 0 };
  }
  const grossTotal = Math.max(0, safeFiniteNumber(sale.totalAmount, 0));
  return {
    refundedTotal,
    netTotal: Math.max(0, grossTotal - refundedTotal),
  };
}

export function buildReceiptHtml(
  sale: SaleRecord,
  branch: Branch | undefined,
  currency: string,
  options?: ReceiptBuildOptions
): string {
  const safeCurrency = normalizeCurrency(currency);
  const paymentDisplay = formatPaymentDisplay(sale, safeCurrency);
  const amountLabel = getAmountPaidLabel(sale.paymentMethod);
  const showContact = options?.showStoreContactOnReceipt ?? true;
  const rawFooter =
    typeof options?.receiptFooterMessage === 'string'
      ? options.receiptFooterMessage.trim()
      : '';
  const footerMsg = rawFooter || DEFAULT_FOOTER_HTML;
  const { netTotal, refundedTotal } = getSafeReceiptTotals(sale);
  const vatPct = normalizeVatRate(options?.vatEnabled, options?.vatRate);
  const vatIncluded = calculateIncludedVat(netTotal, vatPct);

  const receiptNumber = safeText(sale.receiptNumber, '—');
  const branchName = safeText(sale.branchName, 'Store');
  const branchAddress = branch ? safeText(branch.address).trim() : '';
  const branchPhone = branch ? safeText(branch.phone).trim() : '';
  const createdAt = safeText(sale.createdAt);
  const workerName = safeText(sale.workerName, '—');
  const customerName = safeText(sale.customerName).trim();
  const status = normalizeReceiptStatus(sale.status);
  const amountTendered = safeFiniteNumber(sale.amountTendered, 0);
  const changeDue = safeFiniteNumber(sale.changeDue, 0);
  const items = Array.isArray(sale.items)
    ? sale.items.filter((item) => Boolean(item && typeof item === 'object'))
    : [];

  const itemsHtml = items
    .map((item) => {
      const itemLabel = safeText(item.name, 'Item');
      const name = escapeHtml(
        `${itemLabel}${item.isUnlisted === true ? ' (Unlisted)' : ''}`
      );
      const quantity = safeFiniteNumber(item.quantity, 0);
      const unitPrice = safeFiniteNumber(item.unitPrice, 0);
      const subtotalValue = safeFiniteNumber(item.subtotal, 0);
      const subtotal = escapeHtml(formatCurrency(subtotalValue, safeCurrency));
      const unitLine = escapeHtml(
        `${quantity} x ${formatCurrency(unitPrice, safeCurrency)}`
      );
      return `
        <div class="item">
          <div class="row item-top">
            <span class="item-name">${name}</span>
            <span class="num bold">${subtotal}</span>
          </div>
          <div class="item-sub num">${unitLine}</div>
        </div>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${PRINT_DOCUMENT_CSP}" />
    <title>Receipt ${escapeHtml(receiptNumber)}</title>
    <style>
      @page { margin: 6mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 10px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 12px;
        line-height: 1.45;
        color: #000;
        background: #fff;
      }
      .receipt {
        width: 100%;
        max-width: 78mm;
        margin: 0 auto;
      }
      .center { text-align: center; }
      .section {
        border-bottom: 1px dashed #999;
        padding-bottom: 10px;
        margin-bottom: 10px;
      }
      .shop-name {
        font-size: 14px;
        font-weight: 700;
        text-transform: uppercase;
      }
      .muted { color: #444; font-size: 11px; }
      .row {
        display: flex;
        justify-content: space-between;
        gap: 8px;
      }
      .meta-row { font-size: 11px; margin-bottom: 3px; }
      .cols-head {
        display: flex;
        justify-content: space-between;
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        color: #555;
        margin-bottom: 6px;
      }
      .item { margin-bottom: 7px; }
      .item-top { font-weight: 600; }
      .item-name { flex: 1; }
      .item-sub { font-size: 11px; color: #444; }
      .total-row { font-size: 14px; font-weight: 700; margin-bottom: 4px; }
      .bold { font-weight: 700; }
      .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    </style>
  </head>
  <body>
    <div class="receipt">
      <div class="section center">
        <div class="shop-name">${escapeHtml(branchName)}</div>
        ${
          branch && showContact
            ? `${branchAddress ? `<div class="muted">${escapeHtml(branchAddress)}</div>` : ''}
               ${branchPhone ? `<div class="muted">Tel: ${escapeHtml(branchPhone)}</div>` : ''}`
            : ''
        }
      </div>

      <div class="section">
        <div class="row meta-row">
          <span class="muted">Receipt #</span>
          <span class="bold num">${escapeHtml(receiptNumber)}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Day &amp; Date</span>
          <span class="num">${escapeHtml(formatDayDate(createdAt))}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Time</span>
          <span class="num">${escapeHtml(formatTime(createdAt))}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Cashier</span>
          <span>${escapeHtml(workerName)}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Payment</span>
          <span class="bold">${escapeHtml(paymentDisplay)}</span>
        </div>
        ${
          customerName
            ? `<div class="row meta-row"><span class="muted">Customer</span><span>${escapeHtml(customerName)}</span></div>`
            : ''
        }
        ${
          status && status !== 'Completed'
            ? `<div class="row meta-row"><span class="muted">Status</span><span class="bold">${escapeHtml(status.toUpperCase())}</span></div>`
            : ''
        }
      </div>

      <div class="section">
        <div class="cols-head">
          <span>Item</span>
          <span>Amount</span>
        </div>
        ${itemsHtml}
        ${
          refundedTotal > 0
            ? `<div class="row meta-row"><span>Refunded / Voided</span><span class="num bold">-${escapeHtml(formatCurrency(refundedTotal, safeCurrency))}</span></div>`
            : ''
        }
      </div>

      <div class="section">
        <div class="row total-row">
          <span>${refundedTotal > 0 ? 'Net Total' : 'Total'}</span>
          <span class="num">${escapeHtml(formatCurrency(netTotal, safeCurrency))}</span>
        </div>
        ${
          vatPct > 0
            ? `<div class="row meta-row">
                 <span>VAT Incl. (${escapeHtml(vatPct)}%)</span>
                 <span class="num">${escapeHtml(formatCurrency(vatIncluded, safeCurrency))}</span>
               </div>`
            : ''
        }
        <div class="row meta-row">
          <span>${escapeHtml(amountLabel)}</span>
          <span class="num">${escapeHtml(formatCurrency(amountTendered, safeCurrency))}</span>
        </div>
        <div class="row meta-row bold">
          <span>Balance / Change</span>
          <span class="num">${escapeHtml(formatCurrency(changeDue, safeCurrency))}</span>
        </div>
      </div>

      <div class="center muted">
        <div class="bold">${escapeHtml(footerMsg)}</div>
      </div>
    </div>
  </body>
</html>`;
}

export function buildReceiptPlainText(
  sale: SaleRecord,
  currency: string,
  receiptFooterMessage?: string
): string {
  const safeCurrency = normalizeCurrency(currency);
  const { netTotal } = getSafeReceiptTotals(sale);
  const status = normalizeReceiptStatus(sale.status);
  const items = Array.isArray(sale.items)
    ? sale.items.filter((item) => Boolean(item && typeof item === 'object'))
    : [];
  const rawFooter =
    typeof receiptFooterMessage === 'string' ? receiptFooterMessage.trim() : '';

  const lines = [
    `${safeText(sale.branchName, 'Store')} · Receipt ${safeText(sale.receiptNumber, '—')}`,
    `${formatDateTime(safeText(sale.createdAt))}`,
    ...items.map(
      (item) =>
        `- ${safeText(item.name, 'Item')} x${safeFiniteNumber(item.quantity, 0)}: ${formatCurrency(
          safeFiniteNumber(item.subtotal, 0),
          safeCurrency
        )}`
    ),
    `Total: ${formatCurrency(netTotal, safeCurrency)}`,
    status && status !== 'Completed' ? `Status: ${status}` : '',
    rawFooter || DEFAULT_FOOTER_TEXT,
  ].filter(Boolean);

  return lines.join('\n');
}
