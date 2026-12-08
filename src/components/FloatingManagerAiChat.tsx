import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, Check, Loader2, Minus, RotateCcw, X } from 'lucide-react';
import {
  Product,
  StoreWorkspace,
  Worker,
  WorkerRole,
  WorkerStatus,
} from '../types/pos';
import { formatCurrency, isSameDay } from '../utils/format';
import {
  isSaleAttributedToWorker,
  sortSalesNewestFirst,
} from '../utils/posStoreHelpers';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  actions?: string[];
}

interface GeminiFunctionCall {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface FloatingManagerAiChatProps {
  managerName: string;
  stores: StoreWorkspace[];
  activeStoreId: string;
  onAddWorker: (worker: Omit<Worker, 'id'>, targetStoreId?: string) => void;
  onUpdateWorker: (
    workerId: string,
    patch: Partial<Worker>,
    targetStoreId?: string
  ) => void;
  onAddProduct: (
    product: Omit<Product, 'id'>,
    initialStockByScope?: Record<string, number>
  ) => void;
  onUpdateProduct: (productId: string, patch: Partial<Product>) => void;
  onRestockProduct: (
    productName: string,
    productId: string,
    targetStoreId: string,
    branchId: string,
    quantityToAdd: number
  ) => void;
  onUpdateStoreTarget: (storeId: string, dailyTarget: number) => void;
  onAssignAssistantManagers: (
    assignments: Array<{
      storeId: string;
      branchId: string;
      workerId?: string;
      fullName: string;
      contact: string;
      pin: string;
    }>
  ) => void;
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
    <path
      d="M4.5 18.5V13.5M9.5 18.5V10.5M14.5 18.5V12.5"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    <path
      d="M17.5 3.5L18.45 6.05L21 7L18.45 7.95L17.5 10.5L16.55 7.95L14 7L16.55 6.05L17.5 3.5Z"
      fill="#0A84FF"
    />
  </svg>
);

// Clean inline markdown renderer (strips stray stars so raw ** or * never show up)
function renderInlineClean(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const boldRegex = /\*\*([^*]+)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = boldRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index).replace(/\*/g, ''));
    }
    parts.push(
      <strong key={`b-${keyIdx++}`} className="font-semibold text-white">
        {match[1]}
      </strong>
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex).replace(/\*/g, ''));
  }

  return parts;
}

const FormattedAiText: React.FC<{
  text: string;
  isAnimating?: boolean;
}> = ({ text, isAnimating = false }) => {
  const lines = text.split('\n');

  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-[#E5E5EA]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }

        // Heading (#, ##, ###)
        const headingMatch = /^#{1,3}\s+(.*)$/.exec(line);
        if (headingMatch) {
          return (
            <p
              key={idx}
              className="text-xs font-semibold uppercase tracking-wide text-[#86868B] pt-1.5"
            >
              {renderInlineClean(headingMatch[1])}
            </p>
          );
        }

        // Bullet item (-, *, •)
        const bulletMatch = /^(?:[-*•])\s+(.*)$/.exec(line);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="text-[#0A84FF] mt-[3px] text-xs shrink-0">•</span>
              <span className="flex-1">{renderInlineClean(bulletMatch[1])}</span>
            </div>
          );
        }

        // Numbered list item (1. )
        const numMatch = /^(\d+)\.\s+(.*)$/.exec(line);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="font-mono text-xs text-[#0A84FF] mt-[2px] shrink-0">
                {numMatch[1]}.
              </span>
              <span className="flex-1">{renderInlineClean(numMatch[2])}</span>
            </div>
          );
        }

        return (
          <p key={idx}>
            {renderInlineClean(line)}
            {isAnimating && idx === lines.length - 1 && (
              <span className="inline-block w-1.5 h-3.5 ml-1 align-middle bg-[#0A84FF] animate-pulse rounded-sm" />
            )}
          </p>
        );
      })}
      {isAnimating && lines[lines.length - 1]?.trim() === '' && (
        <span className="inline-block w-1.5 h-3.5 bg-[#0A84FF] animate-pulse rounded-sm" />
      )}
    </div>
  );
};

