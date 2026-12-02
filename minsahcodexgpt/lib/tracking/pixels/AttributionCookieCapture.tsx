'use client';
import { Suspense, useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { normalizeMetaExternalIdValue } from '@/lib/tracking/meta-external-id';
import { isPaymentGatewayReferralUrl, isPaymentReturnPath } from '@/lib/tracking/payment-gateway-referrals';
import {
  canLoadNonEssentialTracking,
  CURRENT_TRACKING_CONSENT_VERSION,
  getClientTrackingConsent,
  getClientTrackingConsentVersion,
} from '@/lib/tracking/tracking-consent';
import { ensureAttributionSessionId } from '@/lib/attribution/cookies';
import { cleanTikTokAttributionValue, resolveTikTokClickIdMaxAgeSeconds, TIKTOK_CLICK_ID_COOKIE } from '@/lib/tracking/tiktok-attribution';

const VISITOR_COOKIE = 'mb_vid';
const ATTRIBUTION_COOKIE = 'mb_attribution';
const FIRST_LANDING_PATH_COOKIE = 'mb_first_landing_path';
const FIRST_LANDING_URL_COOKIE = 'mb_first_landing_url';
const REFERRER_COOKIE = 'mb_referrer';
const LAST_NON_GATEWAY_REFERRER_COOKIE = 'mb_last_non_gateway_referrer';
const VISITOR_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;
const FBC_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;
const FBP_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;
const ATTRIBUTION_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;
const TIKTOK_CLICK_ID_MAX_AGE_SECONDS = resolveTikTokClickIdMaxAgeSeconds(process.env.NEXT_PUBLIC_TIKTOK_CLICK_ID_MAX_AGE_DAYS);
const ATTRIBUTION_PARAMS = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term','campaign_id','adset_id','ad_id','placement','offer_version','ab_variant','coupon_code','free_delivery_threshold','landing_offer','campaign_source_url'] as const;
const SENSITIVE_URL_PARAMS = ['bpt','token','access_token','signature','sig','email','phone','mobile','msisdn','secret','auth','session','nonce'];
type AttributionParam = (typeof ATTRIBUTION_PARAMS)[number];

function hasCurrentExplicitGrant() {
  return getClientTrackingConsent() === 'granted' && getClientTrackingConsentVersion() === CURRENT_TRACKING_CONSENT_VERSION && canLoadNonEssentialTracking(getClientTrackingConsent(), getClientTrackingConsentVersion());
}
function getCookieValue(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  if (!match) return undefined;
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}
function setCookie(name: string, value: string, maxAgeSeconds: number) {
  if (typeof document === 'undefined' || !hasCurrentExplicitGrant()) return;
  const secure = window.location.protocol === 'https:' ? ';Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)};max-age=${maxAgeSeconds};path=/;SameSite=Lax${secure}`;
}
function ensureVisitorId() {
  const existing = normalizeMetaExternalIdValue(getCookieValue(VISITOR_COOKIE));
  if (existing) { setCookie(VISITOR_COOKIE, existing, VISITOR_MAX_AGE_SECONDS); return existing; }
  const generated = normalizeMetaExternalIdValue(typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `vid_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  if (!generated) return undefined;
  setCookie(VISITOR_COOKIE, generated, VISITOR_MAX_AGE_SECONDS);
  return generated;
}
function ensureFbpCookie() {
  if (!hasCurrentExplicitGrant()) return undefined;
  const existing = getCookieValue('_fbp');
  if (existing) return existing;
  const generated = `fb.1.${Date.now()}.${Math.floor(1000000000 + Math.random() * 9000000000)}`;
  setCookie('_fbp', generated, FBP_MAX_AGE_SECONDS);
  return generated;
}
function sanitizeUrl(rawUrl: string | undefined) {
  if (!rawUrl) return undefined;
  try { const url = new URL(rawUrl, window.location.origin); for (const param of SENSITIVE_URL_PARAMS) url.searchParams.delete(param); return url.toString(); } catch { return undefined; }
}
function sanitizePath() {
  try { const url = new URL(window.location.href); for (const param of SENSITIVE_URL_PARAMS) url.searchParams.delete(param); return `${url.pathname}${url.search}${url.hash}`; } catch { return window.location.pathname; }
}
function captureTikTokClickId(searchParams: URLSearchParams) {
  if (!hasCurrentExplicitGrant()) return;
  const ttclid = cleanTikTokAttributionValue(searchParams.get('ttclid'));
  if (!ttclid || getCookieValue(TIKTOK_CLICK_ID_COOKIE)) return;
  setCookie(TIKTOK_CLICK_ID_COOKIE, ttclid, TIKTOK_CLICK_ID_MAX_AGE_SECONDS);
}
const CAMPAIGN_TOUCH_KEYS: readonly AttributionParam[] = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'campaign_id',
  'adset_id',
  'ad_id',
  'placement',
  'campaign_source_url',
];

function parseStoredAttributionCookie(): Record<string, string> {
  let raw = getCookieValue(ATTRIBUTION_COOKIE);
  if (!raw) return {};
  for (let i = 0; i < 2; i += 1) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const result: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) result[k] = v.trim();
        }
        return result;
      }
      return {};
    } catch {
      try {
        const decoded = decodeURIComponent(raw);
        if (decoded === raw) break;
        raw = decoded;
      } catch {
        break;
      }
    }
  }
  return {};
}

function captureFbcFromFbclid(searchParams: URLSearchParams) {
  if (!hasCurrentExplicitGrant()) return;
  const fbclid = searchParams.get('fbclid')?.trim()?.slice(0, 500);
  if (!fbclid) return;
  const existingFbc = getCookieValue('_fbc');
  const existingFbclid = existingFbc?.split('.').slice(3).join('.');
  if (existingFbclid === fbclid) return;
  setCookie('_fbc', `fb.1.${Date.now()}.${fbclid}`, FBC_MAX_AGE_SECONDS);
}
function normalizeAttributionValue(param: AttributionParam, value: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (param === 'campaign_source_url') return sanitizeUrl(trimmed);
  return trimmed.slice(0, 300);
}
function captureAttribution(searchParams: URLSearchParams) {
  if (!hasCurrentExplicitGrant()) return;
  const incoming = ATTRIBUTION_PARAMS.reduce<Record<string, string>>((acc, param) => {
    const value = normalizeAttributionValue(param, searchParams.get(param));
    if (value) acc[param] = value;
    return acc;
  }, {});
  if (Object.keys(incoming).length === 0) return;

  const existing = parseStoredAttributionCookie();
  const isNewCampaignTouch = Boolean(
    incoming.utm_source || incoming.utm_campaign || incoming.campaign_id
  );
  const merged: Record<string, string> = { ...existing };
  if (isNewCampaignTouch) {
    for (const key of CAMPAIGN_TOUCH_KEYS) {
      delete merged[key];
    }
  }
  Object.assign(merged, incoming);
  if (isNewCampaignTouch || !merged.campaign_source_url) {
    const sourceUrl = incoming.campaign_source_url ?? sanitizeUrl(window.location.href);
    if (sourceUrl) merged.campaign_source_url = sourceUrl;
  }
  setCookie(ATTRIBUTION_COOKIE, JSON.stringify(merged), ATTRIBUTION_MAX_AGE_SECONDS);
}
async function syncFirstPartyAttribution(searchParams: URLSearchParams, visitorId?: string) {
  if (!hasCurrentExplicitGrant()) return;
  const sessionId = ensureAttributionSessionId();
  if (!sessionId && !visitorId) return;
  const stored = parseStoredAttributionCookie();
  const value = (name: string) => searchParams.get(name)?.trim() || stored[name];
  try {
    await fetch('/api/attribution/capture', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({
        sessionId, visitorId, landingPage: sanitizeUrl(window.location.href),
        utm: { source: value('utm_source'), medium: value('utm_medium'), campaign: value('utm_campaign'), term: value('utm_term'), content: value('utm_content') },
        fbclid: searchParams.get('fbclid')?.trim() || undefined, fbp: getCookieValue('_fbp'), fbc: getCookieValue('_fbc'), capturedAt: new Date().toISOString(),
      }),
    });
  } catch { /* Keep browsing and checkout available if attribution capture is unavailable. */ }
}
function isSameOriginUrl(rawUrl: string) { try { return new URL(rawUrl).origin === window.location.origin; } catch { return false; } }
function captureFirstLandingAndReferrer() {
  if (!hasCurrentExplicitGrant()) return;
  const paymentReturn = isPaymentReturnPath(window.location.pathname);
  const existingPath = getCookieValue(FIRST_LANDING_PATH_COOKIE);
  if ((!existingPath || existingPath.includes('%25')) && !paymentReturn) {
    setCookie(FIRST_LANDING_PATH_COOKIE, sanitizePath(), ATTRIBUTION_MAX_AGE_SECONDS);
  }
  const existingLandingUrl = getCookieValue(FIRST_LANDING_URL_COOKIE);
  const hasInvalidDockerHost =
    !existingLandingUrl ||
    existingLandingUrl.includes('%25') ||
    !existingLandingUrl.includes(window.location.hostname);
  if (hasInvalidDockerHost && !paymentReturn) {
    const safeCurrentUrl = sanitizeUrl(window.location.href);
    if (safeCurrentUrl) setCookie(FIRST_LANDING_URL_COOKIE, safeCurrentUrl, ATTRIBUTION_MAX_AGE_SECONDS);
  }
  const safeReferrer = sanitizeUrl(document.referrer);
  if (!safeReferrer || isSameOriginUrl(safeReferrer) || isPaymentGatewayReferralUrl(safeReferrer)) return;
  setCookie(LAST_NON_GATEWAY_REFERRER_COOKIE, safeReferrer, ATTRIBUTION_MAX_AGE_SECONDS);
  if (!getCookieValue(REFERRER_COOKIE)) setCookie(REFERRER_COOKIE, safeReferrer, ATTRIBUTION_MAX_AGE_SECONDS);
}
function AttributionCookieCaptureInner() {
  const pathname = usePathname();
  const nextSearchParams = useSearchParams();
  const lastCapturedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !hasCurrentExplicitGrant()) return;
    const currentKey = `${window.location.pathname}${window.location.search}`;
    if (lastCapturedKeyRef.current === currentKey) return;
    lastCapturedKeyRef.current = currentKey;

    const visitorId = ensureVisitorId();
    ensureFbpCookie();
    const searchParams = new URLSearchParams(window.location.search);
    const paymentReturn = isPaymentReturnPath(window.location.pathname);
    captureTikTokClickId(searchParams);
    captureFbcFromFbclid(searchParams);
    if (!paymentReturn) captureAttribution(searchParams);
    captureFirstLandingAndReferrer();
    if (!paymentReturn) void syncFirstPartyAttribution(searchParams, visitorId);
  }, [pathname, nextSearchParams]);

  return null;
}

export default function AttributionCookieCapture() {
  return (
    <Suspense fallback={null}>
      <AttributionCookieCaptureInner />
    </Suspense>
  );
}
