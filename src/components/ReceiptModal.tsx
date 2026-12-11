import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, MessageSquare, Printer, Share2, X } from 'lucide-react';
import { Branch, SaleRecord } from '../types/pos';
import { formatCurrency, formatDateTime, formatDayDate, formatTime } from '../utils/format';
import {
  buildReceiptHtml,
  buildReceiptPlainText,
  calculateIncludedVat,
  formatPaymentSummary,
  getAmountPaidLabel,
  getSafeReceiptTotals,
  getSafeSplitPayments,
  normalizeCurrency,
  normalizeReceiptStatus,
  normalizeVatRate,
  safeFiniteNumber,
  safeText,
} from '../utils/receiptPrint';

export { buildReceiptHtml, normalizeVatRate };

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
  const safeCurrency = normalizeCurrency(currency);
  const splitPayments = getSafeSplitPayments(sale);
  const items = Array.isArray(sale.items)
    ? sale.items.filter((item) => Boolean(item && typeof item === 'object'))
    : [];
  const refunds = Array.isArray(sale.refunds)
    ? sale.refunds.filter((rf) => Boolean(rf && typeof rf === 'object'))
    : [];
  const status = normalizeReceiptStatus(sale.status);
  const paymentDisplay = formatPaymentSummary(sale);
  const amountLabel = getAmountPaidLabel(sale.paymentMethod);
  const footerText =
    (typeof receiptFooterMessage === 'string' ? receiptFooterMessage.trim() : '') ||
    'Thank you for shopping with us';
  const { netTotal, refundedTotal } = getSafeReceiptTotals(sale);
  const vatPct = normalizeVatRate(vatEnabled, vatRate);
  const vatIncluded = calculateIncludedVat(netTotal, vatPct);
  const createdAt = safeText(sale.createdAt);
  const branchAddress = branch ? safeText(branch.address).trim() : '';
  const branchPhone = branch ? safeText(branch.phone).trim() : '';
  const customerName = safeText(sale.customerName).trim();

  return (
    <>
      <div className="text-center border-b border-dashed border-neutral-300 pb-3.5 mb-3.5">
        <div className="text-sm font-bold tracking-tight uppercase text-black">
          {safeText(sale.branchName, 'Store')}
        </div>
        {branch && showStoreContactOnReceipt && (
          <>
            {branchAddress && (
              <div className="text-[11px] text-neutral-600 mt-0.5">
                {branchAddress}
              </div>
            )}
            {branchPhone && (
              <div className="text-[11px] text-neutral-600">
                Tel: {branchPhone}
              </div>
            )}
          </>
        )}
        {status === 'Voided' && (
          <div className="mt-2 inline-block rounded border border-red-600 px-2 py-0.5 text-[10px] font-bold uppercase text-red-700">
            VOIDED
          </div>
        )}
        {status === 'Partially Refunded' && (
          <div className="mt-2 inline-block rounded border border-amber-600 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-700">
            PARTIALLY REFUNDED
          </div>
        )}
      </div>

      <div className="space-y-1 text-[11px] border-b border-dashed border-neutral-300 pb-3.5 mb-3.5">
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Receipt #</span>
          <span className="font-semibold text-black tabular-nums">
            {safeText(sale.receiptNumber, '—')}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Day &amp; Date</span>
          <span className="tabular-nums text-right">
            {formatDayDate(createdAt)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Time</span>
          <span className="tabular-nums text-right">
            {formatTime(createdAt)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Cashier</span>
          <span className="text-right">{safeText(sale.workerName, '—')}</span>
        </div>
        {customerName && (
          <div className="flex justify-between gap-2">
            <span className="text-neutral-600">Customer</span>
            <span className="text-right font-medium">{customerName}</span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-neutral-600">Payment</span>
          <span className="font-medium text-neutral-900 text-right">
            {paymentDisplay}
          </span>
        </div>
        {splitPayments.length > 1 && (
          <div className="pt-1 space-y-0.5 text-[10px] text-neutral-600">
            {splitPayments.map((sp, idx) => (
              <div key={`${safeText(sp.method, 'payment')}-${idx}`} className="flex justify-between">
                <span>
                  · {safeText(sp.mobileMoneyProvider).trim()
                    ? `${safeText(sp.method, 'Payment')} (${safeText(sp.mobileMoneyProvider).trim()})`
                    : safeText(sp.method, 'Payment')}
                </span>
                <span className="tabular-nums">
                  {formatCurrency(safeFiniteNumber(sp.amount, 0), safeCurrency)}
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
          {items.map((item, idx) => (
            <div key={`${safeText(item.name, 'item')}-${idx}`}>
              <div className="flex justify-between gap-3 font-medium text-neutral-900">
                <span className="leading-snug">
                  {safeText(item.name, 'Item')}
                  {item.isUnlisted === true ? ' (Unlisted)' : ''}
                </span>
                <span className="tabular-nums shrink-0 font-semibold">
                  {formatCurrency(safeFiniteNumber(item.subtotal, 0), safeCurrency)}
                </span>
              </div>
              <div className="text-[11px] text-neutral-600 tabular-nums mt-0.5">
                {safeFiniteNumber(item.quantity, 0)} ×{' '}
                {formatCurrency(safeFiniteNumber(item.unitPrice, 0), safeCurrency)}
              </div>
            </div>
          ))}
        </div>

        {refunds.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-dashed border-neutral-300 space-y-1.5 text-[11px] text-red-700">
            <div className="text-[10px] font-bold uppercase">Refunds / Voids</div>
            {refunds.map((rf, idx) => (
              <div key={safeText(rf.id, `refund-${idx}`)} className="space-y-0.5">
                <div className="flex justify-between font-semibold">
                  <span>{safeText(rf.reason, 'Refund')}</span>
                  <span className="tabular-nums">
                    -{formatCurrency(safeFiniteNumber(rf.totalRefunded, 0), safeCurrency)}
                  </span>
                </div>
                <div className="text-[10px] text-neutral-600">
                  Approved by {safeText(rf.approvedByName, '—')} · {safeText(rf.method, '—')}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-b border-dashed border-neutral-300 pb-3.5 mb-3.5 tabular-nums">
        <div className="flex justify-between text-sm font-bold text-black">
          <span>{refundedTotal > 0 ? 'Net Total' : 'Total'}</span>
          <span>{formatCurrency(netTotal, safeCurrency)}</span>
        </div>
        {vatPct > 0 && (
          <div className="flex justify-between text-[11px] text-neutral-600">
            <span>VAT Incl. ({vatPct}%)</span>
            <span>{formatCurrency(vatIncluded, safeCurrency)}</span>
          </div>
        )}
        <div className="flex justify-between text-[11px] text-neutral-700">
          <span>{amountLabel}</span>
          <span>{formatCurrency(safeFiniteNumber(sale.amountTendered, 0), safeCurrency)}</span>
        </div>
        <div className="flex justify-between text-[11px] font-semibold text-black">
          <span>Balance / Change</span>
          <span>{formatCurrency(safeFiniteNumber(sale.changeDue, 0), safeCurrency)}</span>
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
    return buildReceiptPlainText(sale, currency, receiptFooterMessage);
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

  const status = normalizeReceiptStatus(sale.status);
  const paymentSummary = formatPaymentSummary(sale);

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
                  Receipt {safeText(sale.receiptNumber, '—')}
                </h2>
                {status === 'Voided' && (
                  <span className="rounded-md bg-[#FF453A]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#FF453A]">
                    VOIDED
                  </span>
                )}
                {status === 'Partially Refunded' && (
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
                {paymentSummary} · {formatDateTime(safeText(sale.createdAt))}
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
              {onRequestVoidOrRefund && status !== 'Voided' && (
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
