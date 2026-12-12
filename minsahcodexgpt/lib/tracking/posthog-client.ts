'use client';

import posthog from 'posthog-js';
import { canRunClientTracking, hasInternalTrafficMarker } from '@/lib/tracking/client-traffic-filter';
import { isAnyCommerceDebugEnabled, recordCommerceDebugEntry } from '@/lib/tracking/commerce-debug-store';

let initialized = false;
let featureFlagsLoaded = false;
let clientDisabled = false;
let initializedKey = '';
let replayAllowedByConfig = true;
let lastIdentifiedUserId: string | null = null;
let pendingIdentifyUserId: string | null = null;
const MAX_PENDING_EVENTS = 50;
const MAX_PENDING_EXCEPTIONS = 10;
let pendingEvents: Array<{ eventName: string; properties?: Record<string, unknown> }> = [];
let pendingExceptions: Array<{ error: unknown; additionalProperties?: Record<string, unknown> }> = [];
const flagListeners = new Set<() => void>();

export type CheckoutFunnelMode = 'add_to_cart' | 'buy_now_modal' | 'inline_checkout';

export function normalizeCheckoutFunnelMode(value: unknown): CheckoutFunnelMode | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'add_to_cart' || normalized === 'buy_now_modal' || normalized === 'inline_checkout') {
    return normalized;
  }
  return null;
}

function notifyFlagListeners() {
  for (const listener of flagListeners) {
    try {
      listener();
    } catch {}
  }
}

export type PostHogClientInitConfig = {
  key: string;
  host?: string;
  uiHost?: string;
  replayEnabled?: boolean;
  debug?: boolean;
};

function isAdminPath(pathname = typeof window !== 'undefined' ? window.location.pathname : '') {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

function isAccountPath(pathname = typeof window !== 'undefined' ? window.location.pathname : '') {
  return pathname === '/account' || pathname.startsWith('/account/');
}

function extractEventPathname(properties?: Record<string, unknown>): string {
  if (typeof properties?.$pathname === 'string' && properties.$pathname.trim()) {
    return properties.$pathname.trim();
  }
  if (typeof properties?.$current_url === 'string' && properties.$current_url.trim()) {
    try {
      return new URL(properties.$current_url).pathname;
    } catch {
      return '';
    }
  }
  return typeof window !== 'undefined' ? window.location.pathname : '';
}

function buildTracingHosts(): string[] {
  const hosts = new Set<string>(['minsahbeauty.cloud', 'localhost']);
  if (typeof window !== 'undefined' && window.location.hostname) {
    hosts.add(window.location.hostname);
  }
  return Array.from(hosts);
}

export function isPostHogClientReady() {
  return initialized;
}

export function arePostHogFeatureFlagsLoaded() {
  return featureFlagsLoaded;
}

export function isPostHogClientDisabled() {
  return clientDisabled;
}

export function markPostHogClientDisabled() {
  if (initialized) return;
  if (clientDisabled) return;
  clientDisabled = true;
  notifyFlagListeners();
}

export function initPostHogClient(config: PostHogClientInitConfig) {
  if (typeof window === 'undefined') return false;
  if (!canRunClientTracking()) return false;
  if (isAdminPath()) return false;

  const key = config.key.trim();
  const host = (config.host?.trim() || '/ingest').replace(/\/$/, '');
  const isEuHost = /eu\.i\.posthog\.com|eu\.posthog\.com/i.test(host);
  const uiHost = (config.uiHost?.trim() || (isEuHost ? 'https://eu.posthog.com' : 'https://us.posthog.com')).replace(/\/$/, '');
  if (!key || !key.startsWith('phc_')) return false;

  if (initialized) {
    replayAllowedByConfig = config.replayEnabled !== false;
    if (initializedKey === key && posthog.has_opted_out_capturing()) {
      posthog.opt_in_capturing();
    }
    return true;
  }

  posthog.init(key, {
    api_host: host,
    ui_host: uiHost,
    defaults: '2026-08-30',
    person_profiles: 'identified_only',
    debug: Boolean(config.debug),
    autocapture: true,
    capture_exceptions: true,
    tracing_headers: buildTracingHosts(),
    disable_session_recording: config.replayEnabled === false || window.location.pathname.startsWith('/account'),
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: '[data-ph-mask], [data-sensitive="true"]',
    },
    persistence: 'localStorage+cookie',
    cross_subdomain_cookie: false,
    before_send: (event) => {
      if (!event) return null;
      const eventPath = extractEventPathname(event.properties as Record<string, unknown> | undefined);
      if (isAdminPath() || isAdminPath(eventPath)) {
        try {
          posthog.stopSessionRecording();
        } catch {}
        return null;
      }
      if (isAccountPath() || isAccountPath(eventPath)) {
        try {
          if (posthog.sessionRecordingStarted()) {
            posthog.stopSessionRecording();
          }
        } catch {}
      }
      return event;
    },
  });

  initialized = true;
  clientDisabled = false;
  initializedKey = key;
  replayAllowedByConfig = config.replayEnabled !== false;

  const flushPendingCaptures = () => {
    if (pendingEvents.length > 0) {
      const queuedEvents = pendingEvents;
      pendingEvents = [];
      for (const item of queuedEvents) {
        posthog.capture(item.eventName, item.properties);
      }
    }
    if (pendingExceptions.length > 0) {
      const queuedExceptions = pendingExceptions;
      pendingExceptions = [];
      for (const item of queuedExceptions) {
        posthog.captureException(item.error, item.additionalProperties);
      }
    }
  };

  if (pendingIdentifyUserId) {
    const queuedId = pendingIdentifyUserId;
    pendingIdentifyUserId = null;
    identifyPostHogUser(queuedId);
  }

  // Wait briefly for feature flags so early queued events carry $feature/checkout-funnel-mode
  const flagFlushFallbackTimer = window.setTimeout(flushPendingCaptures, 1200);
  try {
    posthog.onFeatureFlags(() => {
      featureFlagsLoaded = true;
      window.clearTimeout(flagFlushFallbackTimer);
      flushPendingCaptures();
      notifyFlagListeners();
    });
  } catch {
    window.clearTimeout(flagFlushFallbackTimer);
    flushPendingCaptures();
  }
  notifyFlagListeners();
  return true;
}

