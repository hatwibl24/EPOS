import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, MessageSquare, Printer, Share2, X } from 'lucide-react';
import { Branch, SaleRecord } from '../types/pos';
import { formatCurrency, formatDateTime, formatDayDate, formatTime } from '../utils/format';
import { getSaleNetTotal, getSaleRefundedTotal } from '../utils/posStoreHelpers';

interface ReceiptModalProps {
  sale: SaleRecord | null;
  branch?: Branch;
  currency?: string;
  receiptFooterMessage?: string;
  showStoreContactOnReceipt?: boolean;
  vatEnabled?: boolean;
  vatRate?: number;
  primaryButtonLabel?: string;
  onRequestVoidOrRefund?: (sale: SaleRecord) => void;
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
    sale.splitPayments && sale.splitPayments.length > 1
      ? sale.splitPayments
          .map((sp) =>
            sp.method === 'Mobile Money' && sp.mobileMoneyProvider
              ? `${sp.mobileMoneyProvider}: ${formatCurrency(sp.amount, currency)}`
              : `${sp.method}: ${formatCurrency(sp.amount, currency)}`
          )
          .join(' | ')
      : sale.paymentMethod === 'Mobile Money' && sale.mobileMoneyProvider
      ? `Mobile Money (${sale.mobileMoneyProvider})`
      : sale.paymentMethod;
  const amountLabel = getAmountPaidLabel(sale.paymentMethod);
  const showContact = options?.showStoreContactOnReceipt ?? true;
  const footerMsg =
    options?.receiptFooterMessage?.trim() || 'Thank you for shopping with us';
  const netTotal = getSaleNetTotal(sale);
  const refundedTotal = getSaleRefundedTotal(sale);
  const vatPct = options?.vatEnabled ? Math.max(0, options.vatRate ?? 18) : 0;
  const vatIncluded =
    vatPct > 0 ? Math.round((netTotal * vatPct) / (100 + vatPct)) : 0;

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
        ${
          sale.customerName
            ? `<div class="row meta-row"><span class="muted">Customer</span><span>${escapeHtml(sale.customerName)}</span></div>`
            : ''
        }
        ${
          sale.status && sale.status !== 'Completed'
            ? `<div class="row meta-row"><span class="muted">Status</span><span class="bold">${escapeHtml(sale.status.toUpperCase())}</span></div>`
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
            ? `<div class="row meta-row"><span>Refunded / Voided</span><span class="num bold">-${escapeHtml(formatCurrency(refundedTotal, currency))}</span></div>`
            : ''
        }
      </div>

      <div class="section">
        <div class="row total-row">
          <span>${refundedTotal > 0 ? 'Net Total' : 'Total'}</span>
          <span class="num">${escapeHtml(formatCurrency(netTotal, currency))}</span>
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
    sale.splitPayments && sale.splitPayments.length > 1
      ? `Split (${sale.splitPayments.map((s) => s.method).join(' + ')})`
      : sale.paymentMethod === 'Mobile Money' && sale.mobileMoneyProvider
      ? `Mobile Money (${sale.mobileMoneyProvider})`
      : sale.paymentMethod;

