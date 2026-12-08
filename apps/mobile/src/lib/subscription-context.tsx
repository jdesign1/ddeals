"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  fetchUserEntitlements,
  hasEntitlement,
  SUBSCRIPTION_ENTITLEMENT_KEYS,
  SUBSCRIPTION_PRODUCT_IDS,
  type SubscriptionEntitlementRecord,
} from "@dodgey-deals/shared";
import { useAuthActions, useAuthStatus } from "@/lib/auth-context";
import { getAccountsSupabaseClient } from "@/lib/accounts-supabase-client";
import { chooseCurrentSubscription } from "@/lib/subscription-display";
import {
  configuredAppleProductIds,
  DodgySubscriptions,
  isNativeAppleSubscriptionsAvailable,
  isNativeAppleSubscriptionsPlatform,
  loadAppleSubscriptionProducts,
  purchaseAppleSubscription,
  restoreAppleSubscriptions,
  syncCurrentAppleSubscriptions,
  verifyAppleSubscriptionTransaction,
  type AppleSubscriptionProduct,
} from "@/lib/native-apple-subscriptions";
import { subscriptionErrorMessage } from "@/lib/subscription-errors";
import { IOS_SUBSCRIPTIONS_ENABLED } from "@/lib/subscription-config";

interface SubscriptionContextValue {
  entitlements: SubscriptionEntitlementRecord[];
  isPremium: boolean;
  loading: boolean;
  error: string | null;
  products: AppleSubscriptionProduct[];
  productsLoading: boolean;
  busyProductId: string | null;
  restoring: boolean;
  isNativeAvailable: boolean;
  currentSubscription: SubscriptionEntitlementRecord | null;
  clearError: () => void;
  errorSource: SubscriptionErrorSource | null;
  openSubscriptionPage: () => void;
  refresh: () => Promise<SubscriptionEntitlementRecord[] | null>;
  purchase: (productId: string) => Promise<boolean>;
  restore: () => Promise<boolean>;
}

export interface SubscriptionStatusContextValue {
  isPremium: boolean;
  hasFullAccess: boolean;
  loading: boolean;
  currentSubscription: SubscriptionEntitlementRecord | null;
}

export interface SubscriptionNavigationContextValue {
  openSubscriptionPage: () => void;
}

type SubscriptionErrorSource = "purchase" | "restore" | "product_loading" | "entitlement_sync";

export interface SubscriptionAccountActionsContextValue {
  error: string | null;
  restoring: boolean;
  isNativeAvailable: boolean;
  clearError: () => void;
  errorSource: SubscriptionErrorSource | null;
  restore: () => Promise<boolean>;
}

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);
const SubscriptionStatusContext = createContext<SubscriptionStatusContextValue | null>(null);
const SubscriptionNavigationContext = createContext<SubscriptionNavigationContextValue | null>(null);
const SubscriptionAccountActionsContext = createContext<SubscriptionAccountActionsContextValue | null>(null);

function productSortValue(productId: string): number {
  if (productId === SUBSCRIPTION_PRODUCT_IDS.annual) return 0;
  if (productId === SUBSCRIPTION_PRODUCT_IDS.monthly) return 1;
  return 2;
}

