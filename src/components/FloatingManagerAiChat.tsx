import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Loader2, Minus, RotateCcw, X } from 'lucide-react';
import { StoreWorkspace } from '../types/pos';
import { isSameDay } from '../utils/format';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

interface FloatingManagerAiChatProps {
  managerName: string;
  stores: StoreWorkspace[];
}

const AiManagementIcon: React.FC<{ className?: string }> = ({
  className = 'h-5 w-5',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    {/* Minimalist management bars */}
    <path
      d="M4.5 18.5V13.5M9.5 18.5V10.5M14.5 18.5V12.5"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    {/* Crisp AI sparkle star */}
    <path
      d="M17.5 3.5L18.45 6.05L21 7L18.45 7.95L17.5 10.5L16.55 7.95L14 7L16.55 6.05L17.5 3.5Z"
      fill="#0A84FF"
    />
  </svg>
);

export const FloatingManagerAiChat: React.FC<FloatingManagerAiChatProps> = ({
  managerName,
  stores,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && !isMinimized) {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isOpen, isMinimized, messages.length]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  // Complete live business context across 1 or N owned stores
  const fullStoreContext = useMemo(() => {
    return {
      totalStoresCount: stores.length,
      generatedAt: new Date().toISOString(),
      stores: stores.map((st) => {
        const todaySales = st.sales.filter((s) => isSameDay(s.createdAt));
        const todayRevenue = todaySales.reduce(
          (sum, s) => sum + s.totalAmount,
          0
        );
        const allTimeRevenue = st.sales.reduce(
          (sum, s) => sum + s.totalAmount,
          0
        );

        const cashToday = todaySales
          .filter((s) => s.paymentMethod === 'Cash')
          .reduce((sum, s) => sum + s.totalAmount, 0);
        const mtnMomoToday = todaySales
          .filter(
            (s) =>
              s.paymentMethod === 'Mobile Money' &&
              s.mobileMoneyProvider === 'MTN MoMo'
          )
          .reduce((sum, s) => sum + s.totalAmount, 0);
        const airtelMoneyToday = todaySales
          .filter(
            (s) =>
              s.paymentMethod === 'Mobile Money' &&
              s.mobileMoneyProvider === 'Airtel Money'
          )
          .reduce((sum, s) => sum + s.totalAmount, 0);

        const dailyTarget =
          typeof st.storeConfig.dailyTarget === 'number'
            ? st.storeConfig.dailyTarget
            : null;

        // Per-product complete inventory & today's velocity
        const soldTodayByProduct = new Map<
          string,
          { qty: number; revenue: number }
        >();
        for (const s of todaySales) {
          for (const item of s.items) {
            const k = item.name.trim().toLowerCase();
            const prev = soldTodayByProduct.get(k) ?? { qty: 0, revenue: 0 };
            prev.qty += item.quantity;
            prev.revenue += item.subtotal;
            soldTodayByProduct.set(k, prev);
          }
        }

        const inventory = st.products.map((p) => {
          const totalStock = st.branches.reduce(
            (sum, b) => sum + (p.stockByBranch[b.id] ?? 0),
            0
          );
          const marginPct =
            p.sellingPrice > 0
              ? Math.round(
                  ((p.sellingPrice - p.costPrice) / p.sellingPrice) * 100
                )
              : 0;
          const soldToday =
            soldTodayByProduct.get(p.name.trim().toLowerCase()) ?? {
              qty: 0,
              revenue: 0,
            };
          return {
            name: p.name,
            category: p.category,
            costPrice: p.costPrice,
            sellingPrice: p.sellingPrice,
            marginPercent: marginPct,
            stockInStore: totalStock,
            lowStockThreshold: p.lowStockThreshold,
            stockStatus:
              totalStock <= 0
                ? 'Out of stock'
                : totalStock <= p.lowStockThreshold
                ? 'Low stock'
                : 'Healthy',
            unitsSoldToday: soldToday.qty,
            revenueToday: soldToday.revenue,
          };
        });

        // Complete staff breakdown
        const staff = st.workers.map((w) => {
          const workerToday = todaySales.filter((s) => s.workerId === w.id);
          const workerAll = st.sales.filter((s) => s.workerId === w.id);
          return {
            fullName: w.fullName,
            role: w.role,
            status: w.status,
            salesTodayCount: workerToday.length,
            revenueToday: workerToday.reduce(
              (sum, s) => sum + s.totalAmount,
              0
            ),
            allTimeSalesCount: workerAll.length,
            allTimeRevenue: workerAll.reduce(
              (sum, s) => sum + s.totalAmount,
              0
            ),
          };
        });

        // Recent receipts for granular questions
        const recentReceipts = st.sales.slice(0, 40).map((s) => ({
          receiptNumber: s.receiptNumber,
          createdAt: s.createdAt,
          soldBy: s.workerName,
          paymentMethod: s.mobileMoneyProvider ?? s.paymentMethod,
          totalAmount: s.totalAmount,
          items: s.items.map((i) => ({
            name: i.name,
            qty: i.quantity,
            subtotal: i.subtotal,
          })),
        }));

        return {
          storeName: st.storeConfig.storeName,
          location: st.storeConfig.location,
          currency: st.storeConfig.currency,
          registeredEmployeeGoal: st.storeConfig.employeeCount,
          estimatedGoodsGoal: st.storeConfig.estimatedGoodsCount,
          dailyRevenueTarget: dailyTarget,
          targetAttainmentPercent:
            dailyTarget && dailyTarget > 0
              ? Math.round((todayRevenue / dailyTarget) * 100)
              : null,
          assistantManagers: (st.assistantManagers ?? []).map((am) => ({
            fullName: am.fullName,
            contact: am.contact,
          })),
          summaryToday: {
            revenue: todayRevenue,
            salesCount: todaySales.length,
            avgBasket:
              todaySales.length > 0
                ? Math.round(todayRevenue / todaySales.length)
                : 0,
            cashTotal: cashToday,
            mtnMoMoTotal: mtnMomoToday,
            airtelMoneyTotal: airtelMoneyToday,
          },
          allTimeRevenue,
          totalReceiptsCount: st.sales.length,
          inventory,
          staff,
          recentReceipts,
        };
      }),
    };
  }, [stores]);

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isLoading) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text,
    };

    const priorHistory = messages.map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInput('');
    setError(null);
    setIsLoading(true);

    try {
      const res = await fetch('/api/ai/ma-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          managerName,
          message: text,
          history: priorHistory,
          storeContext: fullStoreContext,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Unable to get AI response.');
      }

      const replyMsg: ChatMessage = {
        id: `model-${Date.now()}`,
        role: 'model',
        text: data.reply,
      };
      setMessages((prev) => [...prev, replyMsg]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach AI advisor.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const quickPrompts = useMemo(() => {
    if (stores.length > 1) {
      return [
        'Compare all my stores today',
        'Which items need restocking first?',
        'How close are we to daily targets?',
      ];
    }
    return [
      'How is my store performing today?',
      'Which items are low or out of stock?',
      'Which products & staff bring top sales?',
    ];
  }, [stores.length]);

  const firstName = managerName.trim().split(/\s+/)[0] || managerName;

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => {
          setIsOpen(true);
          setIsMinimized(false);
        }}
        aria-label="Open AI Management Assistant"
        title="AI Management Overview"
        className="fixed bottom-5 right-5 z-40 h-12 w-12 rounded-full border border-white/[0.14] bg-[#1C1C1E]/95 backdrop-blur-xl text-white shadow-[0_8px_30px_rgba(0,0,0,0.65)] hover:bg-[#252528] hover:border-white/[0.26] hover:scale-[1.03] active:scale-[0.98] transition-all flex items-center justify-center"
      >
        <AiManagementIcon className="h-5 w-5" />
      </button>
    );
  }

  if (isMinimized) {
    return (
      <div className="fixed bottom-0 right-5 z-50 w-72 rounded-t-xl border border-b-0 border-white/[0.12] bg-[#1C1C1E] shadow-2xl flex items-center justify-between px-4 py-2.5">
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="flex items-center gap-2 text-xs font-semibold text-white text-left flex-1 min-w-0"
        >
          <AiManagementIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">AI Management</span>
        </button>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="Close AI Management window"
          className="rounded-md p-1 text-[#86868B] hover:text-white hover:bg-white/[0.08] transition-colors"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="AI Management Assistant"
      className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-50 w-[min(430px,calc(100vw-2rem))] h-[520px] max-h-[calc(100vh-2.5rem)] rounded-2xl border border-white/[0.12] bg-[#141416] shadow-[0_20px_60px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden"
    >
      {/* Gmail Compose-style Top Bar */}
      <div className="h-11 px-4 border-b border-white/[0.08] bg-[#1C1C1E] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <AiManagementIcon className="h-4 w-4 text-white shrink-0" />
          <span className="text-xs font-semibold text-white truncate">
            AI Management
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setError(null);
              }}
              aria-label="New chat"
              title="New chat"
              className="rounded-lg p-1.5 text-[#86868B] hover:text-white hover:bg-white/[0.08] transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            aria-label="Minimize window"
            title="Minimize"
            className="rounded-lg p-1.5 text-[#86868B] hover:text-white hover:bg-white/[0.08] transition-colors"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Close window"
            title="Close"
            className="rounded-lg p-1.5 text-[#86868B] hover:text-white hover:bg-white/[0.08] transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* ChatGPT-style Interior: Centered Welcome + Input Bar initially, scrollable chat once started */}
      {messages.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 py-6 text-center">
          <div className="h-10 w-10 rounded-full border border-white/[0.1] bg-[#1C1C1E] flex items-center justify-center mb-3">
            <AiManagementIcon className="h-5 w-5 text-white" />
          </div>

          <h2 className="text-lg font-display font-semibold tracking-tight text-white">
            Welcome, {firstName}
          </h2>
          <p className="text-xs text-[#86868B] mt-1 mb-5">
            {stores.length === 1
              ? `${stores[0]?.storeConfig.storeName} · Live inventory, sales & target data ready`
              : `${stores.length} stores connected · Live store data ready`}
          </p>

          {/* Centered ChatGPT-like Prompt Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="w-full flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#1C1C1E] pl-4 pr-2 py-2 focus-within:border-[#0A84FF] transition-colors"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything about your store..."
              aria-label="Ask AI management assistant"
              className="flex-1 bg-transparent text-sm text-white placeholder:text-[#6E6E73] focus:outline-none min-w-0"
            />
            <button
              type="submit"
              disabled={!input.trim() || isLoading}
              aria-label="Send message"
              className="h-8 w-8 rounded-xl bg-white text-black flex items-center justify-center hover:bg-neutral-200 disabled:bg-white/[0.08] disabled:text-[#6E6E73] transition-colors shrink-0"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </form>

          {error && (
            <p className="mt-3 text-xs text-[#FF453A]">{error}</p>
          )}

          {/* Subtle quick prompt starters */}
          <div className="mt-4 flex flex-wrap justify-center gap-1.5">
            {quickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendMessage(q)}
                className="rounded-lg border border-white/[0.07] bg-black/40 px-2.5 py-1.5 text-[11px] text-[#A1A1A6] hover:text-white hover:border-white/[0.16] transition-colors"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${
                  msg.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] rounded-2xl bg-[#2C2C2E] px-3.5 py-2.5 text-sm text-white leading-relaxed">
                    {msg.text}
                  </div>
                ) : (
                  <div className="max-w-[95%] text-sm text-[#E5E5EA] leading-relaxed whitespace-pre-wrap">
                    {msg.text}
                  </div>
                )}
              </div>
            ))}

            {isLoading && (
              <div className="flex items-center gap-2 text-xs text-[#86868B]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0A84FF]" />
                <span>Analyzing your store data...</span>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-3.5 py-2.5 text-xs text-[#FF453A]">
                {error}
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>

          <div className="p-3 border-t border-white/[0.08] bg-[#141416] shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#1C1C1E] pl-4 pr-2 py-1.5 focus-within:border-[#0A84FF] transition-colors"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Reply..."
                aria-label="Message AI management assistant"
                className="flex-1 bg-transparent text-sm text-white placeholder:text-[#6E6E73] focus:outline-none min-w-0"
              />
              <button
                type="submit"
                disabled={!input.trim() || isLoading}
                aria-label="Send message"
                className="h-8 w-8 rounded-xl bg-white text-black flex items-center justify-center hover:bg-neutral-200 disabled:bg-white/[0.08] disabled:text-[#6E6E73] transition-colors shrink-0"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
};