export function syncPostHogDebugMode(enabled: boolean) {
  if (!initialized || typeof window === 'undefined') return;
  try {
    posthog.debug(Boolean(enabled));
  } catch {}
}

export function syncPostHogRouteState(pathname: string) {
  if (!initialized || typeof window === 'undefined') return;
  const markInternalIfSupported = () => {
    try {
      (posthog as unknown as { setInternalOrTestUser?: () => void }).setInternalOrTestUser?.();
    } catch {}
  };
  if (isAdminPath(pathname)) {
    markInternalIfSupported();
    posthog.stopSessionRecording();
    if (!posthog.has_opted_out_capturing()) {
      posthog.opt_out_capturing();
    }
    return;
  }
  if (!canRunClientTracking()) {
    if (hasInternalTrafficMarker()) {
      markInternalIfSupported();
    }
    if (!posthog.has_opted_out_capturing()) {
      posthog.opt_out_capturing();
    }
    return;
  }
  if (posthog.has_opted_out_capturing()) {
    posthog.opt_in_capturing();
  }
  if (pathname.startsWith('/account')) {
    posthog.stopSessionRecording();
    return;
  }
  if (replayAllowedByConfig) {
    try {
      if (!posthog.sessionRecordingStarted()) {
        posthog.startSessionRecording();
      }
    } catch {}
  }
}

