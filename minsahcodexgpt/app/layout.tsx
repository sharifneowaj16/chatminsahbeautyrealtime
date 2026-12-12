import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import AllPixels from '@/lib/tracking/pixels/AllPixels';
import { TrackingProvider } from '@/contexts/TrackingContext';
import { AuthProvider } from '@/contexts/AuthContext';
import { CartProvider } from '@/contexts/CartContext';
import { CartDrawerProvider } from '@/contexts/CartDrawerContext';
import { DeliveryLocationProvider } from '@/contexts/DeliveryLocationContext';
import { OfferEngineProvider } from '@/contexts/OfferEngineContext';
import { createGa4PurchaseGuardScript } from '@/lib/tracking/pixels/ga4PurchaseGuardScript';
import {
  CURRENT_TRACKING_CONSENT_VERSION,
  TRACKING_CONSENT_COOKIE,
  TRACKING_CONSENT_MAX_AGE_SECONDS,
  TRACKING_CONSENT_VERSION_COOKIE,
} from '@/lib/tracking/tracking-consent';
import { getSiteConfig } from '@/lib/site-config';
import { getSiteUrl } from '@/lib/seo';
import { ToastProvider } from '@/components/ui/ToastProvider';

import { ConciergeModalCoordinator } from '@/components/concierge/ConciergeModalCoordinator';
import { StockAlertCoordinator } from '@/components/stock-alert/mobile/StockAlertCoordinator';
import NotificationPreviewModal from '@/components/notifications/preview/NotificationPreviewModal';
import DeliveryLocationModal from '@/components/delivery/location/DeliveryLocationModal';
import ProductComparisonDesktopModal from '@/components/compare/ProductComparisonDesktopModal';
import MemberAuthModal from '@/components/auth/MemberAuthModal';

const seedSans = localFont({
  src: [
    {
      path: '../fonts/SeedSans-Light-subset.woff2',
      weight: '300',
      style: 'normal',
    },
    {
      path: '../fonts/SeedSans-LightItalic-subset.woff2',
      weight: '300',
      style: 'italic',
    },
    {
      path: '../fonts/SeedSans-Regular-subset.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../fonts/SeedSans-RegularItalic-subset.woff2',
      weight: '400',
      style: 'italic',
    },
    {
      path: '../fonts/SeedSans-Medium-subset.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: '../fonts/SeedSans-MediumItalic-subset.woff2',
      weight: '500',
      style: 'italic',
    },
  ],
  variable: '--font-seed-sans',
  display: 'swap',
});

const BASE_URL = getSiteUrl();
const siteConfig = getSiteConfig();
const businessProfile = siteConfig.business;
const businessSameAs = siteConfig.socialLinks.map((item) => item.href);

const SITE_TITLE = 'Minsah Beauty - Authentic Beauty Products Bangladesh';
const SITE_DESCRIPTION =
  'Shop authentic Korean skincare, lip tint, serum, sunscreen, makeup, and beauty products in Bangladesh with cash on delivery nationwide.';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: {
    default: SITE_TITLE,
    template: '%s | Minsah Beauty',
  },
  description: SITE_DESCRIPTION,
  keywords: [
    'beauty products bangladesh',
    'korean skincare bangladesh',
    'lip tint bd',
    'serum bangladesh',
    'sunscreen bd',
    'authentic beauty products bd',
    'minsah beauty',
    'beauty shop dhaka',
  ],
  authors: [{ name: 'Minsah Beauty', url: BASE_URL }],
  creator: 'Minsah Beauty',
  publisher: 'Minsah Beauty',
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: BASE_URL,
    siteName: 'Minsah Beauty',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      {
        url: `${BASE_URL}/images/og-default.jpg`,
        width: 1200,
        height: 630,
        alt: 'Minsah Beauty - Beauty Products Bangladesh',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [`${BASE_URL}/images/og-default.jpg`],
  },
  alternates: {
    canonical: BASE_URL,
  },
};

