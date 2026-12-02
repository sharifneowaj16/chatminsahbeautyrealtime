'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';
import {
  isPaymentGatewayReferralUrl,
  isPaymentReturnPath,
  PAYMENT_RETURN_MARKER_COOKIE,
} from '@/lib/tracking/payment-gateway-referrals';

const SENSITIVE_URL_PARAMS = [
  'bpt',
  'token',
  'access_token',
  'signature',
  'secret',
  'auth',
  'session',
  'nonce',
];

function getCookieValue(name: string) {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function clearCookie(name: string) {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=;max-age=0;path=/;SameSite=Lax`;
}

function buildSanitizedLocation() {
  const url = new URL(window.location.href);
  for (const param of SENSITIVE_URL_PARAMS) {
    url.searchParams.delete(param);
  }
  return {
    pageLocation: url.toString(),
    pagePath: `${url.pathname}${url.search}${url.hash}`,
  };
}

function shouldIgnoreGatewayReferrer(pathname: string) {
  return (
    isPaymentGatewayReferralUrl(document.referrer) ||
    (isPaymentReturnPath(pathname) && getCookieValue(PAYMENT_RETURN_MARKER_COOKIE) === '1')
  );
}

function sendGa4PageView(pathname: string, attempt = 0) {
  if (typeof window === 'undefined') return;
  if (!pathname || pathname.startsWith('/admin') || window.location.pathname.startsWith('/admin') || !canRunClientTracking()) return;

  const gaWin = window as Window & { __mbGa4InitReady?: boolean; __mbGa4Enabled?: boolean };
  if (gaWin.__mbGa4Enabled === false) return;

  if (typeof window.gtag !== 'function' || gaWin.__mbGa4InitReady !== true) {
    if (attempt < 120) {
      window.setTimeout(() => sendGa4PageView(pathname, attempt + 1), 100);
    }
    return;
  }

  const { pageLocation, pagePath } = buildSanitizedLocation();
  const ignoreReferrer = shouldIgnoreGatewayReferrer(pathname);

  window.gtag('event', 'page_view', {
    page_title: document.title,
    page_location: pageLocation,
    page_path: pagePath,
    ...(ignoreReferrer ? { ignore_referrer: true, mb_referrer_ignored: 'payment_gateway' } : {}),
  });

  if (ignoreReferrer && isPaymentReturnPath(pathname)) {
    clearCookie(PAYMENT_RETURN_MARKER_COOKIE);
  }
}

export default function GoogleAnalyticsRouteTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastPageKey = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const currentPath = pathname || window.location.pathname;
    if (!currentPath || currentPath.startsWith('/admin') || !canRunClientTracking()) return;

    // On /shop, filter/sort/page query changes are tracked via filter_apply/sort_apply/page_change.
    // Only re-fire GA4 page_view (and Enhanced Measurement view_search_results) when route, ?q=, or ?category= changes.
    const key = (() => {
      if (currentPath.startsWith('/shop')) {
        return `${currentPath}?q=${searchParams.get('q') || ''}&category=${searchParams.get('category') || ''}`;
      }
      if (currentPath.startsWith('/products/')) {
        return currentPath;
      }
      const sp = new URLSearchParams(searchParams.toString());
      for (const k of ['variant', 'mb_debug', 'mb_search_debug', 'mb_pdp_posthog-g4a_debug', 'mb_checkout_posthog-g4a_debug', 'mb_posthog_funnel_checkout_debug']) {
        sp.delete(k);
      }
      const qs = sp.toString();
      return qs ? `${currentPath}?${qs}` : currentPath;
    })();
    if (lastPageKey.current === key) return;
    lastPageKey.current = key;

    sendGa4PageView(currentPath);
  }, [pathname, searchParams]);

  return null;
}
