'use client';

import { isClientDebugChannelAllowed } from '@/lib/tracking/debug-config';

export type CommerceDebugChannel = 'pdp' | 'checkout' | 'funnel';

export const COMMERCE_DEBUG_KEYS: Record<CommerceDebugChannel, string> = {
  pdp: 'mb_pdp_posthog-g4a_debug',
  checkout: 'mb_checkout_posthog-g4a_debug',
  funnel: 'mb_posthog_funnel_checkout_debug',
};

export const COMMERCE_DEBUG_EVENT = 'mb:commerce-debug-event';
export const COMMERCE_DEBUG_SNAPSHOT_EVENT = 'mb:commerce-debug-snapshot';

const ENTRIES_STORAGE_KEY = 'mb_commerce_debug_entries_v1';
const SNAPSHOTS_STORAGE_KEY = 'mb_commerce_debug_snapshots_v1';
const MAX_ENTRIES = 120;

export type CommerceDebugHealth = 'ok' | 'warn' | 'err';

export interface CommerceDebugEntry {
  id: string;
  ts: number;
  time: string;
  path: string;
  source: 'GA4' | 'POSTHOG' | 'META' | 'API' | 'PDP' | 'CHECKOUT' | 'FUNNEL';
  eventName: string;
  health: CommerceDebugHealth;
  value?: number | null;
  currency?: string | null;
  itemIds?: string[];
  checkoutFlow?: string | null;
  distinctId?: string | null;
  sessionId?: string | null;
  status?: string | null;
  detail?: string | null;
}

export interface CommerceDebugSnapshots {
  pdp?: {
    productId: string;
    sku?: string | null;
    variantId?: string | null;
    variantSku?: string | null;
    effectivePrice: number;
    regularPrice: number;
    saleState?: string | null;
    quantity: number;
    canPurchase: boolean;
    hasFreeDelivery?: boolean;
    funnelMode?: string | null;
    experimentSource?: string | null;
    updatedAt: string;
  };
  checkout?: {
    mode: 'universal_checkout' | 'inline_checkout' | 'buy_now_modal';
    itemCount: number;
    subtotal: number;
    couponCode?: string | null;
    discount: number;
    shippingCost: number;
    finalTotal: number;
    paymentMethod?: string | null;
    freeDeliveryUnlocked: boolean;
    idempotencyKeyPresent: boolean;
    posthogHeadersAttached?: boolean;
    updatedAt: string;
  };
  funnel?: {
    flagKey: string;
    activeFlow: string;
    source: string;
    distinctId?: string | null;
    sessionId?: string | null;
    exposureFired?: boolean;
    updatedAt: string;
  };
}

function nowTimeString(): string {
  try {
    return new Date().toLocaleTimeString('en-GB', { hour12: false });
  } catch {
    return new Date().toISOString().slice(11, 19);
  }
}

export function isCommerceDebugChannelEnabled(channel: CommerceDebugChannel): boolean {
  if (typeof window === 'undefined') return false;
  const key = COMMERCE_DEBUG_KEYS[channel];
  if (!isClientDebugChannelAllowed(channel)) {
    try {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    } catch {}
    return false;
  }
  try {
    const sp = new URLSearchParams(window.location.search);
    const param = sp.get(key);
    if (param === '1' || param === 'true') {
      try {
        sessionStorage.setItem(key, '1');
        localStorage.setItem(key, '1');
      } catch {}
      return true;
    }
    if (param === '0' || param === 'false') {
      try {
        sessionStorage.removeItem(key);
        localStorage.removeItem(key);
      } catch {}
      return false;
    }
    return sessionStorage.getItem(key) === '1' || localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function isAnyCommerceDebugEnabled(): boolean {
  return (
    isCommerceDebugChannelEnabled('pdp') ||
    isCommerceDebugChannelEnabled('checkout') ||
    isCommerceDebugChannelEnabled('funnel')
  );
}

export function setCommerceDebugChannelEnabled(channel: CommerceDebugChannel, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  const key = COMMERCE_DEBUG_KEYS[channel];
  const allowedEnabled = enabled && isClientDebugChannelAllowed(channel);
  try {
    if (allowedEnabled) {
      sessionStorage.setItem(key, '1');
      localStorage.setItem(key, '1');
    } else {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    }
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(COMMERCE_DEBUG_SNAPSHOT_EVENT));
  } catch {}
}

export function readCommerceDebugEntries(): CommerceDebugEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(ENTRIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function clearCommerceDebugEntries(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(ENTRIES_STORAGE_KEY);
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent(COMMERCE_DEBUG_EVENT, { detail: [] }));
  } catch {}
}

export function recordCommerceDebugEntry(
  entry: Omit<CommerceDebugEntry, 'id' | 'ts' | 'time' | 'path'> & { path?: string },
): void {
  if (typeof window === 'undefined' || !isAnyCommerceDebugEnabled()) return;
  const fullEntry: CommerceDebugEntry = {
    id: `dbg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ts: Date.now(),
    time: nowTimeString(),
    path: entry.path ?? window.location.pathname,
    ...entry,
  };
  try {
    const prev = readCommerceDebugEntries();
    const next = [fullEntry, ...prev].slice(0, MAX_ENTRIES);
    sessionStorage.setItem(ENTRIES_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(COMMERCE_DEBUG_EVENT, { detail: next }));
  } catch {}
}

export function readCommerceDebugSnapshots(): CommerceDebugSnapshots {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(SNAPSHOTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function updateCommerceDebugSnapshot<K extends keyof CommerceDebugSnapshots>(
  section: K,
  value: CommerceDebugSnapshots[K],
): void {
  if (typeof window === 'undefined' || !isAnyCommerceDebugEnabled()) return;
  try {
    const current = readCommerceDebugSnapshots();
    const next: CommerceDebugSnapshots = { ...current, [section]: value };
    sessionStorage.setItem(SNAPSHOTS_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(COMMERCE_DEBUG_SNAPSHOT_EVENT, { detail: next }));
  } catch {}
}
