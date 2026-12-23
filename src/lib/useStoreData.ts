import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SaleRecord, StoreWorkspace } from '../types/pos';
import {
  loadCloudOpsOverlay,
  extractStoreOpsOverlay,
  saveCloudOpsOverlay,
  type CloudOpsOverlay,
  type CloudOpsStoreOverlay,
} from './cloudWorkspaceAdapter';
import { fetchManagerStoreSnapshot, sendManagerStoreOp } from './managerApi';
import { fetchWorkerStoreSnapshot, getApprovalToken, loadWorkerSession, sendWorkerStoreOp } from './terminalApi';
import {
  diffStore,
  keepUnsentSales,
  productToData,
  readOutbox,
  snapshotToOverlay,
  StoreSync,
  type OpAuth,
  type StoreSnapshot,
} from './storeSync';

const POLL_MS = 15_000;
const LEGACY_BACKUP_PREFIX = 'pos_legacy_till_backup_v1:';

interface Options {
  /** Where the on-device copy is kept (null = nobody signed in). */
  storageKey: string | null;
  stores: Array<{ id: string; branches: Array<{ id: string; name: string }> }>;
  activeStoreId: string | null;
  toStores: (overlay: CloudOpsOverlay) => StoreWorkspace[];
  /** Who is acting right now. */
  auth: OpAuth | null;
  /** Manager signed in on this device, if any. */
  managerId: string | null;
  readAs: 'manager' | 'worker';
  notifyError: (message: string) => void;
}

/** Store data typed in before it moved to the database, with something worth keeping. */
function hasLegacyData(o: CloudOpsStoreOverlay | undefined): o is CloudOpsStoreOverlay {
  return Boolean(
    o && !o.synced && [o.products, o.sales, o.shifts, o.expenses, o.customers].some((list) => (list?.length ?? 0) > 0)
  );
}

