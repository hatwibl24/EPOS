import React, { useEffect, useState } from 'react';
import { AvatarIcon, avatarLabel } from './Avatars';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  ShieldCheck,
  Store,
  X,
} from 'lucide-react';
import {
  AppFont,
  AppTheme,
  Branch,
  ManagerProfile,
  PaymentMethod,
  StoreConfig,
  StoreWorkspace,
} from '../types/pos';

interface ManagerSettingsViewProps {
  manager: ManagerProfile;
  managerOwnedStores: StoreWorkspace[];
  activeStoreId: string;
  storeConfig: StoreConfig;
  branches?: Branch[];
  primaryBranchPhone: string;
  theme: AppTheme;
  font: AppFont;
  onBackToOverview: () => void;
  onSelectOwnedStore: (storeId: string) => void;
  onChangeTheme?: (theme: AppTheme) => void;
  onChangeFont?: (font: AppFont) => void;
  onUpdateStorePaymentMethods?: (
    storeId: string,
    methods: PaymentMethod[]
  ) => void;
  onUpdateStoreDetails?: (
    storeId: string,
    patch: {
      storeName?: string;
      storePhone?: string;
      location?: string;
      receiptFooterMessage?: string;
      autoPrintReceipt?: boolean;
      showStoreContactOnReceipt?: boolean;
    }
  ) => void;
  onUpdateStoreCheckoutRules?: (
    storeId: string,
    patch: {
      dailyTarget?: number;
      lowStockThresholdDefault?: number;
      vatEnabled?: boolean;
      vatRate?: number;
    }
  ) => void;
  onUpdateStoreHardwareSetup?: (
    storeId: string,
    patch: {
      cameraBarcodeScanner?: boolean;
      barcodeReader?: boolean;
      thermalPrinter?: boolean;
    }
  ) => void;
  onUpdateManagerSecurity?: (patch: {
    email?: string;
    pin?: string;
  }) => Promise<void> | void;
  isCloudMode?: boolean;
  onUpdateManagerProfile?: (patch: {
    displayName: string;
    phone?: string;
  }) => Promise<void> | void;
  onAddBranchToStore?: (
    storeId: string,
    branch: { name: string; location: string; phone?: string }
  ) => Promise<void> | void;
  onOpenLocalPreview?: () => void;
  /** Live site: opens the change-email dialog (6-digit codes to current and new email). */
  onChangeEmail?: () => void;
  /** Live site: change password with an emailed security code. */
  onChangePassword?: () => void;
  managerAvatarKey?: string | null;
  onChangeAvatar?: () => void;
  onResetDemoData: () => void;
  onDeleteStore?: (storeId: string) => void;
}

const DEFAULT_RECEIPT_FOOTER =
  'Thank you for shopping with us! Goods once sold are not returnable.';

const THEME_PREVIEWS: Array<{
  id: AppTheme;
  label: string;
  bg: string;
  barBg: string;
  cardBg: string;
  borderColor: string;
  linePrimary: string;
  lineMuted: string;
}> = [
  {
    id: 'dark',
    label: 'Dark',
    bg: '#000000',
    barBg: '#141414',
    cardBg: '#141414',
    borderColor: '#2C2C2E',
    linePrimary: '#F5F5F7',
    lineMuted: '#52525B',
  },
  {
    id: 'midnight',
    label: 'Midnight',
    bg: '#0B1120',
    barBg: '#0F172A',
    cardBg: '#162033',
    borderColor: '#1E293B',
    linePrimary: '#E2E8F0',
    lineMuted: '#475569',
  },
  {
    id: 'light',
    label: 'Light',
    bg: '#F8FAFC',
    barBg: '#FFFFFF',
    cardBg: '#FFFFFF',
    borderColor: '#E2E8F0',
    linePrimary: '#0F172A',
    lineMuted: '#94A3B8',
  },
];

const FONT_OPTIONS: Array<{
  id: AppFont;
  label: string;
  fontFamily: string;
}> = [
  {
    id: 'dm-sans',
    label: 'DM Sans',
    fontFamily: "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'inter',
    label: 'Inter',
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'poppins',
    label: 'Poppins',
    fontFamily: "'Poppins', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'mono',
    label: 'Monospace',
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
  },
];

const ToggleSwitch: React.FC<{
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}> = ({ id, checked, onChange, ariaLabel }) => (
  <button
    id={id}
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
      checked
        ? 'bg-[#10B981] border-[#10B981]'
        : 'bg-white/[0.08] border-white/[0.15]'
    }`}
  >
    <span
      aria-hidden="true"
      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
        checked ? 'translate-x-5' : 'translate-x-1'
      }`}
    />
  </button>
);

