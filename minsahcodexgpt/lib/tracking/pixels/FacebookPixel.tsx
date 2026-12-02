'use client';

import Script from 'next/script';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';
import { buildMetaBrowserEvent } from '@/lib/meta/browser/payload';
import { dispatchMetaBrowserEvent } from '@/lib/meta/browser/client';

interface FacebookPixelProps {
  pixelId: string;
  enabled?: boolean;
  lduEnabled?: boolean;
}

export default function FacebookPixel({
  pixelId,
  enabled = true,
  lduEnabled = process.env.NEXT_PUBLIC_META_LDU_ENABLED === 'true',
}: FacebookPixelProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastPageViewKey = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !pixelId || !canRunClientTracking()) return;

    if (typeof window !== 'undefined') {
      const win = window as Window & { fbq?: { disablePushState?: boolean } };
      if (win.fbq) {
        win.fbq.disablePushState = true;
      }
    }

    const pageViewKey = (() => {
      if (typeof window === 'undefined') return pathname || '';
      const currentPath = window.location.pathname || pathname || '';
      if (currentPath.startsWith('/products/')) {
        return currentPath;
      }
      try {
        const sp = new URLSearchParams(window.location.search);
        for (const k of ['variant', 'mb_debug', 'mb_search_debug', 'mb_pdp_posthog-g4a_debug', 'mb_checkout_posthog-g4a_debug', 'mb_posthog_funnel_checkout_debug']) {
          sp.delete(k);
        }
        const qs = sp.toString();
        return qs ? `${currentPath}?${qs}` : currentPath;
      } catch {
        return currentPath;
      }
    })();
    if (lastPageViewKey.current === pageViewKey) return;
    lastPageViewKey.current = pageViewKey;

    const pageViewEvent = buildMetaBrowserEvent({
      eventName: 'PageView',
      payload: {},
    });
    void dispatchMetaBrowserEvent(pageViewEvent);
  }, [pathname, searchParams, pixelId, enabled]);

  const isBrowser = typeof window !== 'undefined';
  const trackingAllowed = enabled && Boolean(pixelId) && isBrowser && canRunClientTracking();

  if (!trackingAllowed) {
    return null;
  }

  return (
    <>
      <Script
      id="facebook-pixel"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{
        __html: `
          (function() {
            function mbReadCookie(name) {
              var match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
              if (!match) return undefined;
              try { return decodeURIComponent(match[1]); } catch (e) { return match[1]; }
            }
            function mbIsConsentGranted() {
              var raw = String(mbReadCookie('mb_tracking_consent') || window.__mbTrackingConsent || 'granted').trim().toLowerCase();
              return raw !== 'denied' && raw !== 'withdrawn';
            }
            if (!mbIsConsentGranted()) {
              return;
            }
            !function(f,b,e,v,n,t,s)
            {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)}(window, document,'script',
            'https://connect.facebook.net/en_US/fbevents.js');
            if (window.fbq) { window.fbq.disablePushState = true; }
            (function __mbPushStateGuard(){ var n=0; var t=setInterval(function(){ if(window.fbq){ window.fbq.disablePushState=true; } if(++n>=20){ clearInterval(t); } }, 500); })();
            function mbNormalizeMetaExternalId(input) {
              if (input === undefined || input === null) return undefined;
              var normalized = String(input).trim().toLowerCase();
              if (!normalized) return undefined;
              var separatorIndex = normalized.indexOf(':');
              if (separatorIndex > 0) {
                var prefix = normalized.slice(0, separatorIndex);
                var id = normalized.slice(separatorIndex + 1).trim().toLowerCase();
                if (id && (prefix === 'visitor' || prefix === 'user' || prefix === 'order')) {
                  return prefix + ':' + id;
                }
              }
              return 'visitor:' + normalized;
            }
            function mbSha256Hex(input) {
              var normalizedInput = mbNormalizeMetaExternalId(input);
              if (!normalizedInput || !window.crypto || !window.crypto.subtle || !window.TextEncoder) {
                return Promise.resolve(undefined);
              }
              return window.crypto.subtle
                .digest('SHA-256', new TextEncoder().encode(normalizedInput))
                .then(function(buffer) {
                  return Array.from(new Uint8Array(buffer))
                    .map(function(byte) { return byte.toString(16).padStart(2, '0'); })
                    .join('');
                })
                .catch(function() { return undefined; });
            }
            function mbSetCookie(name, value, maxAge) {
              if (!mbIsConsentGranted()) {
                return;
              }
              var secure = window.location.protocol === 'https:' ? ';Secure' : '';
              document.cookie = name + '=' + encodeURIComponent(value) + ';max-age=' + maxAge + ';path=/;SameSite=Lax' + secure;
            }
            fbq('consent', 'grant');
            if (${Boolean(lduEnabled)} || String(mbReadCookie('mb_ldu') || '').trim() === 'true') {
              fbq('dataProcessingOptions', ['LDU'], 0, 0);
            }
            var mbVid = mbReadCookie('mb_vid');
            if (!mbVid) {
              mbVid = typeof window.crypto?.randomUUID === 'function'
                ? window.crypto.randomUUID()
                : 'vid_' + Date.now() + '_' + Math.random().toString(36).slice(2);
            }
            var normalizedMbVidExternal = mbNormalizeMetaExternalId(mbVid);
            mbVid = normalizedMbVidExternal && normalizedMbVidExternal.indexOf('visitor:') === 0
              ? normalizedMbVidExternal.slice('visitor:'.length)
              : undefined;
            if (mbVid) {
              mbSetCookie('mb_vid', mbVid, 15552000);
            }
            if (!mbReadCookie('_fbp')) {
              mbSetCookie('_fbp', 'fb.1.' + Date.now() + '.' + Math.floor(1000000000 + Math.random() * 9000000000), 7776000);
            }
            try {
              var fbclid = new URLSearchParams(window.location.search).get('fbclid');
              if (fbclid) {
                var cleanFbclid = String(fbclid).trim().slice(0, 500);
                var existingFbc = mbReadCookie('_fbc');
                var existingFbclid = existingFbc ? existingFbc.split('.').slice(3).join('.') : '';
                if (cleanFbclid && existingFbclid !== cleanFbclid) {
                  mbSetCookie('_fbc', 'fb.1.' + Date.now() + '.' + cleanFbclid, 7776000);
                }
              }
            } catch (e) {}
            var rawExternalId = mbNormalizeMetaExternalId(mbVid);
            if (rawExternalId) {
              mbSha256Hex(rawExternalId).then(function(hashedExternalId) {
                if (hashedExternalId) {
                  fbq('init', ${JSON.stringify(pixelId)}, { external_id: hashedExternalId });
                  window.__mbFbInitReady = true;
                } else {
                  fbq('init', ${JSON.stringify(pixelId)});
                  window.__mbFbInitReady = true;
                }
              });
            } else {
              fbq('init', ${JSON.stringify(pixelId)});
              window.__mbFbInitReady = true;
            }
          })();
        `,
      }}
    />
    </>
  );
}