export function useStoreData(options: Options) {
  const { storageKey, stores, activeStoreId, auth, managerId } = options;
  const latest = useRef(options);
  latest.current = options;

  const overlayRef = useRef<CloudOpsOverlay>({ stores: {} });
  const [overlay, setState] = useState<CloudOpsOverlay>(overlayRef.current);
  const loadedKey = useRef<string | null>(null);

  const setOverlay = useCallback((next: CloudOpsOverlay | ((prev: CloudOpsOverlay) => CloudOpsOverlay)) => {
    const value = typeof next === 'function' ? next(overlayRef.current) : next;
    overlayRef.current = value;
    setState(value);
  }, []);

  if (loadedKey.current !== storageKey) {
    loadedKey.current = storageKey;
    overlayRef.current = storageKey ? loadCloudOpsOverlay(storageKey) : { stores: {} };
  }
  useEffect(() => setState(overlayRef.current), [storageKey]);

  const importing = useRef(new Set<string>());

  const applySnapshot = useCallback(
    (sync: StoreSync, storeId: string, snapshot: StoreSnapshot) => {
      const opts = latest.current;
      const key = opts.storageKey;
      const store = opts.stores.find((s) => s.id === storeId);
      if (!key || !store) return;
      const current = overlayRef.current.stores[storeId];

      if (hasLegacyData(current)) {
        if (importing.current.has(storeId)) return;
        try {
          const backupKey = `${LEGACY_BACKUP_PREFIX}${key}:${storeId}`;
          if (!localStorage.getItem(backupKey)) localStorage.setItem(backupKey, JSON.stringify(current));
        } catch {
          opts.notifyError('This device is out of storage space, so its older data could not be moved yet.');
          return;
        }
        const products = (current.products ?? []).filter((p) => p.name.trim() && p.sellingPrice > 0);
        // A move that was cut off halfway carries on; products already there are skipped.
        const movingKey = `pos_legacy_move_started_v1:${key}:${storeId}`;
        const unfinished = localStorage.getItem(movingKey) !== null;
        if (opts.readAs === 'manager' && opts.managerId && products.length > 0 && (snapshot.products.length === 0 || unfinished)) {
          importing.current.add(storeId);
          localStorage.setItem(movingKey, '1');
          const owner: OpAuth = { kind: 'manager', userId: opts.managerId };
          const branchIds = store.branches.map((b) => b.id);
          void (async () => {
            for (let i = 0; i < products.length; i += 200) {
              await sync.submit(storeId, owner, {
                kind: 'products.import',
                data: { products: products.slice(i, i + 200).map((p) => productToData(p, branchIds)) },
              });
            }
            localStorage.removeItem(movingKey);
            const live = overlayRef.current;
            setOverlay({ stores: { ...live.stores, [storeId]: { ...live.stores[storeId], synced: true } } });
          })()
            .catch((error: unknown) =>
              opts.notifyError(error instanceof Error ? `Products not moved yet: ${error.message}` : 'Products not moved yet.')
            )
            .finally(() => {
              importing.current.delete(storeId);
              void sync.refresh(storeId, true);
            });
          return;
        }
      }

      const fresh = keepUnsentSales(snapshotToOverlay(snapshot, store.branches), current, readOutbox());
      const next: CloudOpsOverlay = {
        stores: { ...overlayRef.current.stores, [storeId]: { ...current, ...fresh, offlineQueue: [], synced: true } },
      };
      saveCloudOpsOverlay(key, next);
      setOverlay(next);
    },
    [setOverlay]
  );

  const [sync] = useState(() => {
    const engine: StoreSync = new StoreSync(
      {
        send: (op) => (op.auth.kind === 'manager' ? sendManagerStoreOp(op) : sendWorkerStoreOp(op)),
        snapshot: (storeId, version) =>
          latest.current.readAs === 'manager'
            ? fetchManagerStoreSnapshot(storeId, version)
            : fetchWorkerStoreSnapshot(version),
      },
      {
        canSend: (op) =>
          op.auth.kind === 'manager'
            ? op.auth.userId === latest.current.managerId
            : latest.current.storageKey !== null && loadWorkerSession()?.session.worker?.id === op.auth.workerId,
        onRejected: (op, message) =>
          latest.current.notifyError(op.kind === 'sale.create' ? `An offline sale was not accepted: ${message}` : message),
        onSnapshot: (storeId, snapshot) => applySnapshot(engine, storeId, snapshot),
      }
    );
    return engine;
  });

  // Read on sign-in, then keep up: often for the open store, slower for the rest.
  const storeKey = stores.map((s) => `${s.id}:${s.branches.length}`).join('|');
  useEffect(() => {
    if (!storageKey || !storeKey) return;
    let tick = 0;
    const refreshAll = () => {
      void sync.flush();
      for (const s of latest.current.stores) void sync.refresh(s.id);
    };
    for (const s of latest.current.stores) void sync.refresh(s.id, true);
    void sync.flush();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || navigator.onLine === false) return;
      tick += 1;
      const active = latest.current.activeStoreId;
      if (readOutbox().length > 0) void sync.flush();
      for (const s of latest.current.stores) {
        if (s.id === active || tick % 4 === 0) void sync.refresh(s.id);
      }
    }, POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && refreshAll();
    window.addEventListener('online', refreshAll);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', refreshAll);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [sync, storageKey, storeKey]);

  const updateStores = useCallback(
    (updater: (prev: StoreWorkspace[]) => StoreWorkspace[]) => {
      const { storageKey: key, toStores, auth: owner, notifyError } = latest.current;
      if (!key) return;
      const before = toStores(overlayRef.current);
      const after = updater(before);
      const nextStores = { ...overlayRef.current.stores };
      for (const st of after) {
        const old = before.find((s) => s.id === st.id);
        if (old === st) continue;
        const synced = nextStores[st.id]?.synced;
        if (old && owner && synced) {
          try {
            sync.enqueue(st.id, owner, diffStore(old, st, getApprovalToken));
          } catch {
            notifyError('This device is out of storage space. The change was not saved.');
            return;
          }
        }
        nextStores[st.id] = { ...extractStoreOpsOverlay(st), ...(synced ? { synced } : {}) };
      }
      const next = { stores: nextStores };
      saveCloudOpsOverlay(key, next);
      setOverlay(next);
    },
    [setOverlay, sync]
  );

  const sell = useCallback(
    (storeId: string, sale: SaleRecord) => {
      const { auth: owner } = latest.current;
      if (!owner) throw new Error('Sign in again to sell.');
      if (!overlayRef.current.stores[storeId]?.synced) {
        throw new Error('Still loading your products from the database. Try again in a moment.');
      }
      return sync.sell(storeId, owner, sale);
    },
    [sync]
  );

  return useMemo(
    () => ({ overlay, setOverlay, updateStores, sell, sync, ready: Boolean(auth) || Boolean(managerId) }),
    [overlay, setOverlay, updateStores, sell, sync, auth, managerId]
  );
}