const PREMIUM_REFRESH_DELAYS_MS = [250, 750, 1500, 3000, 5000, 5000];

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { user, session } = useAuthStatus();
  const { openAuthSheet } = useAuthActions();
  const router = useRouter();
  const client = getAccountsSupabaseClient();
  const [entitlements, setEntitlements] = useState<SubscriptionEntitlementRecord[]>([]);
  const [products, setProducts] = useState<AppleSubscriptionProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(IOS_SUBSCRIPTIONS_ENABLED);
  // This is the first authoritative entitlement read for the current user.
  // Later refreshes (including native StoreKit reconciliation) run in the
  // background and must not make the profile briefly lose its Plus badge.
  const [loading, setLoading] = useState(true);
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null);
  const loadedUserIdRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorSource, setErrorSource] = useState<SubscriptionErrorSource | null>(null);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const purchaseInFlightRef = useRef(false);
  const refreshRequestRef = useRef(0);
  const clearError = useCallback(() => {
    setError(null);
    setErrorSource(null);
  }, []);
  const setSubscriptionError = useCallback((message: string, source: SubscriptionErrorSource) => {
    setError(message);
    setErrorSource(source);
  }, []);
  const setMappedSubscriptionError = useCallback((nextError: unknown, source: SubscriptionErrorSource) => {
    setSubscriptionError(subscriptionErrorMessage(nextError), source);
  }, [setSubscriptionError]);

  const nativeAvailable = isNativeAppleSubscriptionsAvailable();
  const nativeAppleApp = isNativeAppleSubscriptionsPlatform();
  const unavailableMessage = nativeAppleApp
    ? "Subscriptions need the latest version of the app. Please update the app to subscribe."
    : "Subscriptions are available in the iOS app. Sign in there with this same account to subscribe.";
  const configuredProductIds = configuredAppleProductIds();
  const configuredProductIdsKey = configuredProductIds.join(",");
  const isPremium = hasEntitlement(entitlements, SUBSCRIPTION_ENTITLEMENT_KEYS.premiumAccess);
  const hasFullAccess = isPremium || !IOS_SUBSCRIPTIONS_ENABLED;
  const currentSubscription = chooseCurrentSubscription(entitlements, SUBSCRIPTION_ENTITLEMENT_KEYS.premiumAccess);
  const nativeEntitlementsSessionKey = nativeAvailable && user && session
    ? `${user.id}:${session.expires_at ?? ""}`
    : null;
  const subscriptionLoading = loading || Boolean(user && loadedUserId !== user.id);

  const refresh = useCallback(async () => {
    const requestId = refreshRequestRef.current + 1;
    refreshRequestRef.current = requestId;

    if (!client || !user) {
      if (requestId === refreshRequestRef.current) {
        setEntitlements([]);
        setLoadedUserId(null);
        loadedUserIdRef.current = null;
        setLoading(false);
      }
      return [];
    }

    if (loadedUserIdRef.current !== user.id) setLoading(true);
    try {
      const nextEntitlements = await fetchUserEntitlements(client);
      if (requestId !== refreshRequestRef.current) return null;
      setEntitlements(nextEntitlements);
      clearError();
      return nextEntitlements;
    } catch (refreshError) {
      if (requestId === refreshRequestRef.current) setMappedSubscriptionError(refreshError, "entitlement_sync");
      // Preserve the distinction between "no entitlement" and "could not
      // read entitlements" so the success screen does not redirect on a
      // temporary network or backend failure.
      return null;
    } finally {
      if (requestId === refreshRequestRef.current) {
        setLoadedUserId(user.id);
        loadedUserIdRef.current = user.id;
        setLoading(false);
      }
    }
  }, [clearError, client, setMappedSubscriptionError, user]);

  const refreshUntilPremium = useCallback(async (): Promise<boolean> => {
    let nextEntitlements = await refresh();
    if (nextEntitlements && hasEntitlement(nextEntitlements, SUBSCRIPTION_ENTITLEMENT_KEYS.premiumAccess)) return true;

    // The server writes the entitlement before responding, but the client can
    // briefly read before that write is visible. A bounded backoff keeps the
    // UI and server gates in step without failing a valid payment too early.
    for (const delay of PREMIUM_REFRESH_DELAYS_MS) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
      nextEntitlements = await refresh();
      if (nextEntitlements && hasEntitlement(nextEntitlements, SUBSCRIPTION_ENTITLEMENT_KEYS.premiumAccess)) return true;
    }
    return false;
  }, [refresh]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    if (!nativeAvailable || !user || !session || !nativeEntitlementsSessionKey) return;
    let cancelled = false;
    let transactionHandle: { remove: () => Promise<void> } | undefined;

    void DodgySubscriptions.addListener("transactionUpdated", ({ transaction }) => {
      void verifyAppleSubscriptionTransaction(transaction, session.access_token, user.id)
        .then(() => {
          if (!cancelled) void refresh();
        })
        .catch((syncError) => {
          if (!cancelled) setMappedSubscriptionError(syncError, "entitlement_sync");
        });
    }).then((handle) => {
      if (cancelled) void handle.remove();
      else transactionHandle = handle;
    });

    void syncCurrentAppleSubscriptions(session.access_token, user.id)
      .then(() => {
        if (!cancelled) return refresh();
        return undefined;
      })
      .catch((syncError) => {
        if (!cancelled) setMappedSubscriptionError(syncError, "entitlement_sync");
      });
    return () => {
      cancelled = true;
      void transactionHandle?.remove();
    };
  }, [nativeAvailable, nativeEntitlementsSessionKey, refresh, session, setMappedSubscriptionError, user]);

  useEffect(() => {
    let cancelled = false;
    if (!IOS_SUBSCRIPTIONS_ENABLED || !nativeAvailable || configuredProductIdsKey.length === 0) {
      return () => {
        cancelled = true;
      };
    }

    void loadAppleSubscriptionProducts()
      .then((nextProducts) => {
        if (!cancelled) {
          setProducts([...nextProducts].sort((a, b) => productSortValue(a.id) - productSortValue(b.id)));
          setProductsLoading(false);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setProductsLoading(false);
          setMappedSubscriptionError(loadError, "product_loading");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [configuredProductIdsKey, nativeAvailable, setMappedSubscriptionError]);

  const purchase = useCallback(async (productId: string): Promise<boolean> => {
    if (!IOS_SUBSCRIPTIONS_ENABLED) return false;
    if (!user || !session) {
      openAuthSheet("Create account before subscribing.");
      return false;
    }
    if (!nativeAvailable) {
      setSubscriptionError(unavailableMessage, "purchase");
      return false;
    }
    if (purchaseInFlightRef.current) return false;

    purchaseInFlightRef.current = true;
    setBusyProductId(productId);
    clearError();
    try {
      await purchaseAppleSubscription(productId, user.id, session.access_token);
      // Leave the purchase page as soon as StoreKit verification succeeds.
      // Entitlement reads can lag the verified transaction by a few seconds;
      // keeping the old route visible during that wait makes Settings (or the
      // subscription options page) flash before the success screen appears.
      // The success screen stays in its confirming state while this promise
      // completes and then renders the active subscription.
      if (IOS_SUBSCRIPTIONS_ENABLED) router.replace("/subscribe/success");
      if (!await refreshUntilPremium()) {
        throw new Error("SUBSCRIPTION_SYNC_PENDING");
      }
      return true;
    } catch (purchaseError) {
      // A StoreKit purchase can complete even if the first server sync is
      // interrupted. The transaction remains available to currentEntitlements
      // until it is finished, so reconcile it once before showing an error.
      if (!/USER_CANCELLED|cancelled|\bPENDING\b|PRODUCT_NOT_FOUND|PRODUCTS_UNAVAILABLE/i.test(String(purchaseError))) {
        try {
          await syncCurrentAppleSubscriptions(session.access_token, user.id);
        } catch {
          // The final entitlement read below is still useful if the server
          // saved the entitlement but a later cleanup/event step failed.
        }
        try {
          if (await refreshUntilPremium()) {
            if (IOS_SUBSCRIPTIONS_ENABLED) router.replace("/subscribe/success");
            return true;
          }
        } catch {
          // Keep the original purchase error for the user-facing message.
        }
      }
      if (/USER_CANCELLED|cancelled/i.test(String(purchaseError))) {
        clearError();
        return false;
      }
      setMappedSubscriptionError(purchaseError, "purchase");
      return false;
    } finally {
      purchaseInFlightRef.current = false;
      setBusyProductId(null);
    }
  }, [clearError, nativeAvailable, openAuthSheet, refreshUntilPremium, router, session, setMappedSubscriptionError, setSubscriptionError, unavailableMessage, user]);

  const restore = useCallback(async (): Promise<boolean> => {
    if (!user || !session) {
      openAuthSheet("Sign in to restore your Apple subscription.");
      return false;
    }
    if (!nativeAvailable) {
      setSubscriptionError(unavailableMessage, "restore");
      return false;
    }
    if (purchaseInFlightRef.current || restoring) return false;

    purchaseInFlightRef.current = true;
    setRestoring(true);
    clearError();
    try {
      const transactionCount = await restoreAppleSubscriptions(session.access_token, user.id);
      if (transactionCount === 0) throw new Error("No active Apple subscription was found.");
      // Keep the previous page out of view while the entitlement read catches
      // up with the verified Apple transaction.
      if (IOS_SUBSCRIPTIONS_ENABLED) router.replace("/subscribe/success");
      if (!await refreshUntilPremium()) throw new Error("SUBSCRIPTION_SYNC_PENDING");
      return true;
    } catch (restoreError) {
      if (!/USER_CANCELLED|cancelled|No active Apple subscription|not linked|linked to another Dodgy Deal account|PRODUCT_NOT_FOUND|PRODUCTS_UNAVAILABLE/i.test(String(restoreError))) {
        try {
          await syncCurrentAppleSubscriptions(session.access_token, user.id);
          if (await refreshUntilPremium()) {
            if (IOS_SUBSCRIPTIONS_ENABLED) router.replace("/subscribe/success");
            return true;
          }
        } catch {
          // Keep the original restore error for the user-facing message.
        }
      }
      setMappedSubscriptionError(restoreError, "restore");
      return false;
    } finally {
      purchaseInFlightRef.current = false;
      setRestoring(false);
    }
  }, [clearError, nativeAvailable, openAuthSheet, refreshUntilPremium, restoring, router, session, setMappedSubscriptionError, setSubscriptionError, unavailableMessage, user]);

  const openSubscriptionPage = useCallback(() => {
    if (!IOS_SUBSCRIPTIONS_ENABLED) return;
    clearError();
    router.push("/subscribe");
  }, [clearError, router]);

  const value = useMemo<SubscriptionContextValue>(() => ({
    entitlements,
    isPremium,
    loading: subscriptionLoading,
    error,
    products,
    productsLoading,
    busyProductId,
    restoring,
    isNativeAvailable: nativeAvailable,
    currentSubscription,
    clearError,
    errorSource,
    openSubscriptionPage,
    refresh,
    purchase,
    restore,
  }), [busyProductId, clearError, currentSubscription, entitlements, error, errorSource, isPremium, nativeAvailable, openSubscriptionPage, products, productsLoading, purchase, refresh, restore, restoring, subscriptionLoading]);

  const statusValue = useMemo<SubscriptionStatusContextValue>(
    () => ({ isPremium, hasFullAccess, loading: subscriptionLoading, currentSubscription }),
    [currentSubscription, hasFullAccess, isPremium, subscriptionLoading],
  );

  const navigationValue = useMemo<SubscriptionNavigationContextValue>(
    () => ({ openSubscriptionPage }),
    [openSubscriptionPage],
  );

  const accountActionsValue = useMemo<SubscriptionAccountActionsContextValue>(
    () => ({ error, restoring, isNativeAvailable: nativeAvailable, clearError, errorSource, restore }),
    [clearError, error, errorSource, nativeAvailable, restore, restoring],
  );

  return (
    <SubscriptionContext.Provider value={value}>
      <SubscriptionStatusContext.Provider value={statusValue}>
        <SubscriptionNavigationContext.Provider value={navigationValue}>
          <SubscriptionAccountActionsContext.Provider value={accountActionsValue}>
            {children}
          </SubscriptionAccountActionsContext.Provider>
        </SubscriptionNavigationContext.Provider>
      </SubscriptionStatusContext.Provider>
    </SubscriptionContext.Provider>
  );
}

export function useSubscriptions(): SubscriptionContextValue {
  const context = useContext(SubscriptionContext);
  if (!context) throw new Error("useSubscriptions must be used inside SubscriptionProvider");
  return context;
}

export function useSubscriptionStatus(): SubscriptionStatusContextValue {
  const context = useContext(SubscriptionStatusContext);
  if (!context) throw new Error("useSubscriptionStatus must be used inside SubscriptionProvider");
  return context;
}

export function useSubscriptionNavigation(): SubscriptionNavigationContextValue {
  const context = useContext(SubscriptionNavigationContext);
  if (!context) throw new Error("useSubscriptionNavigation must be used inside SubscriptionProvider");
  return context;
}

export function useSubscriptionAccountActions(): SubscriptionAccountActionsContextValue {
  const context = useContext(SubscriptionAccountActionsContext);
  if (!context) throw new Error("useSubscriptionAccountActions must be used inside SubscriptionProvider");
  return context;
}
