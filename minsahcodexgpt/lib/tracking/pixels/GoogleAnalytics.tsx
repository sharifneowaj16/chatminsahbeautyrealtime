'use client';

import { Suspense, useEffect } from 'react';
import Script from 'next/script';
import { TRACKING_CONSENT_COOKIE } from '@/lib/tracking/tracking-consent';
import { createGa4PurchaseGuardScript } from './ga4PurchaseGuardScript';
import GoogleAnalyticsRouteTracker from './GoogleAnalyticsRouteTracker';

interface GoogleAnalyticsProps {
  measurementId: string;
  enabled?: boolean;
  debugMode?: boolean;
}

export default function GoogleAnalytics({
  measurementId,
  enabled = true,
  debugMode = false,
}: GoogleAnalyticsProps) {
  useEffect(() => {
    if (!enabled || !measurementId || typeof window === 'undefined') return;
    if (typeof window.gtag === 'function' && debugMode) {
      window.gtag('set', { debug_mode: true });
    }
  }, [debugMode, enabled, measurementId]);

  if (!enabled || !measurementId) return null;

  return (
    <>
      <Script
        id="ga4-purchase-guard"
        strategy="afterInteractive"
        dangerouslySetInnerHTML={{
          __html: createGa4PurchaseGuardScript({ blockDataLayerPurchase: true }),
        }}
      />
      <Script
        id="google-analytics"
        strategy="afterInteractive"
        dangerouslySetInnerHTML={{
          __html: `
            window.dataLayer = window.dataLayer || [];
            function gtag(){
              if (arguments[0] === 'event' && String(arguments[1] || '').toLowerCase() === 'purchase') {
                window.dataLayer.push({
                  event: 'mb_ga4_purchase_blocked',
                  mb_reason: 'ga4_purchase_is_server_side_measurement_protocol_only',
                  mb_original_event: 'purchase'
                });
                return;
              }
              dataLayer.push(arguments);
            }
            window.gtag = gtag;
            if (!window.__mbTrackingConsent) {
              var mbConsentMatch = document.cookie.match(new RegExp('(?:^|; )${TRACKING_CONSENT_COOKIE}=([^;]*)'));
              var mbConsentVal = mbConsentMatch ? mbConsentMatch[1] : null;
              if (!mbConsentVal) { try { mbConsentVal = window.localStorage.getItem('${TRACKING_CONSENT_COOKIE}'); } catch (e) {} }
              try { mbConsentVal = decodeURIComponent(mbConsentVal || ''); } catch (e) {}
              var mbNormConsent = String(mbConsentVal || '').trim().toLowerCase();
              var mbFallbackConsent = (mbNormConsent === 'denied' || mbNormConsent === 'withdrawn') ? 'denied' : 'granted';
              gtag('consent', 'default', {
                ad_storage: mbFallbackConsent,
                analytics_storage: mbFallbackConsent,
                ad_user_data: mbFallbackConsent,
                ad_personalization: mbFallbackConsent,
                functionality_storage: 'granted',
                security_storage: 'granted'
              });
              window.__mbTrackingConsent = mbFallbackConsent;
            }
            gtag('js', new Date());
            gtag('config', ${JSON.stringify(measurementId)}, {
              send_page_view: false${debugMode ? ',\n              debug_mode: true' : ''}
            });
            window.__mbGa4InitReady = true;
            window.dispatchEvent(new Event('mb:ga4-init-ready'));
          `,
        }}
      />
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`}
        strategy="afterInteractive"
      />
      <Suspense fallback={null}>
        <GoogleAnalyticsRouteTracker />
      </Suspense>
    </>
  );
}