export function syncPostHogConsentState(allowed: boolean) {
  if (typeof window === 'undefined') return;
  if (!allowed || isAdminPath()) {
    lastIdentifiedUserId = null;
    pendingIdentifyUserId = null;
    pendingEvents = [];
    pendingExceptions = [];
    if (!initialized) return;
    posthog.stopSessionRecording();
    posthog.opt_out_capturing();
    posthog.reset();
    return;
  }
  if (!initialized) return;
  if (posthog.has_opted_out_capturing()) {
    posthog.opt_in_capturing();
  }
  const currentPath = window.location.pathname;
  if (replayAllowedByConfig && !currentPath.startsWith('/account')) {
    try {
      if (!posthog.sessionRecordingStarted()) {
        posthog.startSessionRecording();
      }
    } catch {}
  }
}

export function identifyPostHogUser(userId?: string | null) {
  if (typeof window === 'undefined') return;
  if (!canRunClientTracking() || isAdminPath()) return;
  const cleanId = userId?.trim();
  if (!cleanId || lastIdentifiedUserId === cleanId) return;
  if (!initialized) {
    pendingIdentifyUserId = cleanId;
    return;
  }
  posthog.identify(cleanId);
  lastIdentifiedUserId = cleanId;
}

export function resetPostHogUser() {
  lastIdentifiedUserId = null;
  pendingIdentifyUserId = null;
  pendingEvents = [];
  pendingExceptions = [];
  if (!initialized || typeof window === 'undefined') return;
  posthog.reset();
}

export function capturePostHogEvent(
  eventName: string,
  properties?: Record<string, unknown>
) {
  if (typeof window === 'undefined') return;
  if (!canRunClientTracking() || isAdminPath()) return;
  if (!initialized) {
    if (pendingEvents.length < MAX_PENDING_EVENTS) {
      pendingEvents.push({ eventName, properties });
    }
    return;
  }
  posthog.capture(eventName, properties);
  if (isAnyCommerceDebugEnabled()) {
    recordCommerceDebugEntry({
      source: 'POSTHOG',
      eventName,
      health: 'ok',
      value: typeof properties?.value === 'number' ? properties.value : null,
      currency: typeof properties?.currency === 'string' ? properties.currency : null,
      itemIds: Array.isArray(properties?.content_ids)
        ? (properties.content_ids as unknown[]).map(String).slice(0, 8)
        : typeof properties?.product_id === 'string'
          ? [properties.product_id]
          : undefined,
      checkoutFlow: typeof properties?.checkout_flow === 'string' ? properties.checkout_flow : null,
      distinctId: posthog.get_distinct_id?.() ?? null,
      sessionId: posthog.get_session_id?.() ?? null,
    });
  }
}

export function capturePostHogException(
  error: unknown,
  additionalProperties?: Record<string, unknown>
) {
  if (typeof window === 'undefined') return;
  if (!canRunClientTracking() || isAdminPath()) return;
  if (!initialized) {
    if (pendingExceptions.length < MAX_PENDING_EXCEPTIONS) {
      pendingExceptions.push({ error, additionalProperties });
    }
    return;
  }
  posthog.captureException(error, additionalProperties);
}

export function getPostHogFeatureFlag(
  key: string,
  options?: { sendEvent?: boolean }
): string | boolean | undefined {
  if (!initialized || typeof window === 'undefined') return undefined;
  if (!canRunClientTracking() || isAdminPath()) return undefined;
  try {
    if (options && typeof options.sendEvent === 'boolean') {
      return posthog.getFeatureFlag(key, { send_event: options.sendEvent });
    }
    return posthog.getFeatureFlag(key);
  } catch {
    return undefined;
  }
}

export function onPostHogFeatureFlags(callback: () => void): () => void {
  flagListeners.add(callback);
  if (initialized && typeof window !== 'undefined') {
    try {
      callback();
    } catch {}
  }
  return () => {
    flagListeners.delete(callback);
  };
}

export function getPostHogBrowserIdentity(): {
  distinctId?: string;
  sessionId?: string;
} {
  if (!initialized || typeof window === 'undefined') return {};
  try {
    return {
      distinctId: posthog.get_distinct_id() || undefined,
      sessionId: posthog.get_session_id() || undefined,
    };
  } catch {
    return {};
  }
}
