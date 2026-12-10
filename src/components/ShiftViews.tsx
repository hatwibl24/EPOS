import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownCircle, CheckCircle2, Lock, Printer, Unlock, X } from 'lucide-react';
import {
  CashDenominations,
  CashMovement,
  Shift,
} from '../types/pos';
import { formatCurrency, formatDateTime, formatTime } from '../utils/format';
import { computeDenominationsTotal } from '../utils/posStoreHelpers';

export const OpenShiftModal: React.FC<{
  isOpen: boolean;
  branchName: string;
  workerName: string;
  currency: string;
  onStartShift: (openingFloat: number) => void;
  onClose: () => void;
}> = ({ isOpen, branchName, workerName, currency, onStartShift, onClose }) => {
  const [floatStr, setFloatStr] = useState('50000');

  if (!isOpen) return null;

  const floatNum = Math.max(0, Math.round(Number(floatStr) || 0));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onStartShift(floatNum);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="open-shift-title"
    >
      <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div>
            <h2
              id="open-shift-title"
              className="text-base font-semibold text-white flex items-center gap-2"
            >
              <Unlock className="h-4 w-4 text-[#30D158]" />
              Open Register Shift
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              {workerName} · {branchName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close open shift dialog"
            className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label
              htmlFor="opening-float-input"
              className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
            >
              Opening Cash Float ({currency})
            </label>
            <input
              id="opening-float-input"
              type="number"
              min={0}
              inputMode="numeric"
              value={floatStr}
              onChange={(e) => setFloatStr(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-lg font-mono font-medium text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
            />
            <div className="grid grid-cols-4 gap-2 mt-2.5">
              {[0, 20000, 50000, 100000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setFloatStr(String(preset))}
                  className="rounded-lg bg-white/[0.06] py-1.5 text-[11px] font-mono text-[#F5F5F7] hover:bg-white/[0.12]"
                >
                  {preset === 0 ? '0' : `${preset / 1000}k`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-xl px-4 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] rounded-xl bg-[#30D158] px-5 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              Start Shift
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const CashMovementModal: React.FC<{
  isOpen: boolean;
  currency: string;
  onSubmit: (payload: {
    type: 'Cash Drop' | 'Petty Cash';
    amount: number;
    reason: string;
  }) => void;
  onClose: () => void;
}> = ({ isOpen, currency, onSubmit, onClose }) => {
  const [type, setType] = useState<'Cash Drop' | 'Petty Cash'>('Cash Drop');
  const [amountStr, setAmountStr] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round(Number(amountStr) || 0);
    if (amt <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    onSubmit({
      type,
      amount: amt,
      reason: reason.trim() || type,
    });
    setAmountStr('');
    setReason('');
    setError('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-movement-title"
    >
      <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <h2
            id="cash-movement-title"
            className="text-base font-semibold text-white flex items-center gap-2"
          >
            <ArrowDownCircle className="h-4 w-4 text-[#0A84FF]" />
            Cash Out Drawer
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cash out dialog"
            className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.06]">
            {(['Cash Drop', 'Petty Cash'] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setType(opt)}
                className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  type === opt
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>

          <div>
            <label
              htmlFor="cash-mv-amount"
              className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
            >
              Amount ({currency})
            </label>
            <input
              id="cash-mv-amount"
              type="number"
              min={1}
              inputMode="numeric"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="20000"
              className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-base font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
            />
          </div>

          <div>
            <label
              htmlFor="cash-mv-reason"
              className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
            >
              Reason
            </label>
            <input
              id="cash-mv-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                type === 'Cash Drop'
                  ? 'e.g. Safe drop'
                  : 'e.g. Boda delivery / cleaning supplies'
              }
              className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
            />
          </div>

          {error && <p className="text-xs text-[#FF453A]">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[40px] rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
            >
              Record {type}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const EMPTY_DENOMS: CashDenominations = {
  n50000: 0,
  n20000: 0,
  n10000: 0,
  n5000: 0,
  n2000: 0,
  n1000: 0,
  coins: 0,
};

const DENOM_ROWS: Array<{ key: keyof CashDenominations; label: string; mult?: number }> = [
  { key: 'n50000', label: '50,000 notes', mult: 50000 },
  { key: 'n20000', label: '20,000 notes', mult: 20000 },
  { key: 'n10000', label: '10,000 notes', mult: 10000 },
  { key: 'n5000', label: '5,000 notes', mult: 5000 },
  { key: 'n2000', label: '2,000 notes', mult: 2000 },
  { key: 'n1000', label: '1,000 notes', mult: 1000 },
  { key: 'coins', label: 'Coins total (UGX)' },
];

export const CloseShiftModal: React.FC<{
  isOpen: boolean;
  shift: Shift | null;
  liveSummary: {
    cashSales: number;
    momoSales: number;
    cardSales: number;
    creditSales: number;
    cashRefunds: number;
    cashDrops: number;
    pettyCash: number;
    cashRepayments: number;
    cashExpenses: number;
    expectedCash: number;
  };
  currency: string;
  onConfirmClose: (payload: {
    denominations: CashDenominations;
    countedCash: number;
    note?: string;
  }) => void;
  onClose: () => void;
}> = ({ isOpen, shift, liveSummary, currency, onConfirmClose, onClose }) => {
  const [denoms, setDenoms] = useState<CashDenominations>(EMPTY_DENOMS);
  const [useDirectTotal, setUseDirectTotal] = useState(false);
  const [directTotalStr, setDirectTotalStr] = useState('');
  const [note, setNote] = useState('');

  if (!isOpen || !shift) return null;

  const countedCash = useDirectTotal
    ? Math.max(0, Math.round(Number(directTotalStr) || 0))
    : computeDenominationsTotal(denoms);
  const variance = countedCash - liveSummary.expectedCash;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirmClose({
      denominations: denoms,
      countedCash,
      note: note.trim() || undefined,
    });
    setDenoms(EMPTY_DENOMS);
    setDirectTotalStr('');
    setNote('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-shift-title"
    >
      <div className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.08] shrink-0">
          <div>
            <h2
              id="close-shift-title"
              className="text-base font-semibold text-white flex items-center gap-2"
            >
              <Lock className="h-4 w-4 text-[#FF9F0A]" />
              Close Shift &amp; Count Drawer
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              Opened {formatTime(shift.openedAt)} · {shift.workerName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel close shift"
            className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col flex-1 min-h-0"
        >
          <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-white/[0.08] bg-black/40 p-3.5 text-xs">
              <div>
                <p className="text-[#86868B]">Expected Cash in Drawer</p>
                <p className="font-mono text-base font-semibold text-white tabular-nums mt-0.5">
                  {formatCurrency(liveSummary.expectedCash, currency)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[#86868B]">Opening Float + Cash</p>
                <p className="font-mono text-xs text-[#A1A1A6] tabular-nums mt-1">
                  {formatCurrency(shift.openingFloat, currency)} +{' '}
                  {formatCurrency(liveSummary.cashSales, currency)}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#A1A1A6]">
                Cash Count
              </span>
              <button
                type="button"
                onClick={() => {
                  setUseDirectTotal((v) => !v);
                  if (!useDirectTotal) {
                    setDirectTotalStr(String(computeDenominationsTotal(denoms)));
                  }
                }}
                className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
              >
                {useDirectTotal
                  ? 'Count by note denominations'
                  : 'Enter total directly'}
              </button>
            </div>

            {useDirectTotal ? (
              <div>
                <label
                  htmlFor="direct-cash-count"
                  className="block text-xs text-[#86868B] mb-1.5"
                >
                  Total Counted Cash ({currency})
                </label>
                <input
                  id="direct-cash-count"
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={directTotalStr}
                  onChange={(e) => setDirectTotalStr(e.target.value)}
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-lg font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
            ) : (
              <div className="rounded-2xl border border-white/[0.08] bg-black/30 divide-y divide-white/[0.06]">
                {DENOM_ROWS.map((row) => {
                  const qty = denoms[row.key];
                  const lineTotal = row.mult ? qty * row.mult : qty;
                  return (
                    <div
                      key={row.key}
                      className="px-3.5 py-2 flex items-center justify-between gap-3"
                    >
                      <label
                        htmlFor={`denom-${row.key}`}
                        className="text-xs text-[#F5F5F7]"
                      >
                        {row.label}
                      </label>
                      <div className="flex items-center gap-3">
                        <input
                          id={`denom-${row.key}`}
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={qty === 0 ? '' : String(qty)}
                          placeholder="0"
                          onChange={(e) => {
                            const nextVal = Math.max(
                              0,
                              Math.floor(Number(e.target.value) || 0)
                            );
                            setDenoms((prev) => ({
                              ...prev,
                              [row.key]: nextVal,
                            }));
                          }}
                          className="w-20 rounded-lg bg-black/60 border border-white/[0.12] px-2.5 py-1.5 text-right text-xs font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                        />
                        <span className="w-24 text-right font-mono text-xs text-[#86868B] tabular-nums">
                          {formatCurrency(lineTotal, currency)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="rounded-2xl border border-white/[0.08] bg-black/40 p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[#86868B]">Counted Cash</span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  {formatCurrency(countedCash, currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#86868B]">Variance</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    variance === 0
                      ? 'text-[#30D158]'
                      : variance < 0
                      ? 'text-[#FF453A]'
                      : 'text-[#FF9F0A]'
                  }`}
                >
                  {variance === 0
                    ? 'Balanced (0)'
                    : `${variance > 0 ? '+' : '-'}${formatCurrency(
                        Math.abs(variance),
                        currency
                      )} (${variance < 0 ? 'Short' : 'Over'})`}
                </span>
              </div>
            </div>

            <div>
              <label
                htmlFor="close-shift-note"
                className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
              >
                Shift Closing Note (Optional)
              </label>
              <input
                id="close-shift-note"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Left UGX 50,000 float for morning cashier"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
          </div>

          <div className="px-5 sm:px-6 py-4 border-t border-white/[0.08] bg-[#1C1C1E] flex justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] rounded-xl bg-[#FF9F0A] px-5 py-2 text-xs font-semibold text-black hover:bg-[#FFB340]"
            >
              Confirm &amp; Close Shift
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const ShiftReportModal: React.FC<{
  shift: Shift | null;
  movements?: CashMovement[];
  currency: string;
  onClose: () => void;
}> = ({ shift, movements = [], currency, onClose }) => {
  const frameRef = useRef<HTMLIFrameElement>(null);

  const shiftMoves = useMemo(
    () => (shift ? movements.filter((m) => m.shiftId === shift.id) : []),
    [movements, shift]
  );

  if (!shift) return null;

  const counted = shift.countedCash ?? shift.expectedCash;
  const variance = shift.variance ?? 0;

  const printableHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Shift Report</title>
  <style>
    @page{margin:6mm}body{font-family:monospace;font-size:12px;color:#000;background:#fff;margin:0;padding:10px}
    .wrap{max-width:78mm;margin:0 auto}.c{text-align:center}.sec{border-bottom:1px dashed #999;padding-bottom:8px;margin-bottom:8px}
    .r{display:flex;justify-content:space-between;gap:8px;margin:3px 0}.b{font-weight:700}
  </style></head><body><div class="wrap">
    <div class="sec c"><div class="b">${shift.branchName}</div><div>SHIFT CASH-UP REPORT</div></div>
    <div class="sec">
      <div class="r"><span>Cashier</span><span>${shift.workerName}</span></div>
      <div class="r"><span>Opened</span><span>${formatDateTime(shift.openedAt)}</span></div>
      ${shift.closedAt ? `<div class="r"><span>Closed</span><span>${formatDateTime(shift.closedAt)}</span></div>` : ''}
      <div class="r"><span>Status</span><span class="b">${shift.status}</span></div>
    </div>
    <div class="sec">
      <div class="r"><span>Opening Float</span><span>${formatCurrency(shift.openingFloat, currency)}</span></div>
      <div class="r"><span>Cash Sales</span><span>${formatCurrency(shift.cashSales, currency)}</span></div>
      <div class="r"><span>Mobile Money</span><span>${formatCurrency(shift.momoSales, currency)}</span></div>
      <div class="r"><span>Card Sales</span><span>${formatCurrency(shift.cardSales, currency)}</span></div>
      <div class="r"><span>Credit Issued</span><span>${formatCurrency(shift.creditSales, currency)}</span></div>
      <div class="r"><span>Cash Refunds</span><span>-${formatCurrency(shift.cashRefunds, currency)}</span></div>
      <div class="r"><span>Cash Drops</span><span>-${formatCurrency(shift.cashDrops, currency)}</span></div>
      <div class="r"><span>Petty Cash</span><span>-${formatCurrency(shift.pettyCash, currency)}</span></div>
    </div>
    <div class="sec">
      <div class="r b"><span>Expected Cash</span><span>${formatCurrency(shift.expectedCash, currency)}</span></div>
      <div class="r b"><span>Counted Cash</span><span>${formatCurrency(counted, currency)}</span></div>
      <div class="r b"><span>Variance</span><span>${variance >= 0 ? '+' : '-'}${formatCurrency(Math.abs(variance), currency)}</span></div>
    </div>
    ${shift.closeNote ? `<div class="c">${shift.closeNote}</div>` : ''}
  </div></body></html>`;

  const handlePrint = () => {
    try {
      if (frameRef.current?.contentWindow) {
        frameRef.current.contentWindow.focus();
        frameRef.current.contentWindow.print();
        return;
      }
    } catch {
      // Fallback
    }
    window.print();
  };

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shift-report-title"
      >
        <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] shrink-0">
            <div>
              <h2
                id="shift-report-title"
                className="text-sm font-semibold text-white flex items-center gap-2"
              >
                <CheckCircle2 className="h-4 w-4 text-[#30D158]" />
                Shift Cash-Up Report
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5">
                {shift.workerName} · {shift.status}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close shift report"
              className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 bg-[#141416]">
            <div className="w-full max-w-[330px] mx-auto bg-white text-neutral-900 rounded-2xl p-5 font-mono text-xs shadow-xl space-y-3">
              <div className="text-center border-b border-dashed border-neutral-300 pb-3">
                <p className="font-bold uppercase text-black">{shift.branchName}</p>
                <p className="text-[11px] text-neutral-600">SHIFT RECONCILIATION</p>
              </div>
              <div className="space-y-1 text-[11px] border-b border-dashed border-neutral-300 pb-3">
                <div className="flex justify-between">
                  <span className="text-neutral-600">Cashier</span>
                  <span className="font-semibold">{shift.workerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Opened</span>
                  <span>{formatDateTime(shift.openedAt)}</span>
                </div>
                {shift.closedAt && (
                  <div className="flex justify-between">
                    <span className="text-neutral-600">Closed</span>
                    <span>{formatDateTime(shift.closedAt)}</span>
                  </div>
                )}
              </div>
              <div className="space-y-1 text-[11px] border-b border-dashed border-neutral-300 pb-3 tabular-nums">
                <div className="flex justify-between">
                  <span>Opening Float</span>
                  <span>{formatCurrency(shift.openingFloat, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Cash Sales</span>
                  <span>{formatCurrency(shift.cashSales, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Mobile Money</span>
                  <span>{formatCurrency(shift.momoSales, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Card</span>
                  <span>{formatCurrency(shift.cardSales, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Credit</span>
                  <span>{formatCurrency(shift.creditSales, currency)}</span>
                </div>
                <div className="flex justify-between text-red-700">
                  <span>Cash Refunds</span>
                  <span>-{formatCurrency(shift.cashRefunds, currency)}</span>
                </div>
                <div className="flex justify-between text-red-700">
                  <span>Cash Drops</span>
                  <span>-{formatCurrency(shift.cashDrops, currency)}</span>
                </div>
                <div className="flex justify-between text-red-700">
                  <span>Petty Cash</span>
                  <span>-{formatCurrency(shift.pettyCash, currency)}</span>
                </div>
              </div>
              {shiftMoves.length > 0 && (
                <div className="space-y-1 text-[11px] border-b border-dashed border-neutral-300 pb-3">
                  <p className="font-bold uppercase text-[10px] text-neutral-500">
                    Cash Movements
                  </p>
                  {shiftMoves.map((m) => (
                    <div key={m.id} className="flex justify-between gap-2">
                      <span className="truncate">{m.type}: {m.reason}</span>
                      <span className="tabular-nums shrink-0">
                        -{formatCurrency(m.amount, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="space-y-1 text-xs font-bold tabular-nums">
                <div className="flex justify-between">
                  <span>Expected Cash</span>
                  <span>{formatCurrency(shift.expectedCash, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Counted Cash</span>
                  <span>{formatCurrency(counted, currency)}</span>
                </div>
                <div
                  className={`flex justify-between ${
                    variance === 0
                      ? 'text-emerald-700'
                      : variance < 0
                      ? 'text-red-700'
                      : 'text-amber-700'
                  }`}
                >
                  <span>Variance</span>
                  <span>
                    {variance === 0
                      ? '0 (Balanced)'
                      : `${variance > 0 ? '+' : '-'}${formatCurrency(
                          Math.abs(variance),
                          currency
                        )}`}
                  </span>
                </div>
              </div>
              {shift.closeNote && (
                <p className="text-[11px] text-neutral-600 pt-1 border-t border-dashed border-neutral-300">
                  Note: {shift.closeNote}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 px-5 py-4 border-t border-white/[0.08] bg-[#1C1C1E] shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.08] px-4 py-2 text-xs font-medium text-white hover:bg-white/[0.14]"
            >
              <Printer className="h-4 w-4" />
              Print Report
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[42px] rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
            >
              Done
            </button>
          </div>
        </div>
      </div>

      <iframe
        ref={frameRef}
        title="Printable Shift Report"
        srcDoc={printableHtml}
        aria-hidden="true"
        tabIndex={-1}
        className="no-print"
        style={{ position: 'fixed', left: '-9999px', width: '320px', height: '600px', border: 0 }}
      />
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only-sheet font-mono text-xs">
            <p className="font-bold">{shift.branchName} · Shift Report</p>
            <p>
              {shift.workerName} · Expected {formatCurrency(shift.expectedCash, currency)} · Counted{' '}
              {formatCurrency(counted, currency)}
            </p>
          </div>,
          document.body
        )}
    </>
  );
};
