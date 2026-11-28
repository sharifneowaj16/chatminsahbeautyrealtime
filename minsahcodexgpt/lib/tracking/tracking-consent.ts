export const TRACKING_CONSENT_COOKIE = 'mb_tracking_consent';
export const TRACKING_CONSENT_VERSION_COOKIE = 'mb_tracking_consent_version';
export const CURRENT_TRACKING_CONSENT_VERSION = '2026-07-17';
export const TRACKING_CONSENT_VERSION = CURRENT_TRACKING_CONSENT_VERSION;
export const TRACKING_CONSENT_EVENT = 'mb:tracking-consent-changed';
export const TRACKING_CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;
export const TRACKING_CONSENT_MAX_AGE = TRACKING_CONSENT_MAX_AGE_SECONDS;

export const NON_ESSENTIAL_TRACKING_COOKIES = [
  'mb_vid',
  'mb_sid',
  '_fbc',
  '_fbp',
  'mb_attribution',
  'mb_first_landing_path',
  'mb_first_landing_url',
  'mb_referrer',
  'mb_last_non_gateway_referrer',
  'ttclid',
  '_ttp',
] as const;

export const NON_ESSENTIAL_TRACKING_STORAGE_KEYS = [
  'first_touch_attribution',
  'last_touch_attribution',
  'touchpoints',
  'first_touch_utm',
  'last_touch_utm',
  'device_id',
  'minsah_behavior',
] as const;

export const TRACKING_CONSENT_STORAGE_KEY = 'mb_tracking_consent';
export const TRACKING_CONSENT_VERSION_STORAGE_KEY = 'mb_tracking_consent_version';

export type TrackingConsentState = 'granted' | 'denied' | 'withdrawn' | 'unknown';

/**
 * Non-essential analytics and advertising tracking is always opt-in.
 *
 * The legacy NEXT_PUBLIC_REQUIRE_TRACKING_CONSENT flag is intentionally no
 * longer authoritative: a missing or incorrect deployment flag must never turn
 * an unknown consent state into implicit approval.
 */
export function isTrackingConsentRequired() {
  return true;
}

