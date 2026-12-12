'use client';

/**
 * Next.js 16 Official Client Instrumentation Hook
 * Pre-hydrates PostHog before React mounts so feature flags (e.g. checkout-funnel-mode)
 * resolve immediately without an async waterfall or CTA layout flicker.
 * Respects /admin isolation, consent, staff/internal cookies, and bot filters.
 */
import { canRunClientTracking, isAdminTrackingPath } from '@/lib/tracking/client-traffic-filter';
import { initPostHogClient } from '@/lib/tracking/posthog-client';

const POSTHOG_KEY = (process.env.NEXT_PUBLIC_POSTHOG_KEY || '').trim();
const POSTHOG_ENABLED = process.env.NEXT_PUBLIC_POSTHOG_ENABLED !== 'false';
const POSTHOG_DIRECT_HOST = (process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com').trim();
const POSTHOG_HOST =
  process.env.NEXT_PUBLIC_POSTHOG_DISABLE_PROXY === 'true'
    ? POSTHOG_DIRECT_HOST
    : (process.env.NEXT_PUBLIC_POSTHOG_PROXY_PATH || '/ingest').trim() || '/ingest';
const POSTHOG_UI_HOST = /eu\./i.test(POSTHOG_DIRECT_HOST)
  ? 'https://eu.posthog.com'
  : 'https://us.posthog.com';
const POSTHOG_REPLAY_ENABLED = process.env.NEXT_PUBLIC_POSTHOG_REPLAY_ENABLED !== 'false';

if (
  typeof window !== 'undefined' &&
  POSTHOG_ENABLED &&
  POSTHOG_KEY.startsWith('phc_') &&
  !isAdminTrackingPath() &&
  canRunClientTracking()
) {
  initPostHogClient({
    key: POSTHOG_KEY,
    host: POSTHOG_HOST,
    uiHost: POSTHOG_UI_HOST,
    replayEnabled: POSTHOG_REPLAY_ENABLED,
  });
}
