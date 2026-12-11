import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  LogOut,
  MailCheck,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLoading } from '../contexts/LoadingContext';
import {
  createManagerBranch,
  createManagerBusiness,
  createManagerStore,
  fetchManagerWorkspace,
  generateIdempotencyKey,
  ManagerApiError,
  submitManagerOnboarding,
  updateManagerProfile,
  type CompleteOnboardingPayload,
  type ManagerWorkspaceDto,
  type OnboardingRecoveryDto,
} from '../lib/managerApi';
import { MIN_MANAGER_PASSWORD_LENGTH } from '../lib/supabaseAuthService';

interface CloudManagerPortalProps {
  onOpenLocalPreview: () => void;
}

interface ExtraBranchDraft {
  key: string;
  name: string;
  location: string;
  phone: string;
}

interface DraftIdempotencyRef {
  fingerprint: string;
  key: string;
}

const COMMON_CURRENCIES = ['UGX', 'KES', 'TZS', 'RWF', 'USD', 'EUR', 'GBP', 'NGN', 'ZAR'];

const RECOVERY_STEP_LABELS: Record<'profile' | 'business' | 'store' | 'branch', string> = {
  profile: 'Manager profile',
  business: 'Business record',
  store: 'Initial store',
  branch: 'Branch setup',
};

function useStableDraftKey(prefix: string) {
  const ref = useRef<DraftIdempotencyRef | null>(null);

  const getKeyForFingerprint = useCallback(
    (fingerprint: string): string => {
      if (ref.current && ref.current.fingerprint === fingerprint) {
        return ref.current.key;
      }
      const nextKey = generateIdempotencyKey(prefix);
      ref.current = { fingerprint, key: nextKey };
      return nextKey;
    },
    [prefix]
  );

  const resetKey = useCallback(() => {
    ref.current = null;
  }, []);

  return { getKeyForFingerprint, resetKey };
}

function getMetadataFullName(metadata: unknown): string {
  if (!metadata || typeof metadata !== 'object') return '';
  const record = metadata as Record<string, unknown>;
  const raw =
    typeof record.full_name === 'string'
      ? record.full_name
      : typeof record.name === 'string'
        ? record.name
        : '';
  return raw.trim().slice(0, 120);
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ManagerApiError) return error.message;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

