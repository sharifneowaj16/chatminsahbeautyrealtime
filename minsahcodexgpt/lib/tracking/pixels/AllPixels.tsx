'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { canRunClientTracking, getClientTrackingBlockReason, isAdminTrackingPath } from '@/lib/tracking/client-traffic-filter';
import { TRACKING_CONSENT_EVENT } from '@/lib/tracking/tracking-consent';
import {
  getClientMbDebugConfig,
  setClientMbDebugConfig,
  type MbDebugRuntimeConfig,
} from '@/lib/tracking/debug-config';
import { TrackingConsentBanner, TrackingConsentModeScript } from './TrackingConsentManager';

const AttributionCookieCapture = dynamic(() => import('./AttributionCookieCapture'), { ssr: false });
const MetaPixelProvider = dynamic(() => import('@/components/tracking/MetaPixelProvider'), { ssr: false });
const MetaDebugPanel = dynamic(() => import('./MetaDebugPanel'), { ssr: false });
const SearchDebugPanel = dynamic(() => import('@/components/search/SearchDebugPanel'), { ssr: false });
const CommerceDebugPanels = dynamic(() => import('@/components/tracking/CommerceDebugPanels'), { ssr: false });
const MetaEventBridge = dynamic(
  () => import('@/components/tracking/MetaEventBridge').then((module) => module.MetaEventBridge),
  { ssr: false },
);
const GoogleAnalytics = dynamic(() => import('./GoogleAnalytics'), { ssr: false });
const GoogleTagManager = dynamic(() => import('./GoogleTagManager'), { ssr: false });
const TikTokPixel = dynamic(() => import('./TikTokPixel'), { ssr: false });
const TikTokRouteTracker = dynamic(() => import('./TikTokRouteTracker'), { ssr: false });
const SnapchatPixel = dynamic(() => import('./SnapchatPixel'), { ssr: false });
const PinterestPixel = dynamic(() => import('./PinterestPixel'), { ssr: false });
const TwitterPixel = dynamic(() => import('./TwitterPixel'), { ssr: false });
const LinkedInPixel = dynamic(() => import('./LinkedInPixel'), { ssr: false });
const RedditPixel = dynamic(() => import('./RedditPixel'), { ssr: false });
const MicrosoftPixel = dynamic(() => import('./MicrosoftPixel'), { ssr: false });
const HotjarPixel = dynamic(() => import('./HotjarPixel'), { ssr: false });
const ClarityPixel = dynamic(() => import('./ClarityPixel'), { ssr: false });
const MixpanelPixel = dynamic(() => import('./MixpanelPixel'), { ssr: false });
const PostHogProvider = dynamic(() => import('./PostHogProvider'), { ssr: false });

type IdleTrackingWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

function useIdleTrackingReady(enabled: boolean) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setReady(false);
      return;
    }
    const idleWindow = window as IdleTrackingWindow;
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const handle = idleWindow.requestIdleCallback(() => setReady(true), { timeout: 2500 });
      return () => {
        if (typeof idleWindow.cancelIdleCallback === 'function') {
          idleWindow.cancelIdleCallback(handle);
        }
      };
    }
    const timer = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(timer);
  }, [enabled]);
  return ready;
}

const BUILD_TIME_FB_PIXEL_ID =
  process.env.NEXT_PUBLIC_META_PIXEL_ID ||
  process.env.NEXT_PUBLIC_FACEBOOK_PIXEL_ID ||
  process.env.NEXT_PUBLIC_FB_PIXEL_ID ||
  '';

const META_PIXEL_ENABLED_FLAG =
  process.env.NEXT_PUBLIC_META_PIXEL_ENABLED ||
  process.env.NEXT_PUBLIC_FB_PIXEL_ENABLED;

const BUILD_TIME_GA4_ID =
  process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID ||
  process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ||
  '';

const GA_ENABLED_FLAG = process.env.NEXT_PUBLIC_GA_ENABLED;

const BUILD_TIME_POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY || '';
const BUILD_TIME_POSTHOG_DIRECT_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com';
const BUILD_TIME_POSTHOG_HOST =
  process.env.NEXT_PUBLIC_POSTHOG_DISABLE_PROXY === 'true'
    ? BUILD_TIME_POSTHOG_DIRECT_HOST
    : (process.env.NEXT_PUBLIC_POSTHOG_PROXY_PATH || '/ingest');
