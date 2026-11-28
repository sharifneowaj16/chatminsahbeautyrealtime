'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import {
  initPostHogClient,
  syncPostHogConsentState,
  syncPostHogRouteState,
} from '@/lib/tracking/posthog-client';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';
import { TRACKING_CONSENT_EVENT } from '@/lib/tracking/tracking-consent';

interface PostHogProviderProps {
  apiKey: string;
  apiHost: string;
  enabled?: boolean;
  replayEnabled?: boolean;
}

export default function PostHogProvider({
  apiKey,
  apiHost,
  enabled = true,
  replayEnabled = true,
}: PostHogProviderProps) {
  const pathname = usePathname();

  useEffect(() => {
    const currentPath = pathname || (typeof window !== 'undefined' ? window.location.pathname : '');
    if (currentPath.startsWith('/admin')) {
      syncPostHogRouteState(currentPath);
      return;
    }
    if (!enabled || !apiKey) return;
    initPostHogClient({ key: apiKey, host: apiHost, replayEnabled });
    syncPostHogRouteState(currentPath);
  }, [apiKey, apiHost, enabled, replayEnabled, pathname]);

  useEffect(() => {
    const onConsentChange = () => {
      syncPostHogConsentState(canRunClientTracking());
    };
    window.addEventListener(TRACKING_CONSENT_EVENT, onConsentChange);
    return () => window.removeEventListener(TRACKING_CONSENT_EVENT, onConsentChange);
  }, []);

  return null;
}