  const amountLabel = getAmountPaidLabel(sale.paymentMethod);
  const footerText =
    receiptFooterMessage?.trim() || 'Thank you for shopping with us';
  const netTotal = getSaleNetTotal(sale);
  const refundedTotal = getSaleRefundedTotal(sale);
  const vatPct = vatEnabled ? Math.max(0, vatRate) : 0;
  const vatIncluded =
    vatPct > 0 ? Math.round((netTotal * vatPct) / (100 + vatPct)) : 0;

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
        {sale.status === 'Voided' && (
          <div className="mt-2 inline-block rounded border border-red-600 px-2 py-0.5 text-[10px] font-bold uppercase text-red-700">
            VOIDED
          </div>
        )}
        {sale.status === 'Partially Refunded' && (
          <div className="mt-2 inline-block rounded border border-amber-600 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-700">
            PARTIALLY REFUNDED
          </div>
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
        {sale.customerName && (
          <div className="flex justify-between gap-2">
            <span className="text-neutral-600">Customer</span>
            <span className="text-right font-medium">{sale.customerName}</span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Payment</span>
          <span className="font-medium text-neutral-900 text-right">
            {paymentDisplay}
          </span>
        </div>
        {sale.splitPayments && sale.splitPayments.length > 1 && (
          <div className="pt-1 space-y-0.5 text-[10px] text-neutral-600">
            {sale.splitPayments.map((sp, idx) => (
              <div key={`${sp.method}-${idx}`} className="flex justify-between">
                <span>
                  · {sp.mobileMoneyProvider ? `${sp.method} (${sp.mobileMoneyProvider})` : sp.method}
                </span>
                <span className="tabular-nums">
                  {formatCurrency(sp.amount, currency)}
                </span>
              </div>
            ))}
          </div>
        )}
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

        {(sale.refunds?.length ?? 0) > 0 && (
          <div className="mt-3 pt-2.5 border-t border-dashed border-neutral-300 space-y-1.5 text-[11px] text-red-700">
            <div className="text-[10px] font-bold uppercase">Refunds / Voids</div>
            {sale.refunds!.map((rf) => (
              <div key={rf.id} className="space-y-0.5">
                <div className="flex justify-between font-semibold">
                  <span>{rf.reason}</span>
                  <span className="tabular-nums">
                    -{formatCurrency(rf.totalRefunded, currency)}
                  </span>
                </div>
                <div className="text-[10px] text-neutral-600">
                  Approved by {rf.approvedByName} · {rf.method}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-b border-dashed border-neutral-300 pb-3.5 mb-3.5 tabular-nums">
        <div className="flex justify-between text-sm font-bold text-black">
          <span>{refundedTotal > 0 ? 'Net Total' : 'Total'}</span>
          <span>{formatCurrency(netTotal, currency)}</span>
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
  onRequestVoidOrRefund,
  onClose,
}) => {
  const printFrameRef = useRef<HTMLIFrameElement>(null);
  const [copied, setCopied] = useState(false);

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

  const plainShareText = useMemo(() => {
    if (!sale) return '';
    const netTotal = getSaleNetTotal(sale);
    const lines = [
      `${sale.branchName} · Receipt ${sale.receiptNumber}`,
      `${formatDateTime(sale.createdAt)}`,
      ...sale.items.map(
        (i) => `- ${i.name} x${i.quantity}: ${formatCurrency(i.subtotal, currency)}`
      ),
      `Total: ${formatCurrency(netTotal, currency)}`,
      sale.status && sale.status !== 'Completed' ? `Status: ${sale.status}` : '',
      receiptFooterMessage?.trim() || 'Thank you for shopping with us!',
    ].filter(Boolean);
    return lines.join('\n');
  }, [sale, currency, receiptFooterMessage]);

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

  const handleCopyText = async () => {
    try {
      await navigator.clipboard?.writeText(plainShareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const paymentSummary =
    sale.splitPayments && sale.splitPayments.length > 1
      ? `Split (${sale.splitPayments.map((s) => s.method).join(' + ')})`
      : sale.paymentMethod === 'Mobile Money' && sale.mobileMoneyProvider
      ? `Mobile Money (${sale.mobileMoneyProvider})`
      : sale.paymentMethod;

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(plainShareText)}`;
  const smsHref = `sms:?body=${encodeURIComponent(plainShareText)}`;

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
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="receipt-modal-title"
                  className="text-sm font-semibold text-white"
                >
                  Receipt {sale.receiptNumber}
                </h2>
                {sale.status === 'Voided' && (
                  <span className="rounded-md bg-[#FF453A]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#FF453A]">
                    VOIDED
                  </span>
                )}
                {sale.status === 'Partially Refunded' && (
                  <span className="rounded-md bg-[#FF9F0A]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#FF9F0A]">
                    REFUNDED
                  </span>
                )}
                {sale.offlineQueued && (
                  <span className="rounded-md bg-[#FF9F0A]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#FF9F0A]">
                    Offline · Queued
                  </span>
                )}
              </div>
              <p className="text-xs text-[#86868B] mt-0.5 tabular-nums truncate">
                {paymentSummary} · {formatDateTime(sale.createdAt)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt"
              className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white transition-colors shrink-0"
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

          <div className="px-4 sm:px-6 pt-3 pb-4 border-t border-white/[0.08] bg-[#1C1C1E] space-y-2.5 shrink-0">
            <div className="flex items-center justify-center gap-2 text-xs">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#30D158] hover:bg-white/[0.08] whitespace-nowrap"
              >
                <Share2 className="h-3.5 w-3.5" />
                WhatsApp
              </a>
              <a
                href={smsHref}
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#0A84FF] hover:bg-white/[0.08] whitespace-nowrap"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                SMS
              </a>
              <button
                type="button"
                onClick={handleCopyText}
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#A1A1A6] hover:text-white hover:bg-white/[0.08] whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#30D158]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              {onRequestVoidOrRefund && sale.status !== 'Voided' && (
                <button
                  type="button"
                  onClick={() => onRequestVoidOrRefund(sale)}
                  className="min-h-[42px] inline-flex items-center justify-center rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-3 sm:px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[#FF453A] hover:bg-[#FF453A]/20 transition-colors whitespace-nowrap"
                >
                  Void / Refund
                </button>
              )}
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