const BUILD_TIME_POSTHOG_UI_HOST = /eu\./i.test(BUILD_TIME_POSTHOG_DIRECT_HOST)
  ? 'https://eu.posthog.com'
  : 'https://us.posthog.com';
const POSTHOG_ENABLED_FLAG = process.env.NEXT_PUBLIC_POSTHOG_ENABLED;
const POSTHOG_REPLAY_ENABLED_FLAG = process.env.NEXT_PUBLIC_POSTHOG_REPLAY_ENABLED;

export default function AllPixels() {
  const pathname = usePathname();
  const isAdminRoute = isAdminTrackingPath(pathname || '');
  const [trackingAllowed, setTrackingAllowed] = useState(false);
  const [blockReason, setBlockReason] = useState<string | null>('CLIENT_NOT_READY');
  const [runtimeFbPixelId, setRuntimeFbPixelId] = useState<string>(BUILD_TIME_FB_PIXEL_ID);
  const [runtimeGa4, setRuntimeGa4] = useState<{ enabled: boolean; measurementId: string }>({
    enabled: GA_ENABLED_FLAG !== 'false' && Boolean(BUILD_TIME_GA4_ID),
    measurementId: BUILD_TIME_GA4_ID,
  });
  const [runtimePostHog, setRuntimePostHog] = useState<{
    enabled: boolean;
    key: string;
    host: string;
    uiHost: string;
    replayEnabled: boolean;
  }>({
    enabled: POSTHOG_ENABLED_FLAG !== 'false' && Boolean(BUILD_TIME_POSTHOG_KEY),
    key: BUILD_TIME_POSTHOG_KEY,
    host: BUILD_TIME_POSTHOG_HOST,
    uiHost: BUILD_TIME_POSTHOG_UI_HOST,
    replayEnabled: POSTHOG_REPLAY_ENABLED_FLAG !== 'false',
  });
  const [runtimeDebugConfig, setRuntimeDebugConfig] = useState<MbDebugRuntimeConfig>(() =>
    getClientMbDebugConfig(),
  );

  useEffect(() => {
    let active = true;
    fetch('/api/tracking/debug-config', { credentials: 'same-origin', cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data || typeof data !== 'object') return;
        const normalized: MbDebugRuntimeConfig = {
          masterEnabled: Boolean(data.masterEnabled),
          meta: Boolean(data.masterEnabled && data.meta),
          search: Boolean(data.masterEnabled && data.search),
          pdp: Boolean(data.masterEnabled && data.pdp),
          checkout: Boolean(data.masterEnabled && data.checkout),
          funnel: Boolean(data.masterEnabled && data.funnel),
          ga4DebugMode: Boolean(data.ga4DebugMode),
          posthogDebugMode: Boolean(data.posthogDebugMode),
        };
        setClientMbDebugConfig(normalized);
        setRuntimeDebugConfig(normalized);
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isAdminRoute) {
      setBlockReason('ADMIN_PATH');
      setTrackingAllowed(false);
      void import('@/lib/tracking/posthog-client')
        .then((m) => m.syncPostHogRouteState(pathname || '/admin'))
        .catch(() => null);
      return;
    }
    const updateTrackingPermission = () => {
      const reason = getClientTrackingBlockReason();
      const allowed = !reason && canRunClientTracking();
      setBlockReason(reason);
      setTrackingAllowed(allowed);
    };
    updateTrackingPermission();
    window.addEventListener(TRACKING_CONSENT_EVENT, updateTrackingPermission);
    window.addEventListener('focus', updateTrackingPermission);
    window.addEventListener('pageshow', updateTrackingPermission);
    return () => {
      window.removeEventListener(TRACKING_CONSENT_EVENT, updateTrackingPermission);
      window.removeEventListener('focus', updateTrackingPermission);
      window.removeEventListener('pageshow', updateTrackingPermission);
    };
  }, [isAdminRoute, pathname]);

  useEffect(() => {
    if (isAdminRoute || runtimeFbPixelId || META_PIXEL_ENABLED_FLAG === 'false') return;
    let active = true;
    fetch('/api/facebook-capi', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.publicPixelId === 'string' && data.publicPixelId.trim()) {
          setRuntimeFbPixelId(data.publicPixelId.trim());
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [isAdminRoute, runtimeFbPixelId]);

  useEffect(() => {
    if (isAdminRoute) return;
    let active = true;
    fetch('/api/tracking/ga4-config', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const enabled = data.enabled === true && typeof data.measurementId === 'string' && Boolean(data.measurementId.trim());
        const measurementId = enabled ? data.measurementId.trim() : '';
        (window as Window & { __mbGa4Enabled?: boolean }).__mbGa4Enabled = enabled;
        setRuntimeGa4({ enabled, measurementId });
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [isAdminRoute]);

  useEffect(() => {
    if (isAdminRoute) return;
    let active = true;
    fetch('/api/tracking/posthog-config', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        const enabled =
          Boolean(data) &&
          data.enabled === true &&
          typeof data.key === 'string' &&
          Boolean(data.key.trim());
        if (!enabled) {
          void import('@/lib/tracking/posthog-client').then((m) => m.markPostHogClientDisabled());
        }
        if (!data) return;
        setRuntimePostHog({
          enabled,
          key: enabled ? data.key.trim() : '',
          host:
            typeof data.host === 'string' && data.host.trim()
              ? data.host.trim()
              : BUILD_TIME_POSTHOG_HOST,
          uiHost:
            typeof data.uiHost === 'string' && data.uiHost.trim()
              ? data.uiHost.trim()
              : BUILD_TIME_POSTHOG_UI_HOST,
          replayEnabled: data.replayEnabled !== false,
        });
      })
      .catch(() => {
        if (active) {
          void import('@/lib/tracking/posthog-client').then((m) => m.markPostHogClientDisabled());
        }
      });
    return () => {
      active = false;
    };
  }, [isAdminRoute]);

  const facebookPixelId = runtimeFbPixelId;
  const facebookPixelEnabled =
    META_PIXEL_ENABLED_FLAG === 'true' ||
    (!!facebookPixelId && META_PIXEL_ENABLED_FLAG !== 'false');
  const tiktokPixelId = process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID || '';
  const tiktokPixelEnabled = process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ENABLED === 'true' && !!tiktokPixelId;

  const config = {
    facebook: { enabled: facebookPixelEnabled, pixelId: facebookPixelId },
    google: {
      enabled: runtimeGa4.enabled,
      measurementId: runtimeGa4.measurementId,
      tagManagerId: process.env.NEXT_PUBLIC_GTM_ID || '',
    },
    tiktok: { enabled: tiktokPixelEnabled, pixelId: tiktokPixelId },
    snapchat: { enabled: process.env.NEXT_PUBLIC_SNAPCHAT_PIXEL_ENABLED === 'true', pixelId: process.env.NEXT_PUBLIC_SNAPCHAT_PIXEL_ID || '' },
    pinterest: { enabled: process.env.NEXT_PUBLIC_PINTEREST_TAG_ENABLED === 'true', tagId: process.env.NEXT_PUBLIC_PINTEREST_TAG_ID || '' },
    twitter: { enabled: process.env.NEXT_PUBLIC_TWITTER_PIXEL_ENABLED === 'true', pixelId: process.env.NEXT_PUBLIC_TWITTER_PIXEL_ID || '' },
    linkedin: { enabled: process.env.NEXT_PUBLIC_LINKEDIN_INSIGHT_ENABLED === 'true', partnerId: process.env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID || '' },
    reddit: { enabled: process.env.NEXT_PUBLIC_REDDIT_PIXEL_ENABLED === 'true', pixelId: process.env.NEXT_PUBLIC_REDDIT_PIXEL_ID || '' },
    microsoft: { enabled: process.env.NEXT_PUBLIC_MS_UET_ENABLED === 'true', uetTagId: process.env.NEXT_PUBLIC_MS_UET_TAG_ID || '' },
    hotjar: { enabled: process.env.NEXT_PUBLIC_HOTJAR_ENABLED === 'true', siteId: process.env.NEXT_PUBLIC_HOTJAR_SITE_ID || '' },
    clarity: { enabled: process.env.NEXT_PUBLIC_CLARITY_ENABLED === 'true', projectId: process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID || '' },
    mixpanel: { enabled: process.env.NEXT_PUBLIC_MIXPANEL_ENABLED === 'true', token: process.env.NEXT_PUBLIC_MIXPANEL_TOKEN || '' },
  };
  const gtmEnabled = process.env.NEXT_PUBLIC_GTM_ENABLED === 'true' && !!config.google.tagManagerId;
  const deferredExperienceTrackingReady = useIdleTrackingReady(trackingAllowed && (config.hotjar.enabled || config.clarity.enabled));

  if (isAdminRoute) {
    return null;
  }

  return (
    <>
      <TrackingConsentModeScript />
      <TrackingConsentBanner />
      {trackingAllowed ? (
        <>
          <AttributionCookieCapture />
          <MetaEventBridge />
          {config.facebook.enabled && config.facebook.pixelId && <MetaPixelProvider pixelId={config.facebook.pixelId} enabled />}
          {config.google.enabled && config.google.measurementId && (
            <GoogleAnalytics
              measurementId={config.google.measurementId}
              debugMode={runtimeDebugConfig.ga4DebugMode}
              enabled
            />
          )}
          {runtimePostHog.enabled && runtimePostHog.key && (
            <PostHogProvider
              apiKey={runtimePostHog.key}
              apiHost={runtimePostHog.host}
          uiHost={runtimePostHog.uiHost}
              replayEnabled={runtimePostHog.replayEnabled}
              debugMode={runtimeDebugConfig.posthogDebugMode}
              enabled
            />
          )}
          {gtmEnabled && <GoogleTagManager tagManagerId={config.google.tagManagerId} enabled />}
          {config.tiktok.enabled && config.tiktok.pixelId && <><TikTokPixel pixelId={config.tiktok.pixelId} enabled /><TikTokRouteTracker /></>}
          {config.snapchat.enabled && config.snapchat.pixelId && <SnapchatPixel pixelId={config.snapchat.pixelId} enabled />}
          {config.pinterest.enabled && config.pinterest.tagId && <PinterestPixel tagId={config.pinterest.tagId} enabled />}
          {config.twitter.enabled && config.twitter.pixelId && <TwitterPixel pixelId={config.twitter.pixelId} enabled />}
          {config.linkedin.enabled && config.linkedin.partnerId && <LinkedInPixel partnerId={config.linkedin.partnerId} enabled />}
          {config.reddit.enabled && config.reddit.pixelId && <RedditPixel pixelId={config.reddit.pixelId} enabled />}
          {config.microsoft.enabled && config.microsoft.uetTagId && <MicrosoftPixel uetTagId={config.microsoft.uetTagId} enabled />}
          {deferredExperienceTrackingReady && config.hotjar.enabled && config.hotjar.siteId && <HotjarPixel siteId={config.hotjar.siteId} enabled />}
          {deferredExperienceTrackingReady && config.clarity.enabled && config.clarity.projectId && <ClarityPixel projectId={config.clarity.projectId} enabled />}
          {config.mixpanel.enabled && config.mixpanel.token && <MixpanelPixel token={config.mixpanel.token} enabled />}
        </>
      ) : process.env.NODE_ENV !== 'production' && blockReason ? (
        <span data-mb-tracking-blocked={blockReason} hidden />
      ) : null}
      {runtimeDebugConfig.meta && (
        <MetaDebugPanel
          trackingBlocked={!trackingAllowed || !config.facebook.enabled || !config.facebook.pixelId}
          blockReason={
            !trackingAllowed
              ? blockReason || 'STAFF_IPS / Traffic Filter blocked'
              : !config.facebook.enabled
                ? 'Pixel disabled'
                : !config.facebook.pixelId
                  ? 'Missing Pixel ID'
                  : undefined
          }
        />
      )}
      {runtimeDebugConfig.search && <SearchDebugPanel />}
      {(runtimeDebugConfig.pdp || runtimeDebugConfig.checkout || runtimeDebugConfig.funnel) && (
        <CommerceDebugPanels />
      )}
    </>
  );
}