export const ManagerSettingsView: React.FC<ManagerSettingsViewProps> = ({
  manager,
  managerOwnedStores,
  activeStoreId,
  storeConfig,
  branches = [],
  primaryBranchPhone,
  theme,
  font,
  onBackToOverview,
  onSelectOwnedStore,
  onChangeTheme,
  onChangeFont,
  onUpdateStorePaymentMethods,
  onUpdateStoreDetails,
  onUpdateStoreCheckoutRules,
  onUpdateStoreHardwareSetup,
  onUpdateManagerSecurity,
  isCloudMode = false,
  onUpdateManagerProfile,
  onChangeEmail,
  onChangePassword,
  managerAvatarKey,
  onChangeAvatar,
  onAddBranchToStore,
  onOpenLocalPreview,
  onResetDemoData,
  onDeleteStore,
}) => {
  // Card 1 state (synced to active store)
  const [storeNameDraft, setStoreNameDraft] = useState(storeConfig.storeName);
  const [storePhoneDraft, setStorePhoneDraft] = useState(
    storeConfig.storePhone ?? primaryBranchPhone ?? ''
  );
  const [storeLocationDraft, setStoreLocationDraft] = useState(storeConfig.location);
  const [receiptFooterDraft, setReceiptFooterDraft] = useState(
    storeConfig.receiptFooterMessage ?? DEFAULT_RECEIPT_FOOTER
  );
  const [autoPrintDraft, setAutoPrintDraft] = useState(
    Boolean(storeConfig.autoPrintReceipt)
  );
  const [showContactOnReceiptDraft, setShowContactOnReceiptDraft] = useState(
    storeConfig.showStoreContactOnReceipt ?? true
  );
  const [storeProfileError, setStoreProfileError] = useState('');

  // Card 2 state (synced to active store)
  const [dailyTargetDraft, setDailyTargetDraft] = useState(
    String(storeConfig.dailyTarget ?? 0)
  );
  const [lowStockDraft, setLowStockDraft] = useState(
    String(storeConfig.lowStockThresholdDefault ?? 5)
  );
  const [vatEnabledDraft, setVatEnabledDraft] = useState(
    Boolean(storeConfig.vatEnabled)
  );
  const [vatRateDraft, setVatRateDraft] = useState(
    String(storeConfig.vatRate ?? 18)
  );
  const [cameraScannerDraft, setCameraScannerDraft] = useState(
    storeConfig.hardwareSetup?.cameraBarcodeScanner ?? true
  );
  const [barcodeReaderDraft, setBarcodeReaderDraft] = useState(
    storeConfig.hardwareSetup?.barcodeReader ?? true
  );

  // Card 3 state (Manager Account & Security)
  const [emailDraft, setEmailDraft] = useState(manager.contact);
  const [emailStatus, setEmailStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const isCloudSecurityMode = Boolean(isCloudMode || onUpdateManagerProfile);
  const [pinDraft, setPinDraft] = useState(() =>
    isCloudSecurityMode ? '' : manager.pin
  );
  const [showOverridePin, setShowOverridePin] = useState(false);
  const [pinSaving, setPinSaving] = useState(false);
  const [pinStatus, setPinStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Cloud-optional Manager Profile & Branch state
  const [profileNameDraft, setProfileNameDraft] = useState(manager.fullName);
  const [profilePhoneDraft, setProfilePhoneDraft] = useState(manager.phone ?? '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileStatus, setProfileStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchLocation, setNewBranchLocation] = useState('');
  const [newBranchPhone, setNewBranchPhone] = useState('');
  const [branchSaving, setBranchSaving] = useState(false);
  const [branchStatus, setBranchStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Card 5 state (Danger Zone)
  const [confirmResetDemo, setConfirmResetDemo] = useState(false);
  const [deleteTargetStoreId, setDeleteTargetStoreId] = useState(activeStoreId);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  // Global saved banner
  const [savedBanner, setSavedBanner] = useState('');

  const showSaved = (msg: string) => {
    setSavedBanner(msg);
    window.setTimeout(() => {
      setSavedBanner((prev) => (prev === msg ? '' : prev));
    }, 2600);
  };

  useEffect(() => {
    setStoreNameDraft(storeConfig.storeName);
    setStorePhoneDraft(storeConfig.storePhone ?? primaryBranchPhone ?? '');
    setStoreLocationDraft(storeConfig.location);
    setReceiptFooterDraft(
      storeConfig.receiptFooterMessage ?? DEFAULT_RECEIPT_FOOTER
    );
    setAutoPrintDraft(Boolean(storeConfig.autoPrintReceipt));
    setShowContactOnReceiptDraft(storeConfig.showStoreContactOnReceipt ?? true);
    setStoreProfileError('');

    setDailyTargetDraft(String(storeConfig.dailyTarget ?? 0));
    setLowStockDraft(String(storeConfig.lowStockThresholdDefault ?? 5));
    setVatEnabledDraft(Boolean(storeConfig.vatEnabled));
    setVatRateDraft(String(storeConfig.vatRate ?? 18));
    setCameraScannerDraft(storeConfig.hardwareSetup?.cameraBarcodeScanner ?? true);
    setBarcodeReaderDraft(storeConfig.hardwareSetup?.barcodeReader ?? true);

    setDeleteTargetStoreId(activeStoreId);
    setShowDeleteModal(false);
  }, [activeStoreId, storeConfig, primaryBranchPhone]);

  useEffect(() => {
    setEmailDraft(manager.contact);
    setPinDraft(isCloudSecurityMode ? '' : manager.pin);
    setProfileNameDraft(manager.fullName);
    setProfilePhoneDraft(manager.phone ?? '');
  }, [manager.contact, manager.pin, manager.fullName, manager.phone, isCloudSecurityMode]);

  const handleSaveManagerProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateManagerProfile) return;
    const cleanName = profileNameDraft.trim();
    if (!cleanName) {
      setProfileStatus({ type: 'err', text: 'Display name cannot be empty.' });
      return;
    }
    setProfileSaving(true);
    setProfileStatus(null);
    try {
      await onUpdateManagerProfile({
        displayName: cleanName,
        phone: profilePhoneDraft.trim() || undefined,
      });
      setProfileStatus({ type: 'ok', text: 'Manager profile saved' });
      showSaved('Manager profile updated');
    } catch (err) {
      setProfileStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save profile.',
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddBranchToStore) return;
    const cleanName = newBranchName.trim();
    const cleanLocation = newBranchLocation.trim();
    if (!cleanName || !cleanLocation) {
      setBranchStatus({
        type: 'err',
        text: 'Enter both a branch name and location.',
      });
      return;
    }
    setBranchSaving(true);
    setBranchStatus(null);
    try {
      await onAddBranchToStore(activeStoreId, {
        name: cleanName,
        location: cleanLocation,
        phone: newBranchPhone.trim() || undefined,
      });
      setNewBranchName('');
      setNewBranchLocation('');
      setNewBranchPhone('');
      setBranchStatus({ type: 'ok', text: `Branch "${cleanName}" added` });
      showSaved(`Added branch ${cleanName}`);
    } catch (err) {
      setBranchStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to add branch.',
      });
    } finally {
      setBranchSaving(false);
    }
  };

  const handleSaveStoreDetails = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = storeNameDraft.trim();
    const cleanLocation = storeLocationDraft.trim();
    if (!cleanName) {
      setStoreProfileError('Store name cannot be empty.');
      return;
    }
    if (!cleanLocation) {
      setStoreProfileError('Store address / location cannot be empty.');
      return;
    }
    setStoreProfileError('');
    onUpdateStoreDetails?.(activeStoreId, {
      storeName: cleanName,
      storePhone: storePhoneDraft.trim(),
      location: cleanLocation,
      receiptFooterMessage: receiptFooterDraft.trim() || DEFAULT_RECEIPT_FOOTER,
      autoPrintReceipt: autoPrintDraft,
      showStoreContactOnReceipt: showContactOnReceiptDraft,
    });
    showSaved('Store details & receipt settings saved');
  };

  const handleSaveCheckoutRules = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTarget = Math.max(0, Math.round(Number(dailyTargetDraft) || 0));
    const parsedThreshold = Math.max(
      0,
      Math.round(Number(lowStockDraft) || 0)
    );
    const parsedVat = Math.min(
      100,
      Math.max(0, Number(vatRateDraft) || 0)
    );
    onUpdateStoreCheckoutRules?.(activeStoreId, {
      dailyTarget: parsedTarget,
      lowStockThresholdDefault: parsedThreshold,
      vatEnabled: vatEnabledDraft,
      vatRate: parsedVat,
    });
    showSaved('Checkout, tax & inventory rules saved');
  };

  const handleUpdateEmail = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = emailDraft.trim();
    const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
    const isValidPhone = /^\+?[0-9\s-]{9,15}$/.test(trimmed);
    if (!isValidEmail && !isValidPhone) {
      setEmailStatus({
        type: 'err',
        text: 'Enter a valid email address or phone number.',
      });
      return;
    }
    onUpdateManagerSecurity?.({ email: trimmed });
    setEmailStatus({ type: 'ok', text: 'Manager email updated' });
    showSaved('Manager email updated');
  };

  const handleUpdatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinSaving) return;
    const cleanPin = pinDraft.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinStatus({
        type: 'err',
        text: 'Override PIN must be exactly 4 digits.',
      });
      return;
    }
    setPinSaving(true);
    setPinStatus(null);
    try {
      await onUpdateManagerSecurity?.({ pin: cleanPin });
      if (isCloudSecurityMode) {
        setPinDraft('');
        setShowOverridePin(false);
      }
      setPinStatus({ type: 'ok', text: 'Override PIN updated' });
      showSaved('Manager override PIN updated');
    } catch (err) {
      setPinStatus({
        type: 'err',
        text:
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : 'Unable to update override PIN.',
      });
    } finally {
      setPinSaving(false);
    }
  };

  const currentPaymentMethods = storeConfig.acceptedPaymentMethods ?? [
    'Cash',
    'Mobile Money',
    'Card',
  ];

  const storeToDeleteName =
    managerOwnedStores.find((s) => s.id === deleteTargetStoreId)?.storeConfig
      .storeName ?? storeConfig.storeName;

  return (
    <section
      aria-label="Manager settings"
      className="max-w-3xl mx-auto px-4 sm:px-6 pb-28 space-y-6"
    >
      {/* Sticky / Clean Header with Global Store Switcher */}
      <div className="sticky top-0 z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 pt-1 pb-4 bg-[#000000]/90 backdrop-blur-md border-b border-white/[0.06] space-y-3">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackToOverview}
            className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Overview
          </button>

          {savedBanner && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1 text-[11px] font-medium text-[#10B981]"
            >
              <Check className="h-3 w-3" aria-hidden="true" />
              {savedBanner}
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
              Settings
            </h1>
            <p className="text-xs sm:text-sm text-[#86868B] mt-1">
              Manage your stores, account security, checkout rules, and appearance
            </p>
          </div>

          <div className="shrink-0">
            <label htmlFor="settings-global-store-select" className="sr-only">
              Active store
            </label>
            <div className="relative inline-flex items-center w-full sm:w-auto">
              <Store
                className="h-3.5 w-3.5 text-[#0A84FF] absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <select
                id="settings-global-store-select"
                aria-label="Active store for settings"
                value={activeStoreId}
                onChange={(e) => onSelectOwnedStore(e.target.value)}
                className="w-full sm:w-auto min-w-[210px] rounded-xl bg-[#141414] border border-white/[0.12] pl-9 pr-8 py-2.5 text-xs sm:text-sm font-medium text-white focus:outline-none focus:border-[#0A84FF]"
              >
                {managerOwnedStores.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.storeConfig.storeName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Card 1: Store Profile & Receipt Setup (Per Selected Store) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#141414] p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-base font-display font-semibold text-white">
            Store Profile &amp; Receipt Setup
          </h2>
          <p className="text-xs text-[#86868B] mt-0.5">
            Editing store identity and receipt formatting for{' '}
            <span className="text-[#A1A1A6] font-medium">
              {storeConfig.storeName}
            </span>
          </p>
        </div>

        <form onSubmit={handleSaveStoreDetails} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="settings-store-name"
                className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
              >
                Store Name
              </label>
              <input
                id="settings-store-name"
                type="text"
                value={storeNameDraft}
                onChange={(e) => setStoreNameDraft(e.target.value)}
                placeholder="Shop name"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
            </div>

            <div>
              <label
                htmlFor="settings-store-phone"
                className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
              >
                Store Phone Number
              </label>
              <input
                id="settings-store-phone"
                type="tel"
                value={storePhoneDraft}
                onChange={(e) => setStorePhoneDraft(e.target.value)}
                placeholder="e.g. +256 700 123456"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="settings-store-location"
              className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
            >
              Store Address / Location
            </label>
            <input
              id="settings-store-location"
              type="text"
              value={storeLocationDraft}
              onChange={(e) => setStoreLocationDraft(e.target.value)}
              placeholder="Shop location"
              className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
            />
          </div>

          <div className="pt-4 border-t border-white/[0.08] space-y-4">
            <h3 className="text-xs font-semibold text-[#A1A1A6]">
              Receipt Settings
            </h3>

            <div>
              <label
                htmlFor="settings-receipt-footer"
                className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
              >
                Receipt Footer Message
              </label>
              <input
                id="settings-receipt-footer"
                type="text"
                value={receiptFooterDraft}
                onChange={(e) => setReceiptFooterDraft(e.target.value)}
                placeholder={DEFAULT_RECEIPT_FOOTER}
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
            </div>

            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-black/30 px-4">
              <div className="flex items-center justify-between gap-4 py-3">
                <label
                  htmlFor="toggle-auto-print"
                  className="text-xs sm:text-sm text-white cursor-pointer"
                >
                  Auto-print receipt after checkout
                </label>
                <ToggleSwitch
                  id="toggle-auto-print"
                  ariaLabel="Auto-print receipt after checkout"
                  checked={autoPrintDraft}
                  onChange={(next) => {
                    setAutoPrintDraft(next);
                    onUpdateStoreDetails?.(activeStoreId, {
                      autoPrintReceipt: next,
                    });
                    showSaved(
                      next ? 'Auto-print enabled' : 'Auto-print disabled'
                    );
                  }}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-3">
                <label
                  htmlFor="toggle-show-contact"
                  className="text-xs sm:text-sm text-white cursor-pointer"
                >
                  Show store phone &amp; address on receipt
                </label>
                <ToggleSwitch
                  id="toggle-show-contact"
                  ariaLabel="Show store phone and address on receipt"
                  checked={showContactOnReceiptDraft}
                  onChange={(next) => {
                    setShowContactOnReceiptDraft(next);
                    onUpdateStoreDetails?.(activeStoreId, {
                      showStoreContactOnReceipt: next,
                    });
                    showSaved('Receipt header display updated');
                  }}
                />
              </div>
            </div>
          </div>

          {storeProfileError && (
            <p className="text-xs font-medium text-[#FF453A]">
              {storeProfileError}
            </p>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className="rounded-xl bg-[#0A84FF] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0077ED] transition-colors whitespace-nowrap"
            >
              Save Store Details
            </button>
          </div>
        </form>

        {onAddBranchToStore && (
          <div className="pt-4 border-t border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#A1A1A6]">
                Store Branches ({branches.length})
              </h3>
            </div>

            {branches.length > 0 && (
              <div className="space-y-2">
                {branches.map((br, idx) => (
                  <div
                    key={br.id}
                    className="rounded-xl border border-white/[0.08] bg-black/30 px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-medium text-white truncate">
                        {br.name}
                      </p>
                      <p className="text-[11px] text-[#86868B] truncate">
                        {br.address || 'No location set'}
                        {br.phone ? ` · ${br.phone}` : ''}
                      </p>
                    </div>
                    {idx === 0 && (
                      <span className="shrink-0 rounded-lg border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-[#A1A1A6]">
                        Primary
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleAddBranch} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="settings-branch-name"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Branch Name
                  </label>
                  <input
                    id="settings-branch-name"
                    type="text"
                    value={newBranchName}
                    onChange={(e) => {
                      setNewBranchName(e.target.value);
                      setBranchStatus(null);
                    }}
                    placeholder="e.g. Cargo Wing"
                    className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-branch-location"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Branch Location
                  </label>
                  <input
                    id="settings-branch-location"
                    type="text"
                    value={newBranchLocation}
                    onChange={(e) => {
                      setNewBranchLocation(e.target.value);
                      setBranchStatus(null);
                    }}
                    placeholder="e.g. Terminal 2"
                    className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-branch-phone"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Branch Phone (optional)
                  </label>
                  <input
                    id="settings-branch-phone"
                    type="tel"
                    value={newBranchPhone}
                    onChange={(e) => setNewBranchPhone(e.target.value)}
                    placeholder="+256 700 000000"
                    className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
              </div>
              {branchStatus && (
                <p
                  className={`text-xs font-medium ${
                    branchStatus.type === 'ok'
                      ? 'text-[#10B981]'
                      : 'text-[#FF453A]'
                  }`}
                >
                  {branchStatus.text}
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={branchSaving}
                  className="rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                >
                  {branchSaving ? 'Adding...' : 'Add Branch'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Card 2: Checkout, Tax & Inventory Rules (Per Selected Store) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#141414] p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-base font-display font-semibold text-white">
            Checkout, Tax &amp; Inventory Rules
          </h2>
          <p className="text-xs text-[#86868B] mt-0.5">
            Accepted tenders, daily targets, low-stock alerts, and VAT configuration
          </p>
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#A1A1A6]">
            Accepted Payment Methods
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {(['Cash', 'Mobile Money', 'Card', 'Credit'] as PaymentMethod[]).map(
              (method) => {
                const enabled = currentPaymentMethods.includes(method);
                return (
                  <button
                    key={method}
                    type="button"
                    aria-pressed={enabled}
                    onClick={() => {
                      if (!onUpdateStorePaymentMethods) return;
                      const next = enabled
                        ? currentPaymentMethods.filter((m) => m !== method)
                        : [...currentPaymentMethods, method];
                      if (next.length === 0) return;
                      onUpdateStorePaymentMethods(activeStoreId, next);
                      showSaved('Payment methods updated');
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-medium border transition-colors whitespace-nowrap ${
                      enabled
                        ? 'bg-[#10B981]/15 border-[#10B981]/60 text-white'
                        : 'bg-black/40 border-white/[0.1] text-[#86868B] hover:text-white'
                    }`}
                  >
                    {enabled && (
                      <Check
                        className="h-3.5 w-3.5 text-[#10B981] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    {method}
                  </button>
                );
              }
            )}
          </div>
        </div>

        <form onSubmit={handleSaveCheckoutRules} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="settings-daily-target"
                className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
              >
                Daily Revenue Target ({storeConfig.currency})
              </label>
              <input
                id="settings-daily-target"
                type="number"
                min="0"
                inputMode="numeric"
                value={dailyTargetDraft}
                onChange={(e) => setDailyTargetDraft(e.target.value)}
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
              />
            </div>

            <div>
              <label
                htmlFor="settings-low-stock-threshold"
                className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
              >
                Low-Stock Alert Threshold (units)
              </label>
              <input
                id="settings-low-stock-threshold"
                type="number"
                min="0"
                inputMode="numeric"
                value={lowStockDraft}
                onChange={(e) => setLowStockDraft(e.target.value)}
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <label
                  htmlFor="toggle-vat-enabled"
                  className="text-xs sm:text-sm font-medium text-white cursor-pointer block"
                >
                  Enable VAT / Sales Tax
                </label>
                <p className="text-[11px] text-[#86868B] mt-0.5">
                  Include VAT breakdown on receipts and checkout totals
                </p>
              </div>
              <ToggleSwitch
                id="toggle-vat-enabled"
                ariaLabel="Enable VAT or Sales Tax"
                checked={vatEnabledDraft}
                onChange={(next) => {
                  setVatEnabledDraft(next);
                  onUpdateStoreCheckoutRules?.(activeStoreId, {
                    vatEnabled: next,
                    vatRate: Math.min(
                      100,
                      Math.max(0, Number(vatRateDraft) || 18)
                    ),
                  });
                  showSaved(next ? 'VAT / Sales Tax enabled' : 'VAT disabled');
                }}
              />
            </div>

            {vatEnabledDraft && (
              <div className="pt-3 border-t border-white/[0.06] max-w-[200px]">
                <label
                  htmlFor="settings-vat-rate"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Tax Rate (%)
                </label>
                <input
                  id="settings-vat-rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  inputMode="decimal"
                  value={vatRateDraft}
                  onChange={(e) => setVatRateDraft(e.target.value)}
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
            )}
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-black/30 p-4 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <label
                  htmlFor="toggle-camera-scanner"
                  className="text-xs sm:text-sm font-medium text-white cursor-pointer block"
                >
                  Camera Barcode Scanner
                </label>
                <p className="text-[11px] text-[#86868B] mt-0.5">
                  Show camera Scan buttons on till and stock tools
                </p>
              </div>
              <ToggleSwitch
                id="toggle-camera-scanner"
                ariaLabel="Enable camera barcode scanner"
                checked={cameraScannerDraft}
                onChange={(next) => {
                  setCameraScannerDraft(next);
                  onUpdateStoreHardwareSetup?.(activeStoreId, {
                    cameraBarcodeScanner: next,
                  });
                  showSaved(
                    next
                      ? 'Camera barcode scanner enabled'
                      : 'Camera barcode scanner hidden'
                  );
                }}
              />
            </div>

            <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/[0.06]">
              <div>
                <label
                  htmlFor="toggle-barcode-reader"
                  className="text-xs sm:text-sm font-medium text-white cursor-pointer block"
                >
                  USB / Bluetooth Barcode Reader
                </label>
                <p className="text-[11px] text-[#86868B] mt-0.5">
                  Accept external handheld HID scanners directly on the till and product barcode fields
                </p>
              </div>
              <ToggleSwitch
                id="toggle-barcode-reader"
                ariaLabel="Enable USB and Bluetooth barcode reader"
                checked={barcodeReaderDraft}
                onChange={(next) => {
                  setBarcodeReaderDraft(next);
                  onUpdateStoreHardwareSetup?.(activeStoreId, {
                    barcodeReader: next,
                  });
                  showSaved(
                    next
                      ? 'Barcode reader enabled'
                      : 'Barcode reader disabled'
                  );
                }}
              />
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className="rounded-xl bg-[#0A84FF] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0077ED] transition-colors whitespace-nowrap"
            >
              Save Checkout Rules
            </button>
          </div>
        </form>
      </div>

      {/* Card 3: Manager Account & Security */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#141414] p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold text-white">
              Manager Account &amp; Security
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              Sign-in email and manager override PIN
            </p>
          </div>
          <ShieldCheck
            className="h-5 w-5 text-[#0A84FF] shrink-0"
            aria-hidden="true"
          />
        </div>

        {onUpdateManagerProfile && (
          <form
            onSubmit={handleSaveManagerProfile}
            className="space-y-3 pb-4 border-b border-white/[0.08]"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="settings-manager-name"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Display Name
                </label>
                <input
                  id="settings-manager-name"
                  type="text"
                  value={profileNameDraft}
                  onChange={(e) => {
                    setProfileNameDraft(e.target.value);
                    setProfileStatus(null);
                  }}
                  placeholder="Manager name"
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-manager-phone"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Phone Number
                </label>
                <input
                  id="settings-manager-phone"
                  type="tel"
                  value={profilePhoneDraft}
                  onChange={(e) => {
                    setProfilePhoneDraft(e.target.value);
                    setProfileStatus(null);
                  }}
                  placeholder="+256 700 000000"
                  className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
            </div>
            {profileStatus && (
              <p
                className={`text-xs font-medium ${
                  profileStatus.type === 'ok'
                    ? 'text-[#10B981]'
                    : 'text-[#FF453A]'
                }`}
              >
                {profileStatus.text}
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={profileSaving}
                className="rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                {profileSaving ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>
        )}

        {/* Profile icon (live site) */}
        {onChangeAvatar && (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <AvatarIcon avatarKey={managerAvatarKey} name={manager.fullName} size={40} />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#A1A1A6]">Profile icon</p>
                <p className="text-sm text-white truncate">
                  {managerAvatarKey ? avatarLabel(managerAvatarKey) : 'Not chosen yet'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onChangeAvatar}
              className="rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] px-4 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              Change Icon
            </button>
          </div>
        )}

        {/* Manager Email */}
        <form onSubmit={handleUpdateEmail} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="settings-manager-email"
              className="text-xs font-medium text-[#A1A1A6]"
            >
              Manager Email
            </label>
            <span className="text-[11px] text-[#86868B]">
              Current: <span className="text-white">{manager.contact}</span>
            </span>
          </div>
          {onUpdateManagerProfile ? (
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="settings-manager-email"
                type="text"
                readOnly
                value={manager.contact}
                className="flex-1 rounded-xl bg-black/40 border border-white/[0.08] px-3.5 py-2.5 text-sm text-[#A1A1A6] focus:outline-none cursor-not-allowed"
              />
              {onChangeEmail && (
                <button
                  type="button"
                  onClick={onChangeEmail}
                  className="rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] px-4 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                >
                  Change Email
                </button>
              )}
              {onChangePassword && (
                <button
                  type="button"
                  onClick={onChangePassword}
                  className="rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] px-4 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                >
                  Change Password
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="settings-manager-email"
                type="text"
                value={emailDraft}
                onChange={(e) => {
                  setEmailDraft(e.target.value);
                  setEmailStatus(null);
                }}
                placeholder="manager@store.com"
                className="flex-1 rounded-xl bg-black/60 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              />
              <button
                type="submit"
                className="rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] px-4 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                Update Email
              </button>
            </div>
          )}
          {emailStatus && (
            <p
              className={`text-xs font-medium ${
                emailStatus.type === 'ok' ? 'text-[#10B981]' : 'text-[#FF453A]'
              }`}
            >
              {emailStatus.text}
            </p>
          )}
        </form>

        {/* Manager Override PIN */}
        <form
          onSubmit={handleUpdatePin}
          className="space-y-2 pt-4 border-t border-white/[0.08]"
        >
          <label
            htmlFor="settings-manager-pin"
            className="block text-xs font-medium text-[#A1A1A6]"
          >
            Manager Override PIN
          </label>
          <p className="text-[11px] text-[#86868B]">
            Required when cashiers request approval for voids or refunds. Voids and refunds always require a manager or assistant manager PIN.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 sm:max-w-[220px]">
              <input
                id="settings-manager-pin"
                type={showOverridePin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={4}
                value={pinDraft}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                  setPinDraft(digits);
                  setPinStatus(null);
                }}
                placeholder="••••"
                className="w-full rounded-xl bg-black/60 border border-white/[0.12] pl-3.5 pr-10 py-2.5 text-sm font-mono tracking-[0.25em] text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
              />
              <button
                type="button"
                onClick={() => setShowOverridePin((v) => !v)}
                aria-label={showOverridePin ? 'Hide override PIN' : 'Show override PIN'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#86868B] hover:text-white transition-colors"
              >
                {showOverridePin ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <button
              type="submit"
              disabled={pinSaving}
              className="rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-60 px-4 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              {pinSaving ? 'Updating...' : 'Update PIN'}
            </button>
          </div>
          {pinStatus && (
            <p
              className={`text-xs font-medium ${
                pinStatus.type === 'ok' ? 'text-[#10B981]' : 'text-[#FF453A]'
              }`}
            >
              {pinStatus.text}
            </p>
          )}
        </form>
      </div>

      {/* Card 4: Appearance (iPhone / TikTok Style Visual Preview Cards) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#141414] p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-base font-display font-semibold text-white">
            Appearance
          </h2>
          <p className="text-xs text-[#86868B] mt-0.5">
            Customize workspace theme and typography
          </p>
        </div>

        <div className="space-y-2.5">
          <span className="block text-xs font-medium text-[#A1A1A6]">
            Theme
          </span>
          <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
            {THEME_PREVIEWS.map((opt) => {
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeTheme?.(opt.id)}
                  className={`group rounded-2xl p-2 sm:p-3 border text-left transition-all flex flex-col gap-2.5 ${
                    active
                      ? 'border-[#0A84FF] bg-[#0A84FF]/10 ring-1 ring-[#0A84FF]/40'
                      : 'border-white/[0.1] bg-black/40 hover:border-white/[0.24]'
                  }`}
                >
                  {/* Miniature UI Device Mockup Preview (inline colors so theme overrides don't invert it) */}
                  <div
                    aria-hidden="true"
                    className="w-full rounded-xl p-2 border space-y-1.5 overflow-hidden"
                    style={{
                      backgroundColor: opt.bg,
                      borderColor: opt.borderColor,
                    }}
                  >
                    {/* Tiny Top Bar */}
                    <div
                      className="flex items-center justify-between px-1.5 py-1 rounded-md border"
                      style={{
                        backgroundColor: opt.barBg,
                        borderColor: opt.borderColor,
                      }}
                    >
                      <span
                        className="h-1.5 w-6 rounded-full"
                        style={{ backgroundColor: opt.linePrimary }}
                      />
                      <div className="flex items-center gap-1">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: '#0A84FF' }}
                        />
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: '#10B981' }}
                        />
                      </div>
                    </div>

                    {/* Two Mock Stat Blocks */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <div
                        className="rounded-md p-1.5 border space-y-1"
                        style={{
                          backgroundColor: opt.cardBg,
                          borderColor: opt.borderColor,
                        }}
                      >
                        <span
                          className="block h-1 w-5 rounded-full"
                          style={{ backgroundColor: opt.lineMuted }}
                        />
                        <span
                          className="block h-2 w-8 rounded-sm"
                          style={{ backgroundColor: opt.linePrimary }}
                        />
                      </div>
                      <div
                        className="rounded-md p-1.5 border space-y-1"
                        style={{
                          backgroundColor: opt.cardBg,
                          borderColor: opt.borderColor,
                        }}
                      >
                        <span
                          className="block h-1 w-4 rounded-full"
                          style={{ backgroundColor: opt.lineMuted }}
                        />
                        <span
                          className="block h-2 w-7 rounded-sm"
                          style={{ backgroundColor: '#10B981' }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Theme Label + Radio Checkmark Circle */}
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <span
                      className={`text-xs font-semibold ${
                        active ? 'text-white' : 'text-[#A1A1A6] group-hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`h-4 w-4 sm:h-5 sm:w-5 rounded-full flex items-center justify-center border transition-colors shrink-0 ${
                        active
                          ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
                          : 'border-white/[0.25] bg-transparent'
                      }`}
                    >
                      {active && <Check className="h-2.5 w-2.5 sm:h-3 sm:w-3" />}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5 pt-2 border-t border-white/[0.08]">
          <span className="block text-xs font-medium text-[#A1A1A6]">
            Font Style
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {FONT_OPTIONS.map((opt) => {
              const active = font === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeFont?.(opt.id)}
                  style={{ fontFamily: opt.fontFamily }}
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#0A84FF]/15 border-[#0A84FF] text-white'
                      : 'bg-black/40 border-white/[0.1] text-[#A1A1A6] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Card 5: Data & Store Management (Danger Zone) */}
      <div className="rounded-2xl border border-[#FF453A]/30 bg-[#141414] p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-base font-display font-semibold text-white">
            Data &amp; Store Management
          </h2>
          <p className="text-xs text-[#86868B] mt-0.5">
            Clear store data or permanently remove a store workspace
          </p>
        </div>

        {/* Local demo only: on the live site sales are permanent records */}
        {!isCloudMode && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-white">
              Reset Sample Data
            </p>
            <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
              Clear sales and expenses or restore starter workspace defaults.
            </p>
          </div>

          {confirmResetDemo ? (
            <div className="flex items-center gap-3 shrink-0 self-start sm:self-auto">
              <span className="text-xs text-[#A1A1A6]">Restore defaults?</span>
              <button
                type="button"
                onClick={() => {
                  onResetDemoData();
                  setConfirmResetDemo(false);
                  showSaved('Sample data reset');
                }}
                className="rounded-lg bg-[#FF453A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#FF3B30]"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetDemo(false)}
                className="text-xs text-[#86868B] hover:text-white px-2 py-1.5"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmResetDemo(true)}
              className="rounded-xl border border-white/[0.14] bg-black/50 px-4 py-2 text-xs font-medium text-white hover:border-white/[0.3] self-start sm:self-auto shrink-0 whitespace-nowrap"
            >
              Clear store data
            </button>
          )}
        </div>
        )}

        {onOpenLocalPreview && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-white">
                Local Demo Workspace
              </p>
              <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                Preview the browser-local demo environment without modifying your cloud account.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenLocalPreview}
              className="rounded-xl border border-white/[0.14] bg-black/50 px-4 py-2 text-xs font-medium text-white hover:border-white/[0.3] self-start sm:self-auto shrink-0 whitespace-nowrap"
            >
              Open local demo workspace
            </button>
          </div>
        )}

        {/* Delete Store Row */}
        {onDeleteStore && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-[#FF453A]">
                Delete Store
              </p>
              <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                Permanently delete a store, its inventory, staff, and sales history.
              </p>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
              <select
                aria-label="Select store to delete"
                value={deleteTargetStoreId}
                onChange={(e) => setDeleteTargetStoreId(e.target.value)}
                className="rounded-xl bg-black/60 border border-white/[0.14] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#FF453A] max-w-[190px]"
              >
                {managerOwnedStores.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.storeConfig.storeName}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowDeleteModal(true)}
                className="rounded-xl border border-[#FF453A]/40 bg-[#FF453A]/15 px-3.5 py-2 text-xs font-semibold text-[#FF453A] hover:bg-[#FF453A]/25 transition-colors whitespace-nowrap"
              >
                Delete Store
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Delete Store Confirmation Modal (kept inside ManagerSettings section so scoped E2E queries match cleanly) */}
      {showDeleteModal && onDeleteStore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-store-modal-title"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#1C1C1E] border border-white/[0.12] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className="h-4 w-4 text-[#FF453A]"
                  aria-hidden="true"
                />
                <h2
                  id="delete-store-modal-title"
                  className="text-base font-semibold text-white"
                >
                  Delete Store
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                aria-label="Close delete confirmation"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4">
              <p className="text-sm text-[#A1A1A6] leading-relaxed">
                Are you sure you want to permanently delete{' '}
                <strong className="text-white">{storeToDeleteName}</strong>? All
                products, sales history, and worker accounts in this store will
                be removed.
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  className="rounded-xl px-4 py-2 text-xs sm:text-sm font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const idToDelete = deleteTargetStoreId || activeStoreId;
                    setShowDeleteModal(false);
                    onBackToOverview();
                    onDeleteStore(idToDelete);
                  }}
                  className="rounded-xl bg-[#FF453A] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#FF3B30]"
                >
                  Confirm Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
