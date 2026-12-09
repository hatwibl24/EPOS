import React, { useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { Branch, SaleRecord } from '../types/pos';
import { formatCurrency, formatDateTime, formatDayDate, formatTime } from '../utils/format';

interface ReceiptModalProps {
  sale: SaleRecord | null;
  branch?: Branch;
  currency?: string;
  receiptFooterMessage?: string;
  showStoreContactOnReceipt?: boolean;
  vatEnabled?: boolean;
  vatRate?: number;
  primaryButtonLabel?: string;
  onClose: () => void;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getAmountPaidLabel(paymentMethod: SaleRecord['paymentMethod']): string {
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

function buildReceiptHtml(
  sale: SaleRecord,
  branch: Branch | undefined,
  currency: string,
  options?: {
    receiptFooterMessage?: string;
    showStoreContactOnReceipt?: boolean;
    vatEnabled?: boolean;
    vatRate?: number;
  }
): string {
  const paymentDisplay =
    sale.paymentMethod === 'Mobile Money' && sale.mobileMoneyProvider
      ? `Mobile Money (${sale.mobileMoneyProvider})`
      : sale.paymentMethod;
  const amountLabel = getAmountPaidLabel(sale.paymentMethod);
  const showContact = options?.showStoreContactOnReceipt ?? true;
  const footerMsg =
    options?.receiptFooterMessage?.trim() || 'Thank you for shopping with us';
  const vatPct = options?.vatEnabled ? Math.max(0, options.vatRate ?? 18) : 0;
  const vatIncluded =
    vatPct > 0 ? Math.round((sale.totalAmount * vatPct) / (100 + vatPct)) : 0;

  const itemsHtml = sale.items
    .map((item) => {
      const name = escapeHtml(
        `${item.name}${item.isUnlisted ? ' (Unlisted)' : ''}`
      );
      const subtotal = escapeHtml(formatCurrency(item.subtotal, currency));
      const unitLine = escapeHtml(
        `${item.quantity} x ${formatCurrency(item.unitPrice, currency)}`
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
    <title>Receipt ${escapeHtml(sale.receiptNumber)}</title>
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
        <div class="shop-name">${escapeHtml(sale.branchName)}</div>
        ${
          branch && showContact
            ? `<div class="muted">${escapeHtml(branch.address)}</div>
               ${
                 branch.phone
                   ? `<div class="muted">Tel: ${escapeHtml(branch.phone)}</div>`
                   : ''
               }`
            : ''
        }
      </div>

      <div class="section">
        <div class="row meta-row">
          <span class="muted">Receipt #</span>
          <span class="bold num">${escapeHtml(sale.receiptNumber)}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Day &amp; Date</span>
          <span class="num">${escapeHtml(formatDayDate(sale.createdAt))}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Time</span>
          <span class="num">${escapeHtml(formatTime(sale.createdAt))}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Cashier</span>
          <span>${escapeHtml(sale.workerName)}</span>
        </div>
        <div class="row meta-row">
          <span class="muted">Payment</span>
          <span class="bold">${escapeHtml(paymentDisplay)}</span>
        </div>
      </div>

      <div class="section">
        <div class="cols-head">
          <span>Item</span>
          <span>Amount</span>
        </div>
        ${itemsHtml}
      </div>

      <div class="section">
        <div class="row total-row">
          <span>Total</span>
          <span class="num">${escapeHtml(formatCurrency(sale.totalAmount, currency))}</span>
        </div>
        ${
          vatPct > 0
            ? `<div class="row meta-row">
                 <span>VAT Incl. (${vatPct}%)</span>
                 <span class="num">${escapeHtml(formatCurrency(vatIncluded, currency))}</span>
               </div>`
            : ''
        }
        <div class="row meta-row">
          <span>${escapeHtml(amountLabel)}</span>
          <span class="num">${escapeHtml(formatCurrency(sale.amountTendered, currency))}</span>
        </div>
        <div class="row meta-row bold">
          <span>Balance / Change</span>
          <span class="num">${escapeHtml(formatCurrency(sale.changeDue, currency))}</span>
        </div>
      </div>

      <div class="center muted">
        <div class="bold">${escapeHtml(footerMsg)}</div>
      </div>
    </div>
  </body>
</html>`;
}

const ReceiptPaperContent: React.FC<{
  sale: SaleRecord;
  branch?: Branch;
  currency: string;
  receiptFooterMessage?: string;
  showStoreContactOnReceipt?: boolean;
  vatEnabled?: boolean;
  vatRate?: number;
}> = ({
  sale,
  branch,
  currency,
  receiptFooterMessage,
  showStoreContactOnReceipt = true,
  vatEnabled = false,
  vatRate = 18,
}) => {
  const paymentDisplay =
    sale.paymentMethod === 'Mobile Money' && sale.mobileMoneyProvider
      ? `Mobile Money (${sale.mobileMoneyProvider})`
      : sale.paymentMethod;

  const amountLabel = getAmountPaidLabel(sale.paymentMethod);
  const footerText =
    receiptFooterMessage?.trim() || 'Thank you for shopping with us';
  const vatPct = vatEnabled ? Math.max(0, vatRate) : 0;
  const vatIncluded =
    vatPct > 0 ? Math.round((sale.totalAmount * vatPct) / (100 + vatPct)) : 0;

  return (
    <>
      <div className="text-center border-b border-dashed border-neutral-300 pb-3.5 mb-3.5">
        <div className="text-sm font-bold tracking-tight uppercase text-black">
          {sale.branchName}
        </div>
        {branch && showStoreContactOnReceipt && (
          <>
            <div className="text-[11px] text-neutral-600 mt-0.5">
              {branch.address}
            </div>
            {branch.phone && (
              <div className="text-[11px] text-neutral-600">
                Tel: {branch.phone}
              </div>
            )}
          </>
        )}
      </div>

      <div className="space-y-1 text-[11px] border-b border-dashed border-neutral-300 pb-3.5 mb-3.5">
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Receipt #</span>
          <span className="font-semibold text-black tabular-nums">
            {sale.receiptNumber}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Day &amp; Date</span>
          <span className="tabular-nums text-right">
            {formatDayDate(sale.createdAt)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Time</span>
          <span className="tabular-nums text-right">
            {formatTime(sale.createdAt)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Cashier</span>
          <span className="text-right">{sale.workerName}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Payment</span>
          <span className="font-medium text-neutral-900 text-right">
            {paymentDisplay}
          </span>
        </div>
      </div>

      <div className="border-b border-dashed border-neutral-300 pb-3.5 mb-3.5">
        <div className="flex justify-between text-[10px] font-bold uppercase text-neutral-500 mb-2">
          <span>Item</span>
          <span>Amount</span>
        </div>
        <div className="space-y-2.5">
          {sale.items.map((item, idx) => (
            <div key={`${item.name}-${idx}`}>
              <div className="flex justify-between gap-3 font-medium text-neutral-900">
                <span className="leading-snug">
                  {item.name}
                  {item.isUnlisted ? ' (Unlisted)' : ''}
                </span>
                <span className="tabular-nums shrink-0 font-semibold">
                  {formatCurrency(item.subtotal, currency)}
                </span>
              </div>
              <div className="text-[11px] text-neutral-600 tabular-nums mt-0.5">
                {item.quantity} × {formatCurrency(item.unitPrice, currency)}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-1.5 border-b border-dashed border-neutral-300 pb-3.5 mb-3.5 tabular-nums">
        <div className="flex justify-between text-sm font-bold text-black">
          <span>Total</span>
          <span>{formatCurrency(sale.totalAmount, currency)}</span>
        </div>
        {vatPct > 0 && (
          <div className="flex justify-between text-[11px] text-neutral-600">
            <span>VAT Incl. ({vatPct}%)</span>
            <span>{formatCurrency(vatIncluded, currency)}</span>
          </div>
        )}
        <div className="flex justify-between text-[11px] text-neutral-700">
          <span>{amountLabel}</span>
          <span>{formatCurrency(sale.amountTendered, currency)}</span>
        </div>
        <div className="flex justify-between text-[11px] font-semibold text-black">
          <span>Balance / Change</span>
          <span>{formatCurrency(sale.changeDue, currency)}</span>
        </div>
      </div>

      <div className="text-center text-[11px] text-neutral-600 pt-1">
        <p className="font-semibold text-neutral-800">{footerText}</p>
      </div>
    </>
  );
};

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  sale,
  branch,
  currency = 'UGX',
  receiptFooterMessage,
  showStoreContactOnReceipt = true,
  vatEnabled = false,
  vatRate = 18,
  primaryButtonLabel = 'New Sale',
  onClose,
}) => {
  const printFrameRef = useRef<HTMLIFrameElement>(null);

  const printableHtml = useMemo(() => {
    if (!sale) return '';
    return buildReceiptHtml(sale, branch, currency, {
      receiptFooterMessage,
      showStoreContactOnReceipt,
      vatEnabled,
      vatRate,
    });
  }, [
    sale,
    branch,
    currency,
    receiptFooterMessage,
    showStoreContactOnReceipt,
    vatEnabled,
    vatRate,
  ]);

  if (!sale) return null;

  const handlePrint = () => {
    const frame = printFrameRef.current;
    try {
      if (frame?.contentWindow && frame.contentDocument?.body?.innerHTML) {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        return;
      }
    } catch {
      // Fall back to window.print if cross-document access is restricted
    }
    window.print();
  };

  const paymentSummary =
    sale.paymentMethod === 'Mobile Money' && sale.mobileMoneyProvider
      ? `Mobile Money (${sale.mobileMoneyProvider})`
      : sale.paymentMethod;

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-modal-title"
      >
        <div className="w-full max-w-md rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
          <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] shrink-0">
            <div>
              <h2
                id="receipt-modal-title"
                className="text-sm font-semibold text-white"
              >
                Receipt {sale.receiptNumber}
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5 tabular-nums">
                {paymentSummary} · {formatDateTime(sale.createdAt)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt"
              className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Full-height Thermal Paper Preview */}
          <div className="flex-1 overflow-y-auto p-6 bg-[#141416]">
            <div className="w-full max-w-[330px] mx-auto bg-white text-neutral-900 rounded-2xl p-6 font-mono text-xs shadow-xl">
              <ReceiptPaperContent
                sale={sale}
                branch={branch}
                currency={currency}
                receiptFooterMessage={receiptFooterMessage}
                showStoreContactOnReceipt={showStoreContactOnReceipt}
                vatEnabled={vatEnabled}
                vatRate={vatRate}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 px-4 sm:px-6 py-4 border-t border-white/[0.08] bg-[#1C1C1E] shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.08] px-3 sm:px-4 py-2.5 text-sm font-medium text-white hover:bg-white/[0.14] transition-colors whitespace-nowrap"
            >
              <Printer className="h-4 w-4" />
              Print Receipt
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center rounded-xl bg-[#0A84FF] px-3 sm:px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0077ED] transition-colors whitespace-nowrap"
            >
              {primaryButtonLabel}
            </button>
          </div>
        </div>
      </div>

      {/* Isolated off-screen HTML receipt iframe so Print Receipt prompts printing cleanly */}
      <iframe
        ref={printFrameRef}
        title="Printable Receipt"
        srcDoc={printableHtml}
        aria-hidden="true"
        tabIndex={-1}
        className="no-print"
        style={{
          position: 'fixed',
          left: '-9999px',
          top: 0,
          width: '320px',
          height: '600px',
          border: 0,
          opacity: 0,
          pointerEvents: 'none',
        }}
      />

      {/* Fallback print-only portal for browser keyboard Ctrl+P / Cmd+P */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only-sheet font-mono text-xs">
            <ReceiptPaperContent
              sale={sale}
              branch={branch}
              currency={currency}
              receiptFooterMessage={receiptFooterMessage}
              showStoreContactOnReceipt={showStoreContactOnReceipt}
              vatEnabled={vatEnabled}
              vatRate={vatRate}
            />
          </div>,
          document.body
        )}
    </>
  );
};
