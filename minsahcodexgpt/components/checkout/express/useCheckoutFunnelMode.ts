'use client';

import { useEffect, useState } from 'react';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';
import {
  arePostHogFeatureFlagsLoaded,
  getPostHogFeatureFlag,
  isPostHogClientDisabled,
  normalizeCheckoutFunnelMode,
  onPostHogFeatureFlags,
  type CheckoutFunnelMode,
} from '@/lib/tracking/posthog-client';

export const CHECKOUT_FUNNEL_FLAG_KEY = 'checkout-funnel-mode';
export const CHECKOUT_FUNNEL_STORAGE_KEY = 'mb_checkout_funnel_exposure_v1';
const PERSISTED_FUNNEL_TTL_MS = 24 * 60 * 60 * 1000;
const FLAG_RESOLUTION_FALLBACK_MS = 1500;

export type CheckoutFunnelSource = 'url_override' | 'experiment' | 'default';

export interface CheckoutFunnelState {
  mode: CheckoutFunnelMode;
  source: CheckoutFunnelSource;
  isReady: boolean;
  exposureFired: boolean;
}

export interface PersistedCheckoutFunnel {
  mode: CheckoutFunnelMode;
  source: 'experiment' | 'url_override';
  ts: number;
}

function readUrlFunnelOverride(): CheckoutFunnelMode | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    return normalizeCheckoutFunnelMode(params.get('funnel'));
  } catch {
    return null;
  }
}

export function persistCheckoutFunnel(
  mode: CheckoutFunnelMode,
  source: 'experiment' | 'url_override'
): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: PersistedCheckoutFunnel = {
      mode,
      source,
      ts: Date.now(),
    };
    window.sessionStorage.setItem(CHECKOUT_FUNNEL_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage restrictions (Safari private mode / blocked storage)
  }
}

export function readPersistedCheckoutFunnel(): PersistedCheckoutFunnel | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(CHECKOUT_FUNNEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedCheckoutFunnel>;
    const normalizedMode = normalizeCheckoutFunnelMode(parsed?.mode);
    const source =
      parsed?.source === 'experiment' || parsed?.source === 'url_override'
        ? parsed.source
        : null;
    const ts = typeof parsed?.ts === 'number' && Number.isFinite(parsed.ts) ? parsed.ts : 0;
    if (!normalizedMode || !source) return null;
    if (ts > 0 && Date.now() - ts > PERSISTED_FUNNEL_TTL_MS) {
      window.sessionStorage.removeItem(CHECKOUT_FUNNEL_STORAGE_KEY);
      return null;
    }
    return { mode: normalizedMode, source, ts };
  } catch {
    return null;
  }
}

const INITIAL_FUNNEL_STATE: CheckoutFunnelState = {
  mode: 'add_to_cart',
  source: 'default',
  isReady: false,
  exposureFired: false,
};

export function getSyncCheckoutFunnelMode(): CheckoutFunnelMode | null {
  const override = readUrlFunnelOverride();
  if (override) return override;
  const cached = readPersistedCheckoutFunnel();
  if (cached?.mode) return cached.mode;
  return normalizeCheckoutFunnelMode(
    getPostHogFeatureFlag(CHECKOUT_FUNNEL_FLAG_KEY, { sendEvent: false })
  );
}

export function useCheckoutFunnelState(): CheckoutFunnelState {
  const [state, setState] = useState<CheckoutFunnelState>(INITIAL_FUNNEL_STATE);

  useEffect(() => {
    const applyNext = (next: CheckoutFunnelState) => {
      setState((prev) =>
        prev.mode === next.mode &&
        prev.source === next.source &&
        prev.isReady === next.isReady &&
        prev.exposureFired === next.exposureFired
          ? prev
          : next
      );
    };

    const resolveMode = () => {
      // 1. QA / URL override takes strict priority and NEVER calls getPostHogFeatureFlag
      const override = readUrlFunnelOverride();
      if (override) {
        persistCheckoutFunnel(override, 'url_override');
        applyNext({
          mode: override,
          source: 'url_override',
          isReady: true,
          exposureFired: false,
        });
        return;
      }

      // 2. Consent denied / staff / bot traffic resolves immediately without deadlock
      if (!canRunClientTracking()) {
        applyNext({
          mode: 'add_to_cart',
          source: 'default',
          isReady: true,
          exposureFired: false,
        });
        return;
      }

      // 3. Evaluate PostHog feature flag when available
      const flagValue = getPostHogFeatureFlag(CHECKOUT_FUNNEL_FLAG_KEY);
      const normalized = normalizeCheckoutFunnelMode(flagValue);
      if (normalized) {
        persistCheckoutFunnel(normalized, 'experiment');
        applyNext({
          mode: normalized,
          source: 'experiment',
          isReady: true,
          exposureFired: true,
        });
        return;
      }

      if (arePostHogFeatureFlagsLoaded() || isPostHogClientDisabled()) {
        applyNext({
          mode: 'add_to_cart',
          source: 'default',
          isReady: true,
          exposureFired: false,
        });
        return;
      }

      // 4. Same-session cache reduces layout shift while PostHog flags finish booting
      const cached = readPersistedCheckoutFunnel();
      if (cached && cached.source === 'experiment') {
        setState((prev) =>
          prev.isReady
            ? prev
            : {
                mode: cached.mode,
                source: 'experiment',
                isReady: false,
                exposureFired: false,
              }
        );
      }
    };

    resolveMode();
    const unsubscribe = onPostHogFeatureFlags(resolveMode);
    const fallbackTimer = window.setTimeout(() => {
      setState((prev) => (prev.isReady ? prev : { ...prev, isReady: true }));
    }, FLAG_RESOLUTION_FALLBACK_MS);

    return () => {
      window.clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, []);

  return state;
}

export function useCheckoutFunnelMode(): CheckoutFunnelMode {
  return useCheckoutFunnelState().mode;
}