export const CloudManagerPortal: React.FC<CloudManagerPortalProps> = ({
  onOpenLocalPreview,
}) => {
  const auth = useAuth();
  const loading = useLoading();

  // Signed-out auth form state
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [fullNameInput, setFullNameInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(
    null
  );
  const [confirmationNote, setConfirmationNote] = useState<string | null>(null);
  const authSubmittingRef = useRef(false);
  const [authBusy, setAuthBusy] = useState(false);

  // Authoritative backend workspace state (never populated from localStorage)
  const [workspace, setWorkspace] = useState<ManagerWorkspaceDto | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<{
    message: string;
    retryable: boolean;
    status: number;
  } | null>(null);

  // Initial onboarding form state
  const [obDisplayName, setObDisplayName] = useState('');
  const [obPhone, setObPhone] = useState('');
  const [obBusinessName, setObBusinessName] = useState('');
  const [obStoreName, setObStoreName] = useState('');
  const [obCurrency, setObCurrency] = useState('UGX');
  const [obInactivityMinutes, setObInactivityMinutes] = useState('3');
  const [obPrimaryBranchName, setObPrimaryBranchName] = useState('Main Branch');
  const [obPrimaryBranchLocation, setObPrimaryBranchLocation] = useState('');
  const [obPrimaryBranchPhone, setObPrimaryBranchPhone] = useState('');
  const [obExtraBranches, setObExtraBranches] = useState<ExtraBranchDraft[]>([]);
  const [obError, setObError] = useState<string | null>(null);
  const [obRecovery, setObRecovery] = useState<OnboardingRecoveryDto | null>(null);
  const obSubmittingRef = useRef(false);
  const [obBusy, setObBusy] = useState(false);
  const onboardingDraftKey = useStableDraftKey('onboard');

  // Active workspace selection
  const [selectedBusinessId, setSelectedBusinessId] = useState<string | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);

  // Active inline modal/panel inside workspace
  const [activeDialog, setActiveDialog] = useState<
    null | 'profile' | 'business' | 'store' | 'branch'
  >(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const dialogSubmittingRef = useRef(false);

  // Profile dialog fields
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editPhone, setEditPhone] = useState('');

  // New business dialog fields
  const [newBusinessName, setNewBusinessName] = useState('');
  const businessDraftKey = useStableDraftKey('biz');

  // New store dialog fields
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreCurrency, setNewStoreCurrency] = useState('UGX');
  const [newStoreInactivity, setNewStoreInactivity] = useState('3');
  const [includePrimaryBranch, setIncludePrimaryBranch] = useState(true);
  const [newStoreBranchName, setNewStoreBranchName] = useState('Main Branch');
  const [newStoreBranchLocation, setNewStoreBranchLocation] = useState('');
  const [newStoreBranchPhone, setNewStoreBranchPhone] = useState('');
  const storeDraftKey = useStableDraftKey('store');

  // New branch dialog fields
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchLocation, setNewBranchLocation] = useState('');
  const [newBranchPhone, setNewBranchPhone] = useState('');
  const [newBranchIsPrimary, setNewBranchIsPrimary] = useState(false);
  const branchDraftKey = useStableDraftKey('branch');

  const workspaceRequestSeqRef = useRef(0);

  const loadWorkspace = useCallback(
    async (options?: { forceRefreshToken?: boolean; mode?: 'bar' | 'blocking'; label?: string }) => {
      const seq = ++workspaceRequestSeqRef.current;
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      try {
        const snapshot = await loading.withLoading(
          () => fetchManagerWorkspace(Boolean(options?.forceRefreshToken)),
          {
            mode: options?.mode ?? 'bar',
            label: options?.label ?? 'Loading manager workspace...',
          }
        );
        if (seq !== workspaceRequestSeqRef.current) return;
        setWorkspace(snapshot);
        setObDisplayName((prev) =>
          prev.trim().length > 0
            ? prev
            : snapshot.profile?.displayName ?? getMetadataFullName(auth.user?.user_metadata)
        );
        setObPhone((prev) =>
          prev.trim().length > 0 ? prev : snapshot.profile?.phone ?? ''
        );
        if (snapshot.businesses.length > 0) {
          setSelectedBusinessId((current) =>
            current && snapshot.businesses.some((b) => b.id === current)
              ? current
              : snapshot.businesses[0].id
          );
        } else {
          setSelectedBusinessId(null);
        }
      } catch (error) {
        if (seq !== workspaceRequestSeqRef.current) return;
        const status = error instanceof ManagerApiError ? error.status : 0;
        const retryable = error instanceof ManagerApiError ? error.retryable : true;
        const message = extractErrorMessage(
          error,
          'Unable to load your manager workspace from the server.'
        );
        setWorkspaceError({ message, retryable, status });
      } finally {
        if (seq === workspaceRequestSeqRef.current) {
          setWorkspaceLoading(false);
        }
      }
    },
    [auth.user?.user_metadata, loading]
  );

  // Sync workspace strictly with the verified Supabase auth identity.
  const activeUserId = auth.user?.id ?? null;
  const activeEmailVerified = auth.emailVerified;

  useEffect(() => {
    if (!auth.isAuthReady) return;
    if (!activeUserId || !activeEmailVerified) {
      workspaceRequestSeqRef.current += 1;
      setWorkspace(null);
      setWorkspaceError(null);
      setWorkspaceLoading(false);
      setSelectedBusinessId(null);
      setSelectedStoreId(null);
      setActiveDialog(null);
      setObError(null);
      setObRecovery(null);
      onboardingDraftKey.resetKey();
      return;
    }

    setPendingConfirmationEmail(null);
    setConfirmationNote(null);
    setFormError(null);
    void loadWorkspace({ mode: 'blocking', label: 'Verifying your account...' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.isAuthReady, activeUserId, activeEmailVerified]);

  const selectedBusiness = useMemo(() => {
    if (!workspace || workspace.businesses.length === 0) return null;
    return (
      workspace.businesses.find((b) => b.id === selectedBusinessId) ??
      workspace.businesses[0]
    );
  }, [workspace, selectedBusinessId]);

  const selectedMembership = useMemo(() => {
    if (!workspace || !selectedBusiness) return null;
    return (
      workspace.memberships.find((m) => m.businessId === selectedBusiness.id) ?? null
    );
  }, [workspace, selectedBusiness]);

  const isSelectedBusinessOwner =
    selectedMembership?.status === 'active' &&
    selectedMembership.role === 'owner' &&
    selectedBusiness?.status === 'active';

  const businessStores = useMemo(() => {
    if (!workspace || !selectedBusiness) return [];
    return workspace.stores.filter((s) => s.businessId === selectedBusiness.id);
  }, [workspace, selectedBusiness]);

  useEffect(() => {
    if (businessStores.length === 0) {
      setSelectedStoreId(null);
      return;
    }
    setSelectedStoreId((current) =>
      current && businessStores.some((s) => s.id === current)
        ? current
        : businessStores[0].id
    );
  }, [businessStores]);

  const selectedStore = useMemo(() => {
    if (businessStores.length === 0) return null;
    return businessStores.find((s) => s.id === selectedStoreId) ?? businessStores[0];
  }, [businessStores, selectedStoreId]);

  const storeBranches = useMemo(() => {
    if (!workspace || !selectedStore) return [];
    return workspace.branches.filter(
      (br) =>
        br.businessId === selectedStore.businessId && br.storeId === selectedStore.id
    );
  }, [workspace, selectedStore]);

  const selectedStoreHasActivePrimary = useMemo(
    () => storeBranches.some((br) => br.isPrimary && br.status === 'active'),
    [storeBranches]
  );

  // --- Auth handlers ---

  const submitPasswordSignIn = async () => {
    if (authSubmittingRef.current) return;
    const email = emailInput.trim();
    if (!email || !passwordInput) {
      setFormError('Enter both your email address and password.');
      return;
    }
    authSubmittingRef.current = true;
    setAuthBusy(true);
    setFormError(null);
    auth.clearAuthError();
    try {
      await loading.withLoading(() => auth.signInWithPassword(email, passwordInput), {
        mode: 'blocking',
        label: 'Signing in...',
      });
      setPasswordInput('');
    } catch (error) {
      const message = extractErrorMessage(error, 'Unable to sign in.');
      setFormError(message);
    } finally {
      authSubmittingRef.current = false;
      setAuthBusy(false);
    }
  };

  const submitPasswordSignUp = async () => {
    if (authSubmittingRef.current) return;
    const email = emailInput.trim();
    const fullName = fullNameInput.trim();
    if (fullName.length < 2) {
      setFormError('Enter your full name (at least 2 characters).');
      return;
    }
    if (!email) {
      setFormError('Enter a valid email address.');
      return;
    }
    if (passwordInput.length < MIN_MANAGER_PASSWORD_LENGTH) {
      setFormError(
        `Password must be at least ${MIN_MANAGER_PASSWORD_LENGTH} characters long.`
      );
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setFormError('Passwords do not match.');
      return;
    }

    authSubmittingRef.current = true;
    setAuthBusy(true);
    setFormError(null);
    auth.clearAuthError();
    try {
      const result = await loading.withLoading(
        () =>
          auth.signUpWithPassword({
            email,
            password: passwordInput,
            fullName,
          }),
        {
          mode: 'blocking',
          label: 'Creating manager account...',
        }
      );
      setObDisplayName(fullName);
      setPasswordInput('');
      setConfirmPasswordInput('');
      if (result.needsEmailConfirmation && !result.session) {
        setPendingConfirmationEmail(email.toLowerCase());
        setConfirmationNote(
          result.possibleExistingAccount
            ? 'If this email is new, a confirmation link has been sent. If you already registered, switch to Sign In.'
            : 'We sent a confirmation link to your email address. Verify your inbox, then return here to sign in and complete business onboarding.'
        );
        loading.notifySuccess('Account request submitted. Check your inbox to verify your email.');
      }
    } catch (error) {
      const message = extractErrorMessage(error, 'Unable to create your account.');
      setFormError(message);
      loading.notifyError(message, {
        onRetry: () => {
          void submitPasswordSignUp();
        },
      });
    } finally {
      authSubmittingRef.current = false;
      setAuthBusy(false);
    }
  };

  const handleAuthSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (authTab === 'signin') {
      void submitPasswordSignIn();
    } else {
      void submitPasswordSignUp();
    }
  };

  const handleGoogleSignIn = async () => {
    if (authSubmittingRef.current) return;
    authSubmittingRef.current = true;
    setAuthBusy(true);
    setFormError(null);
    auth.clearAuthError();
    try {
      await loading.withLoading(() => auth.signInWithGoogle(), {
        mode: 'blocking',
        label: 'Redirecting to Google...',
      });
    } catch (error) {
      const message = extractErrorMessage(
        error,
        'Unable to start Google sign-in.'
      );
      setFormError(message);
    } finally {
      authSubmittingRef.current = false;
      setAuthBusy(false);
    }
  };

  const handleResendVerification = async (targetEmail: string) => {
    if (!targetEmail || authSubmittingRef.current) return;
    authSubmittingRef.current = true;
    setAuthBusy(true);
    setFormError(null);
    try {
      await loading.withLoading(() => auth.resendVerificationEmail(targetEmail), {
        mode: 'bar',
        label: 'Sending verification email...',
      });
      loading.notifySuccess('Verification email sent. Check your inbox and spam folder.');
    } catch (error) {
      const message = extractErrorMessage(
        error,
        'Unable to resend verification email.'
      );
      setFormError(message);
      loading.notifyError(message);
    } finally {
      authSubmittingRef.current = false;
      setAuthBusy(false);
    }
  };

  const handleCheckVerification = async () => {
    if (authSubmittingRef.current) return;
    authSubmittingRef.current = true;
    setAuthBusy(true);
    setFormError(null);
    try {
      const refreshed = await loading.withLoading(() => auth.refreshSession(), {
        mode: 'blocking',
        label: 'Checking verification status...',
      });
      if (!refreshed?.user?.email_confirmed_at) {
        setFormError(
          'Your email is still unverified. Click the link in your inbox, then check again.'
        );
      } else {
        loading.notifySuccess('Email verified. Loading your workspace...');
      }
    } catch (error) {
      setFormError(
        extractErrorMessage(
          error,
          'Unable to refresh verification status. Please sign in again.'
        )
      );
    } finally {
      authSubmittingRef.current = false;
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (authSubmittingRef.current) return;
    authSubmittingRef.current = true;
    setAuthBusy(true);
    try {
      await loading.withLoading(() => auth.signOut(), {
        mode: 'blocking',
        label: 'Signing out...',
      });
      setWorkspace(null);
      setWorkspaceError(null);
      setSelectedBusinessId(null);
      setSelectedStoreId(null);
      setActiveDialog(null);
      setObError(null);
      setObRecovery(null);
      onboardingDraftKey.resetKey();
      businessDraftKey.resetKey();
      storeDraftKey.resetKey();
      branchDraftKey.resetKey();
      loading.notifySuccess('Signed out of your manager account.');
    } catch (error) {
      const message = extractErrorMessage(error, 'Unable to sign out.');
      loading.notifyError(message, {
        onRetry: () => {
          void handleSignOut();
        },
      });
    } finally {
      authSubmittingRef.current = false;
      setAuthBusy(false);
    }
  };

  // --- Initial onboarding handler ---

  const addExtraBranchRow = () => {
    if (obExtraBranches.length >= 20) return;
    setObExtraBranches((prev) => [
      ...prev,
      {
        key: generateIdempotencyKey('row'),
        name: '',
        location: '',
        phone: '',
      },
    ]);
  };

  const updateExtraBranchRow = (
    key: string,
    field: 'name' | 'location' | 'phone',
    value: string
  ) => {
    setObExtraBranches((prev) =>
      prev.map((row) => (row.key === key ? { ...row, [field]: value } : row))
    );
  };

  const removeExtraBranchRow = (key: string) => {
    setObExtraBranches((prev) => prev.filter((row) => row.key !== key));
  };

  const submitOnboarding = async () => {
    if (obSubmittingRef.current || !workspace) return;

    const displayName = obDisplayName.trim();
    const businessName = obBusinessName.trim();
    const storeName = obStoreName.trim();
    const currency = obCurrency.trim().toUpperCase();
    const inactivityLockMinutes = Number.parseInt(obInactivityMinutes, 10);
    const branchName = obPrimaryBranchName.trim();
    const branchLocation = obPrimaryBranchLocation.trim();

    if (displayName.length < 2) {
      setObError('Enter your display name (at least 2 characters).');
      return;
    }
    if (businessName.length < 2) {
      setObError('Enter a business name (at least 2 characters).');
      return;
    }
    if (storeName.length < 2) {
      setObError('Enter a store name (at least 2 characters).');
      return;
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      setObError('Currency must be a 3-letter ISO code (for example UGX, KES, or USD).');
      return;
    }
    if (
      !Number.isInteger(inactivityLockMinutes) ||
      inactivityLockMinutes < 1 ||
      inactivityLockMinutes > 60
    ) {
      setObError('Auto-lock timer must be a whole number between 1 and 60 minutes.');
      return;
    }
    if (branchName.length < 2 || branchLocation.length < 2) {
      setObError('Enter both a primary branch name and location.');
      return;
    }

    const extraBranches = obExtraBranches.map((row) => ({
      name: row.name.trim(),
      location: row.location.trim(),
      ...(row.phone.trim() ? { phone: row.phone.trim() } : {}),
    }));
    for (let i = 0; i < extraBranches.length; i += 1) {
      if (extraBranches[i].name.length < 2 || extraBranches[i].location.length < 2) {
        setObError(
          `Complete both name and location for additional branch #${i + 1}, or remove it.`
        );
        return;
      }
    }

    const payload: CompleteOnboardingPayload = {
      profile: {
        displayName,
        ...(obPhone.trim() ? { phone: obPhone.trim() } : {}),
      },
      business: { name: businessName },
      store: {
        storeName,
        currency,
        inactivityLockMinutes,
      },
      branch: {
        name: branchName,
        location: branchLocation,
        ...(obPrimaryBranchPhone.trim() ? { phone: obPrimaryBranchPhone.trim() } : {}),
      },
      ...(extraBranches.length > 0 ? { extraBranches } : {}),
    };

    const fingerprint = JSON.stringify(payload);
    const idempotencyKey = onboardingDraftKey.getKeyForFingerprint(fingerprint);

    obSubmittingRef.current = true;
    setObBusy(true);
    setObError(null);

    try {
      const result = await loading.withLoading(
        () => submitManagerOnboarding(payload, idempotencyKey),
        {
          mode: 'blocking',
          label: obRecovery ? 'Resuming setup...' : 'Setting up your workspace...',
        }
      );
      onboardingDraftKey.resetKey();
      setObRecovery(null);
      setWorkspace({
        user: workspace.user,
        ...result.workspace,
      });
      setSelectedBusinessId(result.business.id);
      setSelectedStoreId(result.store.id);
      loading.notifySuccess(
        result.recovered
          ? 'Setup resumed and completed with no duplicate records.'
          : result.replayed
            ? 'Setup already completed — loaded your saved workspace.'
            : 'Business, store, and branch setup completed.'
      );
    } catch (error) {
      const message = extractErrorMessage(
        error,
        'Unable to finish onboarding. Your details are still here—please retry.'
      );
      setObError(message);
      if (error instanceof ManagerApiError && error.recovery) {
        setObRecovery(error.recovery);
      }
      if (error instanceof ManagerApiError && error.code === 'IDEMPOTENCY_KEY_REUSED') {
        onboardingDraftKey.resetKey();
      }
      loading.notifyError(message, {
        onRetry: () => {
          void submitOnboarding();
        },
        retryLabel: obRecovery ? 'Resume setup' : 'Retry',
      });
    } finally {
      obSubmittingRef.current = false;
      setObBusy(false);
    }
  };

  // --- Workspace mutation dialog handlers ---

  const openProfileDialog = () => {
    setEditDisplayName(workspace?.profile?.displayName ?? '');
    setEditPhone(workspace?.profile?.phone ?? '');
    setDialogError(null);
    setActiveDialog('profile');
  };

  const openBusinessDialog = () => {
    setNewBusinessName('');
    businessDraftKey.resetKey();
    setDialogError(null);
    setActiveDialog('business');
  };

  const openStoreDialog = () => {
    setNewStoreName('');
    setNewStoreCurrency('UGX');
    setNewStoreInactivity('3');
    setIncludePrimaryBranch(true);
    setNewStoreBranchName('Main Branch');
    setNewStoreBranchLocation('');
    setNewStoreBranchPhone('');
    storeDraftKey.resetKey();
    setDialogError(null);
    setActiveDialog('store');
  };

  const openBranchDialog = () => {
    setNewBranchName('');
    setNewBranchLocation('');
    setNewBranchPhone('');
    setNewBranchIsPrimary(!selectedStoreHasActivePrimary);
    branchDraftKey.resetKey();
    setDialogError(null);
    setActiveDialog('branch');
  };

  const closeDialog = () => {
    if (dialogBusy) return;
    setActiveDialog(null);
    setDialogError(null);
  };

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (dialogSubmittingRef.current || !workspace) return;
    const displayName = editDisplayName.trim();
    if (displayName.length < 2) {
      setDialogError('Display name must be at least 2 characters.');
      return;
    }
    dialogSubmittingRef.current = true;
    setDialogBusy(true);
    setDialogError(null);
    try {
      const updated = await loading.withLoading(
        () => updateManagerProfile({ displayName, phone: editPhone.trim() }),
        { mode: 'bar', label: 'Saving profile...' }
      );
      setWorkspace((prev) => (prev ? { ...prev, profile: updated } : prev));
      setActiveDialog(null);
      loading.notifySuccess('Manager profile updated.');
    } catch (error) {
      setDialogError(extractErrorMessage(error, 'Unable to update profile.'));
    } finally {
      dialogSubmittingRef.current = false;
      setDialogBusy(false);
    }
  };

  const handleCreateBusiness = async (event: React.FormEvent) => {
    event.preventDefault();
    if (dialogSubmittingRef.current) return;
    const name = newBusinessName.trim();
    if (name.length < 2) {
      setDialogError('Business name must be at least 2 characters.');
      return;
    }
    const idempotencyKey = businessDraftKey.getKeyForFingerprint(
      JSON.stringify({ name })
    );
    dialogSubmittingRef.current = true;
    setDialogBusy(true);
    setDialogError(null);
    try {
      const result = await loading.withLoading(
        () => createManagerBusiness({ name }, idempotencyKey),
        { mode: 'blocking', label: 'Creating business...' }
      );
      businessDraftKey.resetKey();
      const snapshot = await fetchManagerWorkspace();
      setWorkspace(snapshot);
      setSelectedBusinessId(result.business.id);
      setActiveDialog(null);
      loading.notifySuccess(
        result.replayed
          ? `Loaded existing business "${result.business.name}".`
          : `Created business "${result.business.name}".`
      );
    } catch (error) {
      setDialogError(extractErrorMessage(error, 'Unable to create business.'));
    } finally {
      dialogSubmittingRef.current = false;
      setDialogBusy(false);
    }
  };

  const handleCreateStore = async (event: React.FormEvent) => {
    event.preventDefault();
    if (dialogSubmittingRef.current || !selectedBusiness) return;
    const storeName = newStoreName.trim();
    const currency = newStoreCurrency.trim().toUpperCase();
    const inactivityLockMinutes = Number.parseInt(newStoreInactivity, 10);

    if (storeName.length < 2) {
      setDialogError('Store name must be at least 2 characters.');
      return;
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      setDialogError('Currency must be a 3-letter ISO code.');
      return;
    }
    if (
      !Number.isInteger(inactivityLockMinutes) ||
      inactivityLockMinutes < 1 ||
      inactivityLockMinutes > 60
    ) {
      setDialogError('Auto-lock timer must be between 1 and 60 minutes.');
      return;
    }

    const primaryBranch = includePrimaryBranch
      ? {
          name: newStoreBranchName.trim(),
          location: newStoreBranchLocation.trim(),
          ...(newStoreBranchPhone.trim() ? { phone: newStoreBranchPhone.trim() } : {}),
        }
      : undefined;

    if (
      primaryBranch &&
      (primaryBranch.name.length < 2 || primaryBranch.location.length < 2)
    ) {
      setDialogError('Enter both primary branch name and location, or uncheck the option.');
      return;
    }

    const payload = {
      storeName,
      currency,
      inactivityLockMinutes,
      ...(primaryBranch ? { primaryBranch } : {}),
    };
    const idempotencyKey = storeDraftKey.getKeyForFingerprint(
      JSON.stringify({ businessId: selectedBusiness.id, ...payload })
    );

    dialogSubmittingRef.current = true;
    setDialogBusy(true);
    setDialogError(null);
    try {
      const result = await loading.withLoading(
        () => createManagerStore(selectedBusiness.id, payload, idempotencyKey),
        { mode: 'blocking', label: 'Creating store...' }
      );
      storeDraftKey.resetKey();
      const snapshot = await fetchManagerWorkspace();
      setWorkspace(snapshot);
      setSelectedBusinessId(selectedBusiness.id);
      setSelectedStoreId(result.store.id);
      setActiveDialog(null);
      loading.notifySuccess(
        result.replayed
          ? `Loaded existing store "${result.store.storeName}".`
          : `Created store "${result.store.storeName}".`
      );
    } catch (error) {
      setDialogError(extractErrorMessage(error, 'Unable to create store.'));
    } finally {
      dialogSubmittingRef.current = false;
      setDialogBusy(false);
    }
  };

  const handleCreateBranch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (dialogSubmittingRef.current || !selectedBusiness || !selectedStore) return;
    const name = newBranchName.trim();
    const location = newBranchLocation.trim();
    if (name.length < 2 || location.length < 2) {
      setDialogError('Enter both branch name and location.');
      return;
    }
    const payload = {
      name,
      location,
      ...(newBranchPhone.trim() ? { phone: newBranchPhone.trim() } : {}),
      isPrimary: selectedStoreHasActivePrimary ? false : newBranchIsPrimary,
    };
    const idempotencyKey = branchDraftKey.getKeyForFingerprint(
      JSON.stringify({
        businessId: selectedBusiness.id,
        storeId: selectedStore.id,
        ...payload,
      })
    );

    dialogSubmittingRef.current = true;
    setDialogBusy(true);
    setDialogError(null);
    try {
      const result = await loading.withLoading(
        () =>
          createManagerBranch(
            selectedBusiness.id,
            selectedStore.id,
            payload,
            idempotencyKey
          ),
        { mode: 'blocking', label: 'Creating branch...' }
      );
      branchDraftKey.resetKey();
      const snapshot = await fetchManagerWorkspace();
      setWorkspace(snapshot);
      setActiveDialog(null);
      loading.notifySuccess(
        result.replayed
          ? `Loaded existing branch "${result.branch.name}".`
          : `Added branch "${result.branch.name}".`
      );
    } catch (error) {
      setDialogError(extractErrorMessage(error, 'Unable to add branch.'));
    } finally {
      dialogSubmittingRef.current = false;
      setDialogBusy(false);
    }
  };

  // --- View 1: Auth bootstrap ---
  if (!auth.isAuthReady) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#000000] px-4 text-[#F5F5F7]">
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#141416] p-6 text-center"
        >
          <p className="text-sm font-medium text-[#E5E5EA]">
            Restoring your manager session...
          </p>
        </div>
      </main>
    );
  }

  // --- View 2: Signed-out Sign In / Create Account ---
  if (!auth.user) {
    return (
      <main
        data-testid="cloud-manager-auth"
        className="flex min-h-dvh flex-col items-center justify-center bg-[#000000] px-4 py-10 text-[#F5F5F7]"
      >
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-2 text-center">
            <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-white/12 bg-[#141416] text-[#0A84FF]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
              Manager Account
            </h1>
            <p className="text-sm text-[#A1A1A6]">
              Sign in or create an owner account to manage your businesses, stores, and
              branches.
            </p>
          </div>

          <section className="rounded-3xl border border-white/10 bg-[#141416] p-6 shadow-2xl">
            {pendingConfirmationEmail ? (
              <div data-testid="signup-confirmation-panel" className="space-y-4">
                <div className="flex items-start gap-3 rounded-2xl border border-[#30D158]/30 bg-[#30D158]/10 p-4">
                  <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#30D158]" />
                  <div className="space-y-1 text-sm">
                    <h2 className="font-semibold text-white">Check your email</h2>
                    <p className="text-[#E5E5EA]">{confirmationNote}</p>
                    <p className="font-mono text-xs text-[#A1A1A6]">
                      {pendingConfirmationEmail}
                    </p>
                  </div>
                </div>
                {formError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-3.5 py-2.5 text-sm text-[#FFD2CF]"
                  >
                    {formError}
                  </div>
                )}
                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleResendVerification(pendingConfirmationEmail)}
                    className="flex-1 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/[0.08] disabled:opacity-50"
                  >
                    Resend email
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailInput(pendingConfirmationEmail);
                      setPendingConfirmationEmail(null);
                      setConfirmationNote(null);
                      setFormError(null);
                      setAuthTab('signin');
                    }}
                    className="flex-1 rounded-xl bg-[#0A84FF] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0077ED]"
                  >
                    Back to Sign In
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div
                  role="tablist"
                  aria-label="Manager authentication mode"
                  className="grid grid-cols-2 rounded-xl border border-white/10 bg-[#080809] p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'signin'}
                    onClick={() => {
                      setAuthTab('signin');
                      setFormError(null);
                      auth.clearAuthError();
                    }}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                      authTab === 'signin'
                        ? 'bg-[#1C1C1E] text-white'
                        : 'text-[#A1A1A6] hover:text-white'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'signup'}
                    onClick={() => {
                      setAuthTab('signup');
                      setFormError(null);
                      auth.clearAuthError();
                    }}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                      authTab === 'signup'
                        ? 'bg-[#1C1C1E] text-white'
                        : 'text-[#A1A1A6] hover:text-white'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                {(formError || auth.authError) && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-3.5 py-2.5 text-sm text-[#FFD2CF]"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF453A]" />
                    <span className="flex-1">{formError ?? auth.authError}</span>
                  </div>
                )}

                <form onSubmit={handleAuthSubmit} className="space-y-4" noValidate>
                  {authTab === 'signup' && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="manager-full-name"
                        className="block text-xs font-medium text-[#A1A1A6]"
                      >
                        Full name
                      </label>
                      <input
                        id="manager-full-name"
                        type="text"
                        autoComplete="name"
                        value={fullNameInput}
                        onChange={(e) => setFullNameInput(e.target.value)}
                        placeholder="Grace Nakato"
                        maxLength={120}
                        className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label
                      htmlFor="manager-email"
                      className="block text-xs font-medium text-[#A1A1A6]"
                    >
                      Work email
                    </label>
                    <input
                      id="manager-email"
                      type="email"
                      autoComplete="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="owner@business.com"
                      maxLength={254}
                      className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="manager-password"
                      className="block text-xs font-medium text-[#A1A1A6]"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="manager-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={
                          authTab === 'signin' ? 'current-password' : 'new-password'
                        }
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder={
                          authTab === 'signup' ? 'At least 8 characters' : 'Enter password'
                        }
                        maxLength={128}
                        className="w-full rounded-xl border border-white/12 bg-[#080809] py-2.5 pr-10 pl-3.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-[#86868B] transition hover:text-white"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {authTab === 'signup' && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="manager-confirm-password"
                        className="block text-xs font-medium text-[#A1A1A6]"
                      >
                        Confirm password
                      </label>
                      <input
                        id="manager-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPasswordInput}
                        onChange={(e) => setConfirmPasswordInput(e.target.value)}
                        placeholder="Repeat your password"
                        maxLength={128}
                        className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0A84FF] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0077ED] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span>
                      {authTab === 'signin' ? 'Sign In' : 'Create Manager Account'}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </form>

                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-white/10" />
                  <span className="text-xs text-[#6E6E73]">or</span>
                  <div className="h-px flex-1 bg-white/10" />
                </div>

                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleGoogleSignIn()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/14 bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>Sign in with Google</span>
                </button>
              </div>
            )}
          </section>

          <div className="flex flex-col items-center gap-1.5 text-center">
            <button
              type="button"
              onClick={onOpenLocalPreview}
              className="text-sm font-medium text-[#A1A1A6] underline-offset-4 transition hover:text-white hover:underline"
            >
              Open local demo workspace
            </button>
            <span className="text-xs text-[#6E6E73]">
              Non-authoritative browser preview for register screens
            </span>
          </div>
        </div>
      </main>
    );
  }

  // --- View 3: Signed-in but email unverified ---
  if (!auth.emailVerified) {
    const userEmail = auth.user.email ?? '';
    return (
      <main
        data-testid="cloud-email-unverified"
        className="flex min-h-dvh items-center justify-center bg-[#000000] px-4 py-10 text-[#F5F5F7]"
      >
        <section className="w-full max-w-md space-y-5 rounded-3xl border border-white/10 bg-[#141416] p-6 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/15 text-[#0A84FF]">
              <MailCheck className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-xl font-semibold text-white">
                Verify your email address
              </h1>
              <p className="text-sm text-[#A1A1A6]">
                A confirmed email address is required before accessing or creating
                business records.
              </p>
              {userEmail && (
                <p className="pt-1 font-mono text-xs text-[#E5E5EA]">{userEmail}</p>
              )}
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-3.5 py-2.5 text-sm text-[#FFD2CF]"
            >
              {formError}
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void handleCheckVerification()}
              className="w-full rounded-xl bg-[#0A84FF] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0077ED] disabled:opacity-50"
            >
              Check verification status
            </button>
            {userEmail && (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleResendVerification(userEmail)}
                className="w-full rounded-xl border border-white/14 bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/[0.08] disabled:opacity-50"
              >
                Resend verification email
              </button>
            )}
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void handleSignOut()}
              className="w-full rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
            >
              Sign out
            </button>
          </div>
        </section>
      </main>
    );
  }

  // --- View 4: Verified session, workspace load failed (never fall back to localStorage) ---
  if (!workspace && workspaceError) {
    return (
      <main
        data-testid="cloud-workspace-error"
        className="flex min-h-dvh items-center justify-center bg-[#000000] px-4 py-10 text-[#F5F5F7]"
      >
        <section className="w-full max-w-md space-y-5 rounded-3xl border border-[#FF453A]/30 bg-[#141416] p-6 shadow-2xl">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#FF453A]" />
            <div className="space-y-1">
              <h1 className="font-display text-xl font-semibold text-white">
                Unable to load workspace
              </h1>
              <p className="text-sm text-[#E5E5EA]">{workspaceError.message}</p>
              <p className="pt-1 text-xs text-[#86868B]">
                Local browser data is not substituted when the server cannot verify your
                account records.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() =>
                void loadWorkspace({
                  forceRefreshToken: workspaceError.status === 401,
                  mode: 'blocking',
                  label: 'Retrying workspace load...',
                })
              }
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#0A84FF] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0077ED]"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="flex-1 rounded-xl border border-white/14 bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/[0.08]"
            >
              Sign out
            </button>
          </div>
        </section>
      </main>
    );
  }

  // --- View 5: Initial workspace loading ---
  if (!workspace) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#000000] px-4 text-[#F5F5F7]">
        <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#141416] p-6 text-center text-sm text-[#A1A1A6]">
          Loading your authoritative business records...
        </div>
      </main>
    );
  }

  // --- View 6: Initial business / store / branch onboarding ---
  if (!workspace.onboardingComplete) {
    return (
      <main
        data-testid="cloud-manager-onboarding"
        className="min-h-dvh bg-[#000000] px-4 py-8 text-[#F5F5F7]"
      >
        <div className="mx-auto max-w-2xl space-y-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
                Set up your business
              </h1>
              <p className="mt-1 text-sm text-[#A1A1A6]">
                Signed in as{' '}
                <span className="font-mono text-xs text-[#E5E5EA]">
                  {workspace.user.email}
                </span>
              </p>
            </div>
            <button
              type="button"
              disabled={authBusy || obBusy}
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-2 rounded-xl border border-white/14 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-white/[0.08] disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          </header>

          {obRecovery && (
            <div
              role="status"
              data-testid="onboarding-recovery-banner"
              className="space-y-2 rounded-2xl border border-[#0A84FF]/40 bg-[#0A84FF]/10 p-4 text-sm"
            >
              <p className="font-semibold text-white">
                Partial setup saved &mdash; retry safely to continue
              </p>
              <p className="text-[#E5E5EA]">
                Stopped at {RECOVERY_STEP_LABELS[obRecovery.stepFailed]}. Submitting again
                reuses the same request key so completed steps are not duplicated.
              </p>
              {obRecovery.completedSteps.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1 text-xs text-[#E5E5EA]">
                  {obRecovery.completedSteps.map((step) => (
                    <span
                      key={step}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#30D158]/35 bg-[#30D158]/15 px-2.5 py-1"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#30D158]" />
                      {RECOVERY_STEP_LABELS[step]}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {obError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[#FF453A]/35 bg-[#FF453A]/10 p-4 text-sm text-[#FFD2CF]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF453A]" />
              <span className="flex-1">{obError}</span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitOnboarding();
            }}
            className="space-y-6 rounded-3xl border border-white/10 bg-[#141416] p-6 shadow-2xl"
            noValidate
          >
            {/* Section 1: Manager Profile */}
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold text-white">
                1. Manager profile
              </legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ob-display-name"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Full name
                  </label>
                  <input
                    id="ob-display-name"
                    type="text"
                    value={obDisplayName}
                    onChange={(e) => setObDisplayName(e.target.value)}
                    placeholder="Grace Nakato"
                    maxLength={120}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="ob-phone"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Phone number (optional)
                  </label>
                  <input
                    id="ob-phone"
                    type="tel"
                    value={obPhone}
                    onChange={(e) => setObPhone(e.target.value)}
                    placeholder="+256 700 000000"
                    maxLength={32}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="ob-email"
                  className="block text-xs font-medium text-[#A1A1A6]"
                >
                  Verified email
                </label>
                <input
                  id="ob-email"
                  type="email"
                  value={workspace.user.email}
                  readOnly
                  disabled
                  className="w-full cursor-not-allowed rounded-xl border border-white/8 bg-[#080809]/60 px-3.5 py-2.5 font-mono text-xs text-[#A1A1A6]"
                />
              </div>
            </fieldset>

            <div className="h-px bg-white/10" />

            {/* Section 2: Business */}
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold text-white">2. Business</legend>
              <div className="space-y-1.5">
                <label
                  htmlFor="ob-business-name"
                  className="block text-xs font-medium text-[#A1A1A6]"
                >
                  Business name
                </label>
                <input
                  id="ob-business-name"
                  type="text"
                  value={obBusinessName}
                  onChange={(e) => setObBusinessName(e.target.value)}
                  placeholder="Nakato Retail Group"
                  maxLength={120}
                  className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                />
              </div>
            </fieldset>

            <div className="h-px bg-white/10" />

            {/* Section 3: Initial Store */}
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold text-white">
                3. Initial store
              </legend>
              <div className="space-y-1.5">
                <label
                  htmlFor="ob-store-name"
                  className="block text-xs font-medium text-[#A1A1A6]"
                >
                  Store name
                </label>
                <input
                  id="ob-store-name"
                  type="text"
                  value={obStoreName}
                  onChange={(e) => setObStoreName(e.target.value)}
                  placeholder="Kampala Central Market"
                  maxLength={120}
                  className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ob-currency"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Currency (3-letter ISO)
                  </label>
                  <select
                    id="ob-currency"
                    value={obCurrency}
                    onChange={(e) => setObCurrency(e.target.value)}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white focus:border-[#0A84FF] focus:outline-none"
                  >
                    {COMMON_CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="ob-inactivity"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Inactivity auto-lock (minutes)
                  </label>
                  <input
                    id="ob-inactivity"
                    type="number"
                    min={1}
                    max={60}
                    value={obInactivityMinutes}
                    onChange={(e) => setObInactivityMinutes(e.target.value)}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white tabular-nums focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
              </div>
            </fieldset>

            <div className="h-px bg-white/10" />

            {/* Section 4: Primary & Optional Extra Branches */}
            <fieldset className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <legend className="text-sm font-semibold text-white">
                  4. Primary branch
                </legend>
                <button
                  type="button"
                  onClick={addExtraBranchRow}
                  disabled={obExtraBranches.length >= 20}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/[0.08] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add another branch</span>
                </button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ob-branch-name"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Branch name
                  </label>
                  <input
                    id="ob-branch-name"
                    type="text"
                    value={obPrimaryBranchName}
                    onChange={(e) => setObPrimaryBranchName(e.target.value)}
                    placeholder="Main Branch"
                    maxLength={120}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="ob-branch-location"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Location / address
                  </label>
                  <input
                    id="ob-branch-location"
                    type="text"
                    value={obPrimaryBranchLocation}
                    onChange={(e) => setObPrimaryBranchLocation(e.target.value)}
                    placeholder="Plot 14 Kampala Road"
                    maxLength={200}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="ob-branch-phone"
                  className="block text-xs font-medium text-[#A1A1A6]"
                >
                  Branch phone (optional)
                </label>
                <input
                  id="ob-branch-phone"
                  type="tel"
                  value={obPrimaryBranchPhone}
                  onChange={(e) => setObPrimaryBranchPhone(e.target.value)}
                  placeholder="+256 700 111222"
                  maxLength={32}
                  className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                />
              </div>

              {obExtraBranches.map((row, index) => (
                <div
                  key={row.key}
                  className="space-y-3 rounded-2xl border border-white/10 bg-[#080809] p-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#E5E5EA]">
                      Additional branch #{index + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeExtraBranchRow(row.key)}
                      aria-label={`Remove additional branch ${index + 1}`}
                      className="rounded-lg p-1 text-[#A1A1A6] transition hover:bg-white/10 hover:text-[#FF453A]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) =>
                        updateExtraBranchRow(row.key, 'name', e.target.value)
                      }
                      placeholder="Branch name"
                      aria-label={`Additional branch ${index + 1} name`}
                      maxLength={120}
                      className="rounded-xl border border-white/12 bg-[#141416] px-3 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={row.location}
                      onChange={(e) =>
                        updateExtraBranchRow(row.key, 'location', e.target.value)
                      }
                      placeholder="Location"
                      aria-label={`Additional branch ${index + 1} location`}
                      maxLength={200}
                      className="rounded-xl border border-white/12 bg-[#141416] px-3 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                    />
                    <input
                      type="tel"
                      value={row.phone}
                      onChange={(e) =>
                        updateExtraBranchRow(row.key, 'phone', e.target.value)
                      }
                      placeholder="Phone (optional)"
                      aria-label={`Additional branch ${index + 1} phone`}
                      maxLength={32}
                      className="rounded-xl border border-white/12 bg-[#141416] px-3 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>
                </div>
              ))}
            </fieldset>

            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#86868B]">
                Staff PIN credentials and checkout operations are configured in a later
                stage.
              </p>
              <button
                type="submit"
                disabled={obBusy}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0A84FF] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0077ED] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>{obRecovery ? 'Resume Setup' : 'Complete Setup'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        </div>
      </main>
    );
  }

  // --- View 7: Authoritative Multi-Business / Store / Branch Workspace ---
  return (
    <main
      data-testid="cloud-manager-workspace"
      className="min-h-dvh bg-[#000000] text-[#F5F5F7]"
    >
      <header className="border-b border-white/10 bg-[#080809]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h1 className="truncate font-display text-lg font-semibold text-white">
              {workspace.profile?.displayName ?? workspace.user.email}
            </h1>
            <p className="truncate font-mono text-xs text-[#A1A1A6]">
              {workspace.user.email}
              {workspace.profile?.phone ? ` · ${workspace.profile.phone}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openProfileDialog}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-medium text-white transition hover:bg-white/[0.08]"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit profile</span>
            </button>
            <button
              type="button"
              disabled={workspaceLoading}
              onClick={() =>
                void loadWorkspace({ mode: 'bar', label: 'Refreshing workspace...' })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-medium text-white transition hover:bg-white/[0.08] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onOpenLocalPreview}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-medium text-[#E5E5EA] transition hover:bg-white/[0.08]"
            >
              <span>Open local demo workspace</span>
            </button>
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-3 py-2 text-xs font-medium text-[#FFD2CF] transition hover:bg-[#FF453A]/20 disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {workspaceError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-4 py-3 text-sm text-[#FFD2CF]"
          >
            <span>{workspaceError.message}</span>
            <button
              type="button"
              onClick={() =>
                void loadWorkspace({ mode: 'bar', label: 'Refreshing workspace...' })
              }
              className="rounded-lg bg-[#0A84FF] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0077ED]"
            >
              Retry
            </button>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Column 1: Businesses */}
          <section
            aria-label="Businesses"
            className="space-y-3 rounded-3xl border border-white/10 bg-[#141416] p-5 lg:col-span-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[#0A84FF]" />
                <h2 className="text-sm font-semibold text-white">
                  Businesses ({workspace.businesses.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={openBusinessDialog}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0077ED]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Business</span>
              </button>
            </div>

            <ul className="space-y-2">
              {workspace.businesses.map((business) => {
                const membership = workspace.memberships.find(
                  (m) => m.businessId === business.id
                );
                const storeCount = workspace.stores.filter(
                  (s) => s.businessId === business.id
                ).length;
                const isSelected = selectedBusiness?.id === business.id;
                return (
                  <li key={business.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedBusinessId(business.id)}
                      aria-pressed={isSelected}
                      className={`w-full rounded-2xl border px-4 py-3 text-left transition ${
                        isSelected
                          ? 'border-[#0A84FF] bg-[#0A84FF]/12 text-white'
                          : 'border-white/8 bg-[#080809] text-[#E5E5EA] hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">
                          {business.name}
                        </span>
                        <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-[#A1A1A6]">
                          {membership?.role ?? 'member'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#86868B] tabular-nums">
                        {storeCount} {storeCount === 1 ? 'store' : 'stores'}
                        {business.status === 'archived' ? ' · Archived' : ''}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Column 2: Stores */}
          <section
            aria-label="Stores"
            className="space-y-3 rounded-3xl border border-white/10 bg-[#141416] p-5 lg:col-span-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Store className="h-4 w-4 text-[#0A84FF]" />
                <h2 className="text-sm font-semibold text-white">
                  Stores ({businessStores.length})
                </h2>
              </div>
              {selectedBusiness && isSelectedBusinessOwner && (
                <button
                  type="button"
                  onClick={openStoreDialog}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0077ED]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Store</span>
                </button>
              )}
            </div>

            {!selectedBusiness ? (
              <p className="rounded-2xl border border-white/8 bg-[#080809] p-4 text-xs text-[#86868B]">
                Select a business to view its stores.
              </p>
            ) : businessStores.length === 0 ? (
              <div className="space-y-3 rounded-2xl border border-dashed border-white/12 bg-[#080809] p-5 text-center">
                <p className="text-xs text-[#A1A1A6]">
                  No stores in {selectedBusiness.name} yet.
                </p>
                {isSelectedBusinessOwner && (
                  <button
                    type="button"
                    onClick={openStoreDialog}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A84FF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0077ED]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add first store</span>
                  </button>
                )}
              </div>
            ) : (
              <ul className="space-y-2">
                {businessStores.map((store) => {
                  const branchCount = workspace.branches.filter(
                    (br) => br.storeId === store.id
                  ).length;
                  const isSelected = selectedStore?.id === store.id;
                  return (
                    <li key={store.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedStoreId(store.id)}
                        aria-pressed={isSelected}
                        className={`w-full rounded-2xl border px-4 py-3 text-left transition ${
                          isSelected
                            ? 'border-[#0A84FF] bg-[#0A84FF]/12 text-white'
                            : 'border-white/8 bg-[#080809] text-[#E5E5EA] hover:border-white/20'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold">
                            {store.storeName}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-[#A1A1A6]">
                            {store.currency}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#86868B] tabular-nums">
                          {branchCount} {branchCount === 1 ? 'branch' : 'branches'} · Lock{' '}
                          {store.inactivityLockMinutes}m
                          {store.status === 'archived' ? ' · Archived' : ''}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Column 3: Branches */}
          <section
            aria-label="Branches"
            className="space-y-3 rounded-3xl border border-white/10 bg-[#141416] p-5 lg:col-span-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-[#0A84FF]" />
                <h2 className="text-sm font-semibold text-white">
                  Branches ({storeBranches.length})
                </h2>
              </div>
              {selectedStore &&
                selectedStore.status === 'active' &&
                isSelectedBusinessOwner && (
                  <button
                    type="button"
                    onClick={openBranchDialog}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0077ED]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New Branch</span>
                  </button>
                )}
            </div>

            {!selectedStore ? (
              <p className="rounded-2xl border border-white/8 bg-[#080809] p-4 text-xs text-[#86868B]">
                Select or create a store to manage branches.
              </p>
            ) : storeBranches.length === 0 ? (
              <div className="space-y-3 rounded-2xl border border-dashed border-white/12 bg-[#080809] p-5 text-center">
                <p className="text-xs text-[#A1A1A6]">
                  No branches configured for {selectedStore.storeName}.
                </p>
                {selectedStore.status === 'active' && isSelectedBusinessOwner && (
                  <button
                    type="button"
                    onClick={openBranchDialog}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A84FF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0077ED]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add primary branch</span>
                  </button>
                )}
              </div>
            ) : (
              <ul className="space-y-2">
                {storeBranches.map((branch) => (
                  <li
                    key={branch.id}
                    className="rounded-2xl border border-white/8 bg-[#080809] px-4 py-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-white">
                        {branch.name}
                      </span>
                      {branch.isPrimary && (
                        <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-[#30D158]">
                          Primary
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#A1A1A6]">{branch.location}</p>
                    {branch.phone && (
                      <p className="mt-0.5 font-mono text-xs text-[#86868B]">
                        {branch.phone}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <p className="text-xs text-[#6E6E73]">
          Business, store, and branch records shown here are loaded directly from the
          server for your verified account. Register checkout, inventory, sales, and
          staff sign-in remain local-preview only until the next migration slice.
        </p>
      </div>

      {/* Modal dialogs */}
      {activeDialog && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 px-4 py-6 backdrop-blur-xs"
        >
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-white/12 bg-[#141416] p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-white">
                {activeDialog === 'profile'
                  ? 'Edit manager profile'
                  : activeDialog === 'business'
                    ? 'Create business'
                    : activeDialog === 'store'
                      ? `New store in ${selectedBusiness?.name ?? ''}`
                      : `New branch in ${selectedStore?.storeName ?? ''}`}
              </h2>
              <button
                type="button"
                onClick={closeDialog}
                aria-label="Close dialog"
                className="rounded-lg p-1 text-[#A1A1A6] transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {dialogError && (
              <div
                role="alert"
                className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 px-3.5 py-2.5 text-sm text-[#FFD2CF]"
              >
                {dialogError}
              </div>
            )}

            {activeDialog === 'profile' && (
              <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-profile-name"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Display name
                  </label>
                  <input
                    id="edit-profile-name"
                    type="text"
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                    maxLength={120}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-profile-phone"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Phone number (optional)
                  </label>
                  <input
                    id="edit-profile-phone"
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    maxLength={32}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="rounded-xl border border-white/12 px-4 py-2 text-sm font-medium text-[#E5E5EA] hover:bg-white/[0.06]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={dialogBusy}
                    className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:opacity-50"
                  >
                    Save changes
                  </button>
                </div>
              </form>
            )}

            {activeDialog === 'business' && (
              <form onSubmit={(e) => void handleCreateBusiness(e)} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-business-name"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Business name
                  </label>
                  <input
                    id="new-business-name"
                    type="text"
                    value={newBusinessName}
                    onChange={(e) => setNewBusinessName(e.target.value)}
                    placeholder="Entebbe Wholesale Ltd"
                    maxLength={120}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="rounded-xl border border-white/12 px-4 py-2 text-sm font-medium text-[#E5E5EA] hover:bg-white/[0.06]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={dialogBusy}
                    className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:opacity-50"
                  >
                    Create business
                  </button>
                </div>
              </form>
            )}

            {activeDialog === 'store' && (
              <form onSubmit={(e) => void handleCreateStore(e)} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-store-name"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Store name
                  </label>
                  <input
                    id="new-store-name"
                    type="text"
                    value={newStoreName}
                    onChange={(e) => setNewStoreName(e.target.value)}
                    placeholder="Airport Road Outlet"
                    maxLength={120}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="new-store-currency"
                      className="block text-xs font-medium text-[#A1A1A6]"
                    >
                      Currency
                    </label>
                    <select
                      id="new-store-currency"
                      value={newStoreCurrency}
                      onChange={(e) => setNewStoreCurrency(e.target.value)}
                      className="w-full rounded-xl border border-white/12 bg-[#080809] px-3 py-2.5 text-sm text-white focus:border-[#0A84FF] focus:outline-none"
                    >
                      {COMMON_CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="new-store-inactivity"
                      className="block text-xs font-medium text-[#A1A1A6]"
                    >
                      Auto-lock (min)
                    </label>
                    <input
                      id="new-store-inactivity"
                      type="number"
                      min={1}
                      max={60}
                      value={newStoreInactivity}
                      onChange={(e) => setNewStoreInactivity(e.target.value)}
                      className="w-full rounded-xl border border-white/12 bg-[#080809] px-3 py-2.5 text-sm text-white tabular-nums focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-[#E5E5EA]">
                  <input
                    type="checkbox"
                    checked={includePrimaryBranch}
                    onChange={(e) => setIncludePrimaryBranch(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-[#080809] accent-[#0A84FF]"
                  />
                  <span>Create an initial primary branch</span>
                </label>

                {includePrimaryBranch && (
                  <div className="space-y-3 rounded-2xl border border-white/10 bg-[#080809] p-3.5">
                    <input
                      type="text"
                      value={newStoreBranchName}
                      onChange={(e) => setNewStoreBranchName(e.target.value)}
                      placeholder="Primary branch name"
                      aria-label="Primary branch name"
                      maxLength={120}
                      className="w-full rounded-xl border border-white/12 bg-[#141416] px-3 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={newStoreBranchLocation}
                      onChange={(e) => setNewStoreBranchLocation(e.target.value)}
                      placeholder="Location / address"
                      aria-label="Primary branch location"
                      maxLength={200}
                      className="w-full rounded-xl border border-white/12 bg-[#141416] px-3 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                    />
                    <input
                      type="tel"
                      value={newStoreBranchPhone}
                      onChange={(e) => setNewStoreBranchPhone(e.target.value)}
                      placeholder="Phone (optional)"
                      aria-label="Primary branch phone"
                      maxLength={32}
                      className="w-full rounded-xl border border-white/12 bg-[#141416] px-3 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="rounded-xl border border-white/12 px-4 py-2 text-sm font-medium text-[#E5E5EA] hover:bg-white/[0.06]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={dialogBusy}
                    className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:opacity-50"
                  >
                    Create store
                  </button>
                </div>
              </form>
            )}

            {activeDialog === 'branch' && (
              <form onSubmit={(e) => void handleCreateBranch(e)} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-branch-name"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Branch name
                  </label>
                  <input
                    id="new-branch-name"
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="Westgate Branch"
                    maxLength={120}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-branch-location"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Location / address
                  </label>
                  <input
                    id="new-branch-location"
                    type="text"
                    value={newBranchLocation}
                    onChange={(e) => setNewBranchLocation(e.target.value)}
                    placeholder="Plot 8 Westgate Avenue"
                    maxLength={200}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-branch-phone"
                    className="block text-xs font-medium text-[#A1A1A6]"
                  >
                    Phone (optional)
                  </label>
                  <input
                    id="new-branch-phone"
                    type="tel"
                    value={newBranchPhone}
                    onChange={(e) => setNewBranchPhone(e.target.value)}
                    placeholder="+256 700 222333"
                    maxLength={32}
                    className="w-full rounded-xl border border-white/12 bg-[#080809] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-[#E5E5EA]">
                  <input
                    type="checkbox"
                    checked={selectedStoreHasActivePrimary ? false : newBranchIsPrimary}
                    disabled={selectedStoreHasActivePrimary}
                    onChange={(e) => setNewBranchIsPrimary(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-[#080809] accent-[#0A84FF] disabled:opacity-40"
                  />
                  <span>
                    {selectedStoreHasActivePrimary
                      ? 'Primary branch already exists for this store'
                      : 'Set as primary branch'}
                  </span>
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="rounded-xl border border-white/12 px-4 py-2 text-sm font-medium text-[#E5E5EA] hover:bg-white/[0.06]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={dialogBusy}
                    className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:opacity-50"
                  >
                    Add branch
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </main>
  );
};
