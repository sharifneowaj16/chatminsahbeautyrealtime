'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';
import {
  GA4_INIT_READY_EVENT,
  markGa4InitialPageViewSent,
} from '@/lib/tracking/ga4-ready-queue';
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

function sendGa4PageView(pathname: string, onDispatched?: () => void) {
  if (typeof window === 'undefined') return () => {};
  if (!pathname || pathname.startsWith('/admin') || window.location.pathname.startsWith('/admin') || !canRunClientTracking()) return () => {};

  const gaWin = window as Window & { __mbGa4InitReady?: boolean; __mbGa4Enabled?: boolean };
  if (gaWin.__mbGa4Enabled === false) return () => {};

  let cancelled = false;
  let timerId: number | null = null;
  let attempt = 0;

  const fireNow = () => {
    if (cancelled) return;
    if (!canRunClientTracking() || window.location.pathname.startsWith('/admin')) return;
    if (gaWin.__mbGa4Enabled === false) return;

    const { pageLocation, pagePath } = buildSanitizedLocation();
    const ignoreReferrer = shouldIgnoreGatewayReferrer(pathname);

    window.gtag?.('event', 'page_view', {
      page_title: document.title,
      page_location: pageLocation,
      page_path: pagePath,
      ...(ignoreReferrer ? { ignore_referrer: true, mb_referrer_ignored: 'payment_gateway' } : {}),
    });

    if (ignoreReferrer && isPaymentReturnPath(pathname)) {
      clearCookie(PAYMENT_RETURN_MARKER_COOKIE);
    }

    // Flush any queued commerce events strictly AFTER page_view so session_start/first_visit stay clean
    markGa4InitialPageViewSent();
    onDispatched?.();
  };

  const cleanupListeners = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    window.removeEventListener(GA4_INIT_READY_EVENT, tryFire);
  };

  const tryFire = () => {
    if (cancelled) {
      cleanupListeners();
      return;
    }
    if (typeof window.gtag === 'function' && gaWin.__mbGa4InitReady === true) {
      cleanupListeners();
      fireNow();
      return;
    }
    if (attempt < 120) {
      attempt += 1;
      timerId = window.setTimeout(tryFire, 50);
    } else {
      cleanupListeners();
    }
  };

  window.addEventListener(GA4_INIT_READY_EVENT, tryFire);
  tryFire();

  return () => {
    cancelled = true;
    cleanupListeners();
  };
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

    return sendGa4PageView(currentPath);
  }, [pathname, searchParams]);

  return null;
}
