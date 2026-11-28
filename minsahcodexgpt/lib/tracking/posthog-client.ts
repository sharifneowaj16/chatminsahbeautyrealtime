'use client';

import posthog from 'posthog-js';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';

let initialized = false;
let initializedKey = '';
let lastIdentifiedUserId: string | null = null;
let pendingIdentifyUserId: string | null = null;

export type PostHogClientInitConfig = {
  key: string;
  host?: string;
  replayEnabled?: boolean;
};

function isAdminPath(pathname = typeof window !== 'undefined' ? window.location.pathname : '') {
  return pathname.startsWith('/admin');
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

export function initPostHogClient(config: PostHogClientInitConfig) {
  if (typeof window === 'undefined') return false;
  if (!canRunClientTracking()) return false;
  if (isAdminPath()) return false;

  const key = config.key.trim();
  const host = (config.host?.trim() || 'https://us.i.posthog.com').replace(/\/$/, '');
  if (!key || !key.startsWith('phc_')) return false;

  if (initialized) {
    if (initializedKey === key && posthog.has_opted_out_capturing()) {
      posthog.opt_in_capturing();
    }
    return true;
  }

  posthog.init(key, {
    api_host: host,
    defaults: '2026-08-30',
    person_profiles: 'identified_only',
    autocapture: false,
    capture_exceptions: true,
    tracing_headers: buildTracingHosts(),
    disable_session_recording: config.replayEnabled === false || window.location.pathname.startsWith('/account'),
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: '[data-ph-mask], [data-sensitive="true"]',
    },
    persistence: 'localStorage+cookie',
    cross_subdomain_cookie: false,
  });

  initialized = true;
  initializedKey = key;
  if (pendingIdentifyUserId) {
    const queuedId = pendingIdentifyUserId;
    pendingIdentifyUserId = null;
    identifyPostHogUser(queuedId);
  }
  return true;
}

export function syncPostHogRouteState(pathname: string) {
  if (!initialized || typeof window === 'undefined') return;
  if (isAdminPath(pathname)) {
    posthog.stopSessionRecording();
    if (!posthog.has_opted_out_capturing()) {
      posthog.opt_out_capturing();
    }
    return;
  }
  if (!canRunClientTracking()) {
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
  }
}

export function syncPostHogConsentState(allowed: boolean) {
  if (!initialized || typeof window === 'undefined') return;
  if (allowed && !isAdminPath()) {
    if (posthog.has_opted_out_capturing()) {
      posthog.opt_in_capturing();
    }
  } else {
    lastIdentifiedUserId = null;
    posthog.stopSessionRecording();
    posthog.opt_out_capturing();
    posthog.reset();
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
  if (!initialized || typeof window === 'undefined') return;
  posthog.reset();
}

export function capturePostHogEvent(
  eventName: string,
  properties?: Record<string, unknown>
) {
  if (!initialized || typeof window === 'undefined') return;
  if (!canRunClientTracking() || isAdminPath()) return;
  posthog.capture(eventName, properties);
}

export function capturePostHogException(
  error: unknown,
  additionalProperties?: Record<string, unknown>
) {
  if (!initialized || typeof window === 'undefined') return;
  if (!canRunClientTracking() || isAdminPath()) return;
  posthog.captureException(error, additionalProperties);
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