const organizationSchema = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': `${BASE_URL}/#organization`,
  name: 'Minsah Beauty',
  url: BASE_URL,
  logo: {
    '@type': 'ImageObject',
    url: `${BASE_URL}/images/logo.png`,
    width: 512,
    height: 512,
  },
  description:
    "Minsah Beauty is Bangladesh's trusted beauty e-commerce store offering authentic Korean skincare, makeup, lip tints, serums, sunscreens and more. Cash on delivery available nationwide.",
  ...(businessSameAs.length ? { sameAs: businessSameAs } : {}),
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer service',
    email: businessProfile.supportEmail,
    ...(businessProfile.supportPhone ? { telephone: businessProfile.supportPhone } : {}),
    availableLanguage: ['Bengali', 'English'],
    areaServed: 'BD',
  },
  ...(businessProfile.businessAddress
    ? {
        address: {
          '@type': 'PostalAddress',
          streetAddress: businessProfile.businessAddress,
          addressCountry: 'BD',
          addressRegion: 'Dhaka',
        },
      }
    : {
        address: {
          '@type': 'PostalAddress',
          addressCountry: 'BD',
          addressRegion: 'Dhaka',
        },
      }),
};

const websiteSchema = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': `${BASE_URL}/#website`,
  name: 'Minsah Beauty',
  url: BASE_URL,
  publisher: { '@id': `${BASE_URL}/#organization` },
  potentialAction: {
    '@type': 'SearchAction',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: `${BASE_URL}/shop?q={search_term_string}`,
    },
    'query-input': 'required name=search_term_string',
  },
  inLanguage: ['en-US'],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${seedSans.variable} font-sans`}>
      <head>
        {/* iOS Safari: prevent auto-formatting of phone numbers/dates that causes React hydration mismatch #418 */}
        <meta name="format-detection" content="telephone=no, date=no, email=no, address=no" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800&family=Noto+Sans+Bengali:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script
          id="mb-consent-mode-v2-init"
          dangerouslySetInnerHTML={{
            __html: `
              (function(){
                var p = window.location && window.location.pathname || '';
                if (p === '/admin' || p.indexOf('/admin/') === 0) return;
                ${createGa4PurchaseGuardScript({ blockDataLayerPurchase: true })}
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
                  window.dataLayer.push(arguments);
                }
                window.gtag = gtag;
                var match = document.cookie.match(new RegExp('(?:^|; )${TRACKING_CONSENT_COOKIE}=([^;]*)'));
                var value = match ? match[1] : null;
                if (!value) { try { value = window.localStorage.getItem('${TRACKING_CONSENT_COOKIE}'); } catch (e) {} }
                try { value = decodeURIComponent(value || ''); } catch (e) {}
                var normalized = String(value || '').trim().toLowerCase();
                var initialConsent = (normalized === 'denied' || normalized === 'withdrawn') ? 'denied' : 'granted';
                var secure = window.location.protocol === 'https:' ? ';Secure' : '';
                document.cookie = '${TRACKING_CONSENT_COOKIE}=' + encodeURIComponent(initialConsent) + ';max-age=${TRACKING_CONSENT_MAX_AGE_SECONDS};path=/;SameSite=Lax' + secure;
                document.cookie = '${TRACKING_CONSENT_VERSION_COOKIE}=${CURRENT_TRACKING_CONSENT_VERSION};max-age=${TRACKING_CONSENT_MAX_AGE_SECONDS};path=/;SameSite=Lax' + secure;
                try {
                  window.localStorage.setItem('${TRACKING_CONSENT_COOKIE}', initialConsent);
                  window.localStorage.setItem('${TRACKING_CONSENT_VERSION_COOKIE}', '${CURRENT_TRACKING_CONSENT_VERSION}');
                } catch (e) {}
                gtag('consent', 'default', {
                  ad_storage: initialConsent,
                  analytics_storage: initialConsent,
                  ad_user_data: initialConsent,
                  ad_personalization: initialConsent,
                  functionality_storage: 'granted',
                  security_storage: 'granted'
                });
                window.__mbTrackingConsent = initialConsent;
              })();
            `,
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationSchema) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteSchema) }}
        />
      </head>
      <body suppressHydrationWarning className="antialiased overflow-x-clip min-h-screen min-h-[100dvh]">
        <ToastProvider>
          <TrackingProvider>
            <AuthProvider>
              <OfferEngineProvider>
                <CartProvider>
                  <CartDrawerProvider>
                    <DeliveryLocationProvider>
                      {children}
                      <DeliveryLocationModal />
                      <ConciergeModalCoordinator />
                      <StockAlertCoordinator />
                      <NotificationPreviewModal />
                      <ProductComparisonDesktopModal />
                      <MemberAuthModal />
                    </DeliveryLocationProvider>
                  </CartDrawerProvider>
                </CartProvider>
              </OfferEngineProvider>
            </AuthProvider>
          </TrackingProvider>
        </ToastProvider>

        <AllPixels />
      </body>
    </html>
  );
}
