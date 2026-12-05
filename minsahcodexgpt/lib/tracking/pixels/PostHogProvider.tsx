'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import {
  initPostHogClient,
  syncPostHogConsentState,
  syncPostHogDebugMode,
  syncPostHogRouteState,
} from '@/lib/tracking/posthog-client';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';
import { TRACKING_CONSENT_EVENT } from '@/lib/tracking/tracking-consent';

interface PostHogProviderProps {
  apiKey: string;
  apiHost: string;
  uiHost?: string;
  enabled?: boolean;
  replayEnabled?: boolean;
  debugMode?: boolean;
}

export default function PostHogProvider({
  apiKey,
  apiHost,
  uiHost,
  enabled = true,
  replayEnabled = true,
  debugMode = false,
}: PostHogProviderProps) {
  const pathname = usePathname();

  useEffect(() => {
    const currentPath = pathname || (typeof window !== 'undefined' ? window.location.pathname : '');
    if (currentPath.startsWith('/admin')) {
      syncPostHogRouteState(currentPath);
      return;
    }
    if (!enabled || !apiKey) return;
    initPostHogClient({ key: apiKey, host: apiHost, uiHost, replayEnabled, debug: debugMode });
    syncPostHogDebugMode(Boolean(debugMode));
    syncPostHogRouteState(currentPath);
  }, [apiKey, apiHost, uiHost, enabled, replayEnabled, debugMode, pathname]);

  useEffect(() => {
    const onConsentChange = () => {
      syncPostHogConsentState(canRunClientTracking());
    };
    window.addEventListener(TRACKING_CONSENT_EVENT, onConsentChange);
    return () => window.removeEventListener(TRACKING_CONSENT_EVENT, onConsentChange);
  }, []);

  return null;
}
