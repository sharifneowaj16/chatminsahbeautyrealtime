'use client';

import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';

export const GA4_INIT_READY_EVENT = 'mb:ga4-init-ready';

type QueuedGa4Event = {
  eventName: string;
  params: Record<string, unknown>;
};

const MAX_QUEUED_GA4_EVENTS = 60;
const FALLBACK_FLUSH_TIMEOUT_MS = 2_000;

let initialPageViewSent = false;
let pendingGa4Events: QueuedGa4Event[] = [];
let readyListenerAttached = false;
let fallbackFlushTimer: number | null = null;

type Ga4Window = Window & {
  gtag?: (...args: unknown[]) => void;
  __mbGa4InitReady?: boolean;
  __mbGa4Enabled?: boolean;
};

function isGa4ScriptReady(): boolean {
  if (typeof window === 'undefined') return false;
  const gaWin = window as Ga4Window;
  if (gaWin.__mbGa4Enabled === false) return false;
  return typeof gaWin.gtag === 'function' && gaWin.__mbGa4InitReady === true;
}

function clearFallbackTimer() {
  if (fallbackFlushTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(fallbackFlushTimer);
    fallbackFlushTimer = null;
  }
}

function flushPendingGa4Events() {
  if (typeof window === 'undefined') return;
  if (!canRunClientTracking()) {
    pendingGa4Events = [];
    clearFallbackTimer();
    return;
  }
  if (!isGa4ScriptReady()) return;

  const gaWin = window as Ga4Window;
  if (pendingGa4Events.length === 0) return;

  const toFlush = pendingGa4Events;
  pendingGa4Events = [];
  clearFallbackTimer();

  for (const item of toFlush) {
    if (String(item.eventName).toLowerCase() === 'purchase') continue;
    try {
      gaWin.gtag?.('event', item.eventName, item.params);
    } catch {
      // Never block storefront UX on analytics errors
    }
  }
}

function scheduleFallbackFlush() {
  if (typeof window === 'undefined' || fallbackFlushTimer !== null) return;
  fallbackFlushTimer = window.setTimeout(() => {
    fallbackFlushTimer = null;
    if (isGa4ScriptReady()) {
      flushPendingGa4Events();
    }
  }, FALLBACK_FLUSH_TIMEOUT_MS);
}

function ensureReadyListener() {
  if (readyListenerAttached || typeof window === 'undefined') return;
  readyListenerAttached = true;
  window.addEventListener(GA4_INIT_READY_EVENT, () => {
    if (initialPageViewSent) {
      flushPendingGa4Events();
    } else if (pendingGa4Events.length > 0) {
      scheduleFallbackFlush();
    }
  });
}

export function isGa4InitialPageViewSent(): boolean {
  return initialPageViewSent;
}

export function markGa4InitialPageViewSent() {
  initialPageViewSent = true;
  flushPendingGa4Events();
}

export function dispatchGa4EventOrdered(
  eventName: string,
  params: Record<string, unknown> = {}
): 'sent' | 'queued' | 'skipped' {
  if (typeof window === 'undefined' || !canRunClientTracking()) return 'skipped';
  if (String(eventName).toLowerCase() === 'purchase') return 'skipped';

  const gaWin = window as Ga4Window;
  if (gaWin.__mbGa4Enabled === false) return 'skipped';

  ensureReadyListener();

  if (isGa4ScriptReady() && initialPageViewSent) {
    try {
      gaWin.gtag?.('event', eventName, params);
      return 'sent';
    } catch {
      return 'skipped';
    }
  }

  if (pendingGa4Events.length < MAX_QUEUED_GA4_EVENTS) {
    pendingGa4Events.push({ eventName, params });
  }
  if (isGa4ScriptReady()) {
    scheduleFallbackFlush();
  }
  return 'queued';
}
