'use client';

import { useEffect, useState } from 'react';
import {
  getPostHogFeatureFlag,
  normalizeCheckoutFunnelMode,
  onPostHogFeatureFlags,
  type CheckoutFunnelMode,
} from '@/lib/tracking/posthog-client';

export const CHECKOUT_FUNNEL_FLAG_KEY = 'checkout-funnel-mode';

function readUrlFunnelOverride(): CheckoutFunnelMode | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    return normalizeCheckoutFunnelMode(params.get('funnel'));
  } catch {
    return null;
  }
}

export function useCheckoutFunnelMode(): CheckoutFunnelMode {
  const [mode, setMode] = useState<CheckoutFunnelMode>('add_to_cart');

  useEffect(() => {
    const resolveMode = () => {
      const override = readUrlFunnelOverride();
      if (override) {
        setMode(override);
        return;
      }

      const flagValue = getPostHogFeatureFlag(CHECKOUT_FUNNEL_FLAG_KEY);
      const normalized = normalizeCheckoutFunnelMode(flagValue);
      setMode(normalized ?? 'add_to_cart');
    };

    resolveMode();
    const unsubscribe = onPostHogFeatureFlags(resolveMode);
    return () => {
      unsubscribe();
    };
  }, []);

  return mode;
}