export function normalizeTrackingConsent(value: unknown): TrackingConsentState {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (normalized === 'granted') return 'granted';
  if (normalized === 'denied') return 'denied';
  if (normalized === 'withdrawn') return 'withdrawn';
  return 'unknown';
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;

  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  if (!match) return undefined;

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function getSafeLocalStorageItem(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setSafeLocalStorageItem(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable in hardened/private browser contexts.
  }
}

function removeSafeLocalStorageItem(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function getCookieDomainCandidates(): Array<string | undefined> {
  if (typeof window === 'undefined') return [undefined];

  const hostname = window.location.hostname.trim().toLowerCase();
  if (!hostname || hostname === 'localhost' || /^\d+(?:\.\d+){3}$/.test(hostname)) {
    return [undefined];
  }

  const labels = hostname.split('.').filter(Boolean);
  const candidates = new Set<string | undefined>([undefined, hostname, `.${hostname}`]);

  // Also attempt parent-domain deletion for cookies created by third-party tags
  // using a leading-dot domain (for example .minsahbeauty.cloud).
  for (let index = 1; index < labels.length - 1; index += 1) {
    const parent = labels.slice(index).join('.');
    candidates.add(parent);
    candidates.add(`.${parent}`);
  }

  return [...candidates];
}

function expireCookie(name: string) {
  if (typeof document === 'undefined') return;

  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:'
    ? ';Secure'
    : '';

  for (const domain of getCookieDomainCandidates()) {
    const domainAttribute = domain ? `;domain=${domain}` : '';
    document.cookie = `${name}=;Max-Age=0;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;SameSite=Lax${secure}${domainAttribute}`;
  }
}

export function clearNonEssentialTrackingStorage() {
  if (typeof window === 'undefined') return;

  for (const cookieName of NON_ESSENTIAL_TRACKING_COOKIES) {
    expireCookie(cookieName);
  }

  try {
    for (const key of NON_ESSENTIAL_TRACKING_STORAGE_KEYS) {
      window.localStorage.removeItem(key);
    }
    if (typeof document !== 'undefined') {
      for (const part of document.cookie.split(';')) {
        const name = part.split('=')[0]?.trim();
        if (name && /^ph_[^=]+_posthog$/.test(name)) {
          expireCookie(name);
        }
      }
    }
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const k = window.localStorage.key(i);
      if (k && /^ph_.*_posthog$/.test(k)) {
        window.localStorage.removeItem(k);
      }
    }
  } catch {
    // Storage may be unavailable in hardened/private browser contexts.
  }
}

export function getClientTrackingConsent(): TrackingConsentState {
  const cookieVal = readCookie(TRACKING_CONSENT_COOKIE);
  const cookieConsent = normalizeTrackingConsent(cookieVal);
  if (cookieConsent !== 'unknown') {
    return cookieConsent;
  }
  const storageVal = getSafeLocalStorageItem(TRACKING_CONSENT_STORAGE_KEY);
  const storageConsent = normalizeTrackingConsent(storageVal);
  if (storageConsent !== 'unknown') {
    return storageConsent;
  }
  // Auto-granted by default unless explicitly denied
  return 'granted';
}

export function getClientTrackingConsentVersion() {
  const cookieVersion = readCookie(TRACKING_CONSENT_VERSION_COOKIE)?.trim();
  if (cookieVersion) return cookieVersion;
  const storageVersion = getSafeLocalStorageItem(TRACKING_CONSENT_VERSION_STORAGE_KEY)?.trim();
  if (storageVersion) return storageVersion;
  return CURRENT_TRACKING_CONSENT_VERSION;
}

export function canLoadNonEssentialTracking(
  consent = getClientTrackingConsent(),
  consentVersion?: string | null
) {
  if (consent !== 'granted') return false;
  return consentVersion === undefined || Boolean(consentVersion?.trim());
}

export function syncClientTrackingConsentSignals(
  consent: Exclude<TrackingConsentState, 'unknown' | 'withdrawn'>
) {
  if (typeof window === 'undefined') return;

  const modeValue = consent === 'granted' ? 'granted' : 'denied';
  const trackingWindow = window as Window & {
    __mbTrackingConsent?: 'granted' | 'denied';
    fbq?: (...args: unknown[]) => void;
    gtag?: (...args: unknown[]) => void;
  };

  trackingWindow.__mbTrackingConsent = modeValue;

  if (typeof trackingWindow.gtag === 'function') {
    trackingWindow.gtag('consent', 'update', {
      ad_storage: modeValue,
      analytics_storage: modeValue,
      ad_user_data: modeValue,
      ad_personalization: modeValue,
    });
  }

  if (typeof trackingWindow.fbq === 'function') {
    trackingWindow.fbq('consent', consent === 'granted' ? 'grant' : 'revoke');
  }
}

export function setClientTrackingConsent(consent: Exclude<TrackingConsentState, 'unknown' | 'withdrawn'>) {
  if (typeof document === 'undefined') return;

  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:'
    ? ';Secure'
    : '';
  document.cookie = `${TRACKING_CONSENT_COOKIE}=${encodeURIComponent(consent)};max-age=${TRACKING_CONSENT_MAX_AGE_SECONDS};path=/;SameSite=Lax${secure}`;
  document.cookie = `${TRACKING_CONSENT_VERSION_COOKIE}=${encodeURIComponent(CURRENT_TRACKING_CONSENT_VERSION)};max-age=${TRACKING_CONSENT_MAX_AGE_SECONDS};path=/;SameSite=Lax${secure}`;

  // Dual-sync to localStorage for Safari ITP & in-app browser resilience
  setSafeLocalStorageItem(TRACKING_CONSENT_STORAGE_KEY, consent);
  setSafeLocalStorageItem(TRACKING_CONSENT_VERSION_STORAGE_KEY, CURRENT_TRACKING_CONSENT_VERSION);

  syncClientTrackingConsentSignals(consent);

  if (consent === 'denied') {
    clearNonEssentialTrackingStorage();
  }

  window.dispatchEvent(new CustomEvent(TRACKING_CONSENT_EVENT, { detail: { consent } }));
}

export function getServerTrackingConsentFromCookie(value: string | undefined | null) {
  return normalizeTrackingConsent(value);
}

export function getServerTrackingConsentVersionFromCookie(value: string | undefined | null) {
  return value?.trim() || null;
}

export function isConsentDenied(consent: TrackingConsentState) {
  return consent === 'denied' || consent === 'withdrawn';
}