export const FloatingManagerAiChat: React.FC<FloatingManagerAiChatProps> = ({
  managerName,
  stores,
  activeStoreId,
  onAddWorker,
  onUpdateWorker,
  onAddProduct,
  onUpdateProduct,
  onRestockProduct,
  onUpdateStoreTarget,
  onAssignAssistantManagers,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nudgeBannerDismissed, setNudgeBannerDismissed] = useState(false);

  // Smooth ChatGPT-like output typing animation state
  const [animatingMsgId, setAnimatingMsgId] = useState<string | null>(null);
  const [revealedCount, setRevealedCount] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && !isMinimized) {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isOpen, isMinimized, messages.length]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, revealedCount]);

  // Animate newly arrived AI reply smoothly word-by-word
  useEffect(() => {
    if (!animatingMsgId) return;
    const targetMsg = messages.find((m) => m.id === animatingMsgId);
    if (!targetMsg) {
      setAnimatingMsgId(null);
      return;
    }

    const totalLen = targetMsg.text.length;
    if (revealedCount >= totalLen) {
      setAnimatingMsgId(null);
      return;
    }

    const step = totalLen > 400 ? 8 : totalLen > 180 ? 5 : 3;
    const timer = window.setTimeout(() => {
      setRevealedCount((prev) => Math.min(totalLen, prev + step));
    }, 14);

    return () => window.clearTimeout(timer);
  }, [animatingMsgId, revealedCount, messages]);

  const fullStoreContext = useMemo(() => {
    return {
      totalStoresCount: stores.length,
      activeStoreName:
        stores.find((s) => s.id === activeStoreId)?.storeConfig.storeName ??
        stores[0]?.storeConfig.storeName,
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
            profitPerUnit: p.sellingPrice - p.costPrice,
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

        const staff = st.workers.map((w) => {
          const workerToday = todaySales.filter((s) =>
            isSaleAttributedToWorker(s, w, st.assistantManagers ?? [])
          );
          const workerAll = st.sales.filter((s) =>
            isSaleAttributedToWorker(s, w, st.assistantManagers ?? [])
          );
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

        const recentReceipts = sortSalesNewestFirst(st.sales)
          .slice(0, 40)
          .map((s) => ({
            receiptNumber: s.receiptNumber,
            createdAt: s.createdAt,
            soldBy: s.workerName,
            paymentMethod: s.mobileMoneyProvider ?? s.paymentMethod,
            totalAmount: s.totalAmount,
            amountTendered: s.amountTendered,
            changeDue: s.changeDue,
            items: s.items.map((i) => ({
              name: i.name,
              qty: i.quantity,
              subtotal: i.subtotal,
            })),
          }));

          const expensesToday = (st.expenses ?? []).filter((ex) =>
          isSameDay(ex.createdAt)
        );
        const totalExpensesToday = expensesToday.reduce(
          (sum, ex) => sum + ex.amount,
          0
        );
        const cashDrawerExpensesToday = expensesToday
          .filter((ex) => ex.paidFrom === 'Cash Drawer')
          .reduce((sum, ex) => sum + ex.amount, 0);

        return {
          storeName: st.storeConfig.storeName,
          location: st.storeConfig.location,
          currency: st.storeConfig.currency,
          dailyRevenueTarget: dailyTarget,
          assistantManagers: (st.assistantManagers ?? []).map((am) => ({
            fullName: am.fullName,
            contact: am.contact,
          })),
          summaryToday: {
            revenue: todayRevenue,
            salesCount: todaySales.length,
            cashTotal: cashToday,
            expectedCashInDrawer: cashToday - cashDrawerExpensesToday,
            expensesToday: totalExpensesToday,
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
  }, [stores, activeStoreId]);

  const smartNudges = useMemo(() => {
    const list: Array<{
      id: string;
      tone: 'warning' | 'info' | 'success';
      title: string;
      prompt: string;
    }> = [];

    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    const isYesterday = (iso: string) => {
      const d = new Date(iso);
      return (
        d.getFullYear() === yesterday.getFullYear() &&
        d.getMonth() === yesterday.getMonth() &&
        d.getDate() === yesterday.getDate()
      );
    };

    let totalLowItems = 0;
    let firstLowStoreName = '';
    for (const st of stores) {
      let storeLow = 0;
      for (const p of st.products) {
        const stock = st.branches.reduce(
          (sum, b) => sum + (p.stockByBranch[b.id] ?? 0),
          0
        );
        if (stock <= p.lowStockThreshold) {
          storeLow += 1;
        }
      }
      if (storeLow > 0) {
        totalLowItems += storeLow;
        if (!firstLowStoreName) firstLowStoreName = st.storeConfig.storeName;
      }
    }

    if (totalLowItems > 0) {
      list.push({
        id: 'low-stock',
        tone: 'warning',
        title:
          stores.length > 1
            ? `${totalLowItems} items low on stock (check ${firstLowStoreName})`
            : `${totalLowItems} ${totalLowItems === 1 ? 'item' : 'items'} running low on stock`,
        prompt: 'Which items are low on stock and need restocking first?',
      });
    }

    // Mobile Money trend vs yesterday or share today
    for (const st of stores) {
      const todaySales = st.sales.filter((s) => isSameDay(s.createdAt));
      const yesterdaySales = st.sales.filter((s) => isYesterday(s.createdAt));
      const todayMomo = todaySales
        .filter((s) => s.paymentMethod === 'Mobile Money')
        .reduce((sum, s) => sum + s.totalAmount, 0);
      const yesterdayMomo = yesterdaySales
        .filter((s) => s.paymentMethod === 'Mobile Money')
        .reduce((sum, s) => sum + s.totalAmount, 0);
      const todayTotal = todaySales.reduce((sum, s) => sum + s.totalAmount, 0);

      if (yesterdayMomo > 0 && todayMomo > yesterdayMomo) {
        const pctUp = Math.round(((todayMomo - yesterdayMomo) / yesterdayMomo) * 100);
        if (pctUp >= 5) {
          list.push({
            id: `momo-up-${st.id}`,
            tone: 'info',
            title: `Mobile Money is up ${pctUp}% at ${st.storeConfig.storeName}`,
            prompt: `Explain today's Mobile Money surge at ${st.storeConfig.storeName}`,
          });
          break;
        }
      } else if (todayTotal > 0 && todayMomo > 0) {
        const momoShare = Math.round((todayMomo / todayTotal) * 100);
        list.push({
          id: `momo-share-${st.id}`,
          tone: 'info',
          title: `Mobile Money is ${momoShare}% of ${st.storeConfig.storeName} sales today`,
          prompt: `Compare Cash vs Mobile Money at ${st.storeConfig.storeName} today`,
        });
        break;
      }
    }

    // Cash drawer & profit check nudge if any sales or expenses happened today
    const totalSalesToday = stores.reduce(
      (sum, st) => sum + st.sales.filter((s) => isSameDay(s.createdAt)).length,
      0
    );
    const totalExpensesToday = stores.reduce(
      (sum, st) =>
        sum + (st.expenses ?? []).filter((ex) => isSameDay(ex.createdAt)).length,
      0
    );
    if (totalSalesToday > 0 || totalExpensesToday > 0) {
      list.push({
        id: 'cash-audit',
        tone: 'success',
        title: `Audit today's cash drawer & net profit (${totalSalesToday} ${
          totalSalesToday === 1 ? 'sale' : 'sales'
        })`,
        prompt: 'Balance my books, check net profit and cash drawer today',
      });
    }

    // Daily target nudge if missing
    const storeWithoutTarget = stores.find(
      (st) => !st.storeConfig.dailyTarget || st.storeConfig.dailyTarget <= 0
    );
    if (storeWithoutTarget && list.length < 3) {
      list.push({
        id: 'set-target',
        tone: 'info',
        title: `Set a daily revenue target for ${storeWithoutTarget.storeConfig.storeName}`,
        prompt: `Suggest and set a daily revenue target for ${storeWithoutTarget.storeConfig.storeName}`,
      });
    }

    return list.slice(0, 3);
  }, [stores]);

  const resolveTargetStore = (storeNameHint?: unknown): StoreWorkspace => {
    if (typeof storeNameHint === 'string' && storeNameHint.trim()) {
      const q = storeNameHint.trim().toLowerCase();
      const matched = stores.find(
        (s) =>
          s.storeConfig.storeName.toLowerCase().includes(q) ||
          s.branches.some((b) => b.name.toLowerCase().includes(q))
      );
      if (matched) return matched;
    }
    return stores.find((s) => s.id === activeStoreId) ?? stores[0];
  };

  const executeSingleTool = (
    call: GeminiFunctionCall
  ): { result: Record<string, unknown>; actionLabel?: string } => {
    const args = call.args ?? {};

    switch (call.name) {
      case 'add_worker': {
        const store = resolveTargetStore(args.storeName);
        const branchId = store.branches[0]?.id ?? '';
        const fullName = String(args.fullName ?? '').trim();
        const role: WorkerRole =
          String(args.role ?? '').toLowerCase() === 'supervisor'
            ? 'Supervisor'
            : 'Cashier';
        let pin = String(args.pin ?? '').replace(/\D/g, '').slice(0, 4);

        if (!fullName) {
          return { result: { ok: false, error: 'Worker full name is required.' } };
        }
        if (
          store.workers.some(
            (w) =>
              w.branchId === branchId &&
              w.fullName.trim().toLowerCase() === fullName.toLowerCase()
          )
        ) {
          return {
            result: {
              ok: false,
              error: `A worker named "${fullName}" already exists in ${store.storeConfig.storeName}.`,
            },
          };
        }
        if (!/^\d{4}$/.test(pin)) {
          // Generate a clean unused 4-digit PIN
          const used = new Set(store.workers.map((w) => w.pin));
          let candidate = 1001;
          while (used.has(String(candidate)) && candidate < 9999) {
            candidate += 1;
          }
          pin = String(candidate);
        } else if (
          store.workers.some((w) => w.branchId === branchId && w.pin === pin)
        ) {
          return {
            result: {
              ok: false,
              error: `That PIN is already used by another worker in ${store.storeConfig.storeName}. Ask the manager for a different 4-digit PIN.`,
            },
          };
        }

        onAddWorker(
          {
            fullName,
            branchId,
            role,
            pin,
            status: 'Active',
          },
          store.id
        );

        return {
          result: {
            ok: true,
            storeName: store.storeConfig.storeName,
            fullName,
            role,
          },
          actionLabel: `Added ${fullName} (${role})`,
        };
      }

      case 'update_worker_status': {
        const store = resolveTargetStore(args.storeName);
        const query = String(args.workerName ?? '').trim().toLowerCase();
        const nextStatus: WorkerStatus =
          String(args.status ?? '').toLowerCase() === 'suspended'
            ? 'Suspended'
            : 'Active';
        const worker = store.workers.find((w) =>
          w.fullName.toLowerCase().includes(query)
        );
        if (!worker) {
          return {
            result: {
              ok: false,
              error: `Could not find a worker named "${args.workerName}" in ${store.storeConfig.storeName}.`,
            },
          };
        }
        onUpdateWorker(worker.id, { status: nextStatus }, store.id);
        return {
          result: {
            ok: true,
            workerName: worker.fullName,
            status: nextStatus,
            storeName: store.storeConfig.storeName,
          },
          actionLabel: `${
            nextStatus === 'Active' ? 'Activated' : 'Suspended'
          } ${worker.fullName}`,
        };
      }

      case 'add_product': {
        const store = resolveTargetStore(args.storeName);
        const branchId = store.branches[0]?.id ?? '';
        const name = String(args.name ?? '').trim();
        const category = String(args.category ?? 'General').trim() || 'General';
        const costPrice = Math.max(1, Math.round(Number(args.costPrice) || 0));
        const sellingPrice = Math.max(
          1,
          Math.round(Number(args.sellingPrice) || 0)
        );
        const initialStock = Math.max(
          0,
          Math.floor(Number(args.initialStock) || 0)
        );
        const lowStockThreshold = Math.max(
          1,
          Math.floor(Number(args.lowStockThreshold) || 10)
        );

        if (!name || costPrice <= 0 || sellingPrice <= 0) {
          return {
            result: {
              ok: false,
              error: 'Product name, buying price, and selling price are needed.',
            },
          };
        }

        const scopeKey = `${store.id}:${branchId}`;
        onAddProduct(
          {
            name,
            category,
            costPrice,
            sellingPrice,
            isQuickPick: false,
            lowStockThreshold,
            stockByBranch: { [branchId]: initialStock },
          },
          { [scopeKey]: initialStock }
        );

        return {
          result: {
            ok: true,
            storeName: store.storeConfig.storeName,
            name,
            category,
            costPrice,
            sellingPrice,
            initialStock,
            currency: store.storeConfig.currency,
          },
          actionLabel: `Added ${name} (${initialStock} in stock)`,
        };
      }

      case 'restock_product': {
        const store = resolveTargetStore(args.storeName);
        const branchId = store.branches[0]?.id ?? '';
        const query = String(args.productName ?? '').trim().toLowerCase();
        const qty = Math.max(1, Math.floor(Number(args.quantityToAdd) || 0));
        const product = store.products.find((p) =>
          p.name.toLowerCase().includes(query)
        );
        if (!product) {
          return {
            result: {
              ok: false,
              error: `Could not find "${args.productName}" in ${store.storeConfig.storeName}.`,
            },
          };
        }
        const beforeStock = product.stockByBranch[branchId] ?? 0;
        onRestockProduct(product.name, product.id, store.id, branchId, qty);
        return {
          result: {
            ok: true,
            productName: product.name,
            added: qty,
            previousStock: beforeStock,
            newStock: beforeStock + qty,
            storeName: store.storeConfig.storeName,
          },
          actionLabel: `Restocked ${product.name} (+${qty})`,
        };
      }

      case 'update_product_price': {
        const store = resolveTargetStore(args.storeName);
        const query = String(args.productName ?? '').trim().toLowerCase();
        const product = store.products.find((p) =>
          p.name.toLowerCase().includes(query)
        );
        if (!product) {
          return {
            result: {
              ok: false,
              error: `Could not find product "${args.productName}".`,
            },
          };
        }
        const patch: Partial<Product> = {};
        if (args.sellingPrice !== undefined && Number(args.sellingPrice) > 0) {
          patch.sellingPrice = Math.round(Number(args.sellingPrice));
        }
        if (args.costPrice !== undefined && Number(args.costPrice) > 0) {
          patch.costPrice = Math.round(Number(args.costPrice));
        }
        if (Object.keys(patch).length === 0) {
          return { result: { ok: false, error: 'No valid new price given.' } };
        }
        onUpdateProduct(product.id, patch);
        return {
          result: {
            ok: true,
            productName: product.name,
            updatedSellingPrice: patch.sellingPrice ?? product.sellingPrice,
            updatedCostPrice: patch.costPrice ?? product.costPrice,
            currency: store.storeConfig.currency,
          },
          actionLabel: `Updated price for ${product.name}`,
        };
      }

      case 'set_store_target': {
        const store = resolveTargetStore(args.storeName);
        const dailyTarget = Math.max(
          0,
          Math.round(Number(args.dailyTarget) || 0)
        );
        onUpdateStoreTarget(store.id, dailyTarget);
        return {
          result: {
            ok: true,
            storeName: store.storeConfig.storeName,
            dailyTarget,
            currency: store.storeConfig.currency,
          },
          actionLabel: `Set ${store.storeConfig.storeName} target to ${formatCurrency(
            dailyTarget,
            store.storeConfig.currency
          )}`,
        };
      }

      case 'assign_assistant_manager': {
        const store = resolveTargetStore(args.storeName);
        const branchId = store.branches[0]?.id ?? '';
        const query = String(args.personName ?? '').trim();
        if (!query) {
          return { result: { ok: false, error: 'Person name is required.' } };
        }

        const matchedWorker = store.workers.find((w) =>
          w.fullName.toLowerCase().includes(query.toLowerCase())
        );

        const fullName = matchedWorker ? matchedWorker.fullName : query;
        const contact =
          typeof args.contact === 'string' && args.contact.trim()
            ? args.contact.trim()
            : '';
        const pinCandidate = String(args.pin ?? '')
          .replace(/\D/g, '')
          .slice(0, 4);
        const pin = /^\d{4}$/.test(pinCandidate)
          ? pinCandidate
          : matchedWorker?.pin ?? '1001';

        onAssignAssistantManagers([
          {
            storeId: store.id,
            branchId: matchedWorker?.branchId || branchId,
            ...(matchedWorker ? { workerId: matchedWorker.id } : {}),
            fullName,
            contact,
            pin,
          },
        ]);

        return {
          result: {
            ok: true,
            storeName: store.storeConfig.storeName,
            assistantManager: fullName,
            contact: contact || 'PIN sign-in',
          },
          actionLabel: `Assigned ${fullName} as Assistant Mgr`,
        };
      }

      case 'run_books_audit': {
        const targetStores =
          typeof args.storeName === 'string' && args.storeName.trim()
            ? [resolveTargetStore(args.storeName)]
            : stores;

        const audits = targetStores.map((st) => {
          const todaySales = st.sales.filter((s) => isSameDay(s.createdAt));
          const cashToday = todaySales
            .filter((s) => s.paymentMethod === 'Cash')
            .reduce((sum, s) => sum + s.totalAmount, 0);
          const mtnToday = todaySales
            .filter(
              (s) =>
                s.paymentMethod === 'Mobile Money' &&
                s.mobileMoneyProvider === 'MTN MoMo'
            )
            .reduce((sum, s) => sum + s.totalAmount, 0);
          const airtelToday = todaySales
            .filter(
              (s) =>
                s.paymentMethod === 'Mobile Money' &&
                s.mobileMoneyProvider === 'Airtel Money'
            )
            .reduce((sum, s) => sum + s.totalAmount, 0);

          let receiptMismatches: string[] = [];
          let totalCostToday = 0;
          let unlistedSoldToday: Array<{ name: string; qty: number; total: number }> = [];

          const prodById = new Map(st.products.map((p) => [p.id, p]));
          const prodByName = new Map(
            st.products.map((p) => [p.name.trim().toLowerCase(), p])
          );

          for (const sale of todaySales) {
            const expectedChange = Math.max(
              0,
              sale.amountTendered - sale.totalAmount
            );
            if (Math.abs(expectedChange - sale.changeDue) > 1) {
              receiptMismatches.push(sale.receiptNumber);
            }
            for (const item of sale.items) {
              if (item.isUnlisted) {
                unlistedSoldToday.push({
                  name: item.name,
                  qty: item.quantity,
                  total: item.subtotal,
                });
              }
              const prod =
                (item.productId ? prodById.get(item.productId) : undefined) ??
                prodByName.get(item.name.trim().toLowerCase());
              const unitCost = prod
                ? prod.costPrice
                : Math.round(item.unitPrice * 0.78);
              totalCostToday += unitCost * item.quantity;
            }
          }

          const revenueToday = todaySales.reduce(
            (sum, s) => sum + s.totalAmount,
            0
          );
          const estimatedProfitToday = Math.max(0, revenueToday - totalCostToday);

          const outOfStock = st.products
            .filter((p) =>
              st.branches.every((b) => (p.stockByBranch[b.id] ?? 0) <= 0)
            )
            .map((p) => p.name);
          const lowStock = st.products
            .filter((p) => {
              const total = st.branches.reduce(
                (sum, b) => sum + (p.stockByBranch[b.id] ?? 0),
                0
              );
              return total > 0 && total <= p.lowStockThreshold;
            })
            .map((p) => ({
              name: p.name,
              left: st.branches.reduce(
                (sum, b) => sum + (p.stockByBranch[b.id] ?? 0),
                0
              ),
            }));

          const staffCashMap = new Map<
            string,
            { name: string; cashToHandIn: number; momoCollected: number; receipts: number }
          >();
          for (const sale of todaySales) {
            const entry = staffCashMap.get(sale.workerId) ?? {
              name: sale.workerName,
              cashToHandIn: 0,
              momoCollected: 0,
              receipts: 0,
            };
            entry.receipts += 1;
            if (sale.paymentMethod === 'Cash') {
              entry.cashToHandIn += sale.totalAmount;
            } else {
              entry.momoCollected += sale.totalAmount;
            }
            staffCashMap.set(sale.workerId, entry);
          }

          return {
            storeName: st.storeConfig.storeName,
            currency: st.storeConfig.currency,
            receiptsCheckedToday: todaySales.length,
            booksBalanced: receiptMismatches.length === 0,
            receiptMismatches,
            totalSalesToday: revenueToday,
            cashToCountInDrawer: cashToday,
            mtnMomoToCheck: mtnToday,
            airtelMoneyToCheck: airtelToday,
            estimatedProfitToday,
            unlistedItemsSoldToday: unlistedSoldToday,
            outOfStockItems: outOfStock,
            lowStockItems: lowStock,
            staffAccountability: Array.from(staffCashMap.values()),
          };
        });

        return {
          result: { ok: true, audits },
          actionLabel: 'Completed books audit',
        };
      }

      default:
        return {
          result: { ok: false, error: `Unknown action "${call.name}".` },
        };
    }
  };

  const apiBaseUrl = (
    (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ''
  )
    .trim()
    .replace(/\/+$/, '');

  const callAiChatEndpoint = async (payload: Record<string, unknown>) => {
    let res: Response;
    try {
      res = await fetch(`${apiBaseUrl}/api/ai/ma-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error(
        'Could not reach the AI server (/api/ai/ma-chat). Ensure the Node server is running or set VITE_API_BASE_URL.'
      );
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      if (res.status >= 500) {
        throw new Error(
          'AI server is temporarily busy or restarting. Please try again in a moment.'
        );
      }
      throw new Error(
        'AI server endpoint (/api/ai/ma-chat) could not be reached. Deploy with the /api serverless functions (Vercel) or run with the Node server (npm start or npm run dev).'
      );
    }

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Unable to get AI response.');
    }
    return data as {
      type: 'tool_calls' | 'message';
      functionCalls?: GeminiFunctionCall[];
      modelContent?: unknown;
      reply?: string;
    };
  };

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
      let currentResponse = await callAiChatEndpoint({
        managerName,
        message: text,
        history: priorHistory,
        storeContext: fullStoreContext,
      });

      let finalReply = '';
      const executedActions: string[] = [];

      const conversationContents: unknown[] = [
        ...priorHistory.map((m) => ({
          role: m.role,
          parts: [{ text: m.text }],
        })),
        { role: 'user', parts: [{ text }] },
      ];

      let rounds = 0;
      while (
        currentResponse.type === 'tool_calls' &&
        Array.isArray(currentResponse.functionCalls) &&
        rounds < 3
      ) {
        rounds += 1;
        const functionResponseParts = currentResponse.functionCalls.map(
          (fc) => {
            const outcome = executeSingleTool(fc);
            if (outcome.actionLabel) {
              executedActions.push(outcome.actionLabel);
            }
            return {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: outcome.result,
              },
            };
          }
        );

        if (currentResponse.modelContent) {
          conversationContents.push(currentResponse.modelContent);
        }
        conversationContents.push({
          role: 'user',
          parts: functionResponseParts,
        });

        currentResponse = await callAiChatEndpoint({
          managerName,
          contents: conversationContents,
          storeContext: fullStoreContext,
        });
      }

      finalReply = (currentResponse.reply ?? '').trim();
      if (!finalReply && executedActions.length > 0) {
        finalReply = `Done: ${executedActions.join(', ')}.`;
      }

      const replyId = `model-${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: replyId,
          role: 'model',
          text: finalReply,
          ...(executedActions.length > 0 ? { actions: executedActions } : {}),
        },
      ]);
      setRevealedCount(0);
      setAnimatingMsgId(replyId);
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
        'Compare my stores today',
        'Balance books & audit today',
        'Which store needs restocking first?',
      ];
    }
    return [
      'How is my store doing today?',
      'Balance my books & audit today',
      'Which items need restocking?',
    ];
  }, [stores.length]);

  const firstName = managerName.trim().split(/\s+/)[0] || managerName;

  if (!isOpen) {
    const topNudge = smartNudges[0];
    const floatingTrigger = (
      <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 sm:bottom-5 sm:right-5 z-[60] flex items-center gap-2.5 [transform:translate3d(0,0,0)]">
        {topNudge && !nudgeBannerDismissed && (
          <div className="hidden sm:flex items-center gap-1.5 rounded-full border border-white/[0.14] bg-[#1C1C1E]/95 backdrop-blur-xl pl-3 pr-1.5 py-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.65)] max-w-[260px]">
            <button
              type="button"
              onClick={() => {
                setIsOpen(true);
                setIsMinimized(false);
                sendMessage(topNudge.prompt);
              }}
              className="text-[11px] font-medium text-[#E5E5EA] hover:text-white truncate text-left"
              title={topNudge.title}
            >
              {topNudge.title}
            </button>
            <button
              type="button"
              onClick={() => setNudgeBannerDismissed(true)}
              aria-label="Dismiss AI nudge"
              className="rounded-full p-1 text-[#86868B] hover:text-white hover:bg-white/[0.08] shrink-0"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setIsOpen(true);
              setIsMinimized(false);
            }}
            aria-label={
              smartNudges.length > 0
                ? `Open AI Management Assistant (${smartNudges.length} smart ${
                    smartNudges.length === 1 ? 'nudge' : 'nudges'
                  })`
                : 'Open AI Management Assistant'
            }
            title="AI Management"
            className="h-12 w-12 rounded-full border border-white/[0.14] bg-[#1C1C1E]/95 backdrop-blur-xl text-white shadow-[0_8px_30px_rgba(0,0,0,0.65)] hover:bg-[#252528] hover:border-white/[0.26] hover:scale-[1.03] active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 flex items-center justify-center touch-manipulation"
          >
            <AiManagementIcon className="h-5 w-5" />
          </button>
          {smartNudges.length > 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-1 -right-1 h-5 min-w-5 px-1 rounded-full bg-[#FF9F0A] text-black text-[10px] font-bold flex items-center justify-center shadow-sm"
            >
              {smartNudges.length}
            </span>
          )}
        </div>
      </div>
    );
    return typeof document !== 'undefined'
      ? createPortal(floatingTrigger, document.body)
      : floatingTrigger;
  }

  if (isMinimized) {
    const minimizedBar = (
      <div className="fixed bottom-[env(safe-area-inset-bottom,0px)] right-4 sm:right-5 z-[60] w-72 rounded-t-xl border border-b-0 border-white/[0.12] bg-[#1C1C1E] shadow-2xl flex items-center justify-between px-4 py-2.5 [transform:translate3d(0,0,0)]">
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
    return typeof document !== 'undefined'
      ? createPortal(minimizedBar, document.body)
      : minimizedBar;
  }

  const chatWindow = (
    <div
      role="dialog"
      aria-label="AI Management Assistant"
      className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 right-3 sm:left-auto sm:bottom-5 sm:right-5 z-[70] sm:w-[430px] h-[min(520px,80dvh)] rounded-2xl border border-white/[0.12] bg-[#141416] shadow-[0_20px_60px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden [transform:translate3d(0,0,0)]"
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
                setAnimatingMsgId(null);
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

      {/* ChatGPT-style Interior */}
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
              ? `${stores[0]?.storeConfig.storeName} · Ask questions or tell me to add staff, stock & audit books`
              : `${stores.length} stores · Ask questions or tell me to add staff, stock & audit books`}
          </p>

          {/* Centered ChatGPT-like Input Bar */}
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
              placeholder="Ask anything or give a task..."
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

          {error && <p className="mt-3 text-xs text-[#FF453A]">{error}</p>}

          {smartNudges.length > 0 && (
            <div className="w-full mt-4 space-y-1.5 text-left">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#86868B] px-1">
                Smart Nudges
              </p>
              {smartNudges.map((nudge) => (
                <button
                  key={nudge.id}
                  type="button"
                  onClick={() => sendMessage(nudge.prompt)}
                  className="w-full flex items-center justify-between gap-2 rounded-xl border border-white/[0.09] bg-[#1C1C1E] px-3 py-2 text-xs text-white hover:border-[#0A84FF]/60 hover:bg-[#252528] transition-colors text-left"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        nudge.tone === 'warning'
                          ? 'bg-[#FF9F0A]'
                          : nudge.tone === 'success'
                          ? 'bg-[#30D158]'
                          : 'bg-[#0A84FF]'
                      }`}
                    />
                    <span className="truncate">{nudge.title}</span>
                  </span>
                  <ArrowUp className="h-3.5 w-3.5 text-[#86868B] rotate-45 shrink-0" />
                </button>
              ))}
            </div>
          )}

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
            {messages.map((msg) => {
              const isCurrentlyAnimating = animatingMsgId === msg.id;
              const displayedText = isCurrentlyAnimating
                ? msg.text.slice(0, revealedCount)
                : msg.text;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl bg-[#2C2C2E] px-3.5 py-2.5 text-sm text-white leading-relaxed">
                      {msg.text}
                    </div>
                  ) : (
                    <div className="w-full space-y-2">
                      {msg.actions && msg.actions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.actions.map((act, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#30D158]/30 bg-[#30D158]/10 px-2.5 py-1 text-[11px] font-medium text-[#30D158]"
                            >
                              <Check className="h-3 w-3 shrink-0" />
                              {act}
                            </span>
                          ))}
                        </div>
                      )}
                      <FormattedAiText
                        text={displayedText}
                        isAnimating={isCurrentlyAnimating}
                      />
                    </div>
                  )}
                </div>
              );
            })}

            {isLoading && (
              <div className="flex items-center gap-2 text-xs text-[#86868B]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0A84FF]" />
                <span>Working on it...</span>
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
                placeholder="Ask or tell me what to do..."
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

  return typeof document !== 'undefined'
    ? createPortal(chatWindow, document.body)
    : chatWindow;
};
