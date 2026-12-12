import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { verifyAdminAccessToken, verifyAdminRefreshToken } from '@/lib/auth/jwt';
import { sanitizeTrackingPath, sanitizeTrackingUrl } from '@/lib/tracking/sanitize-url';
import { normalizeMetaExternalIdValue } from '@/lib/tracking/meta-external-id';
import {
  canLoadNonEssentialTracking,
  getServerTrackingConsentFromCookie,
  TRACKING_CONSENT_COOKIE,
  TRACKING_CONSENT_VERSION_COOKIE,
  TRACKING_CONSENT_VERSION,
  NON_ESSENTIAL_TRACKING_COOKIES,
} from '@/lib/tracking/tracking-consent';
import {
  cleanTikTokAttributionValue,
  resolveTikTokClickIdMaxAgeSeconds,
  TIKTOK_CLICK_ID_COOKIE,
} from '@/lib/tracking/tiktok-attribution';

// Get allowed origins from environment or use defaults
function getAllowedOrigins(): string[] {
  const envOrigins = process.env.ALLOWED_ORIGINS;
  if (envOrigins) {
    return envOrigins.split(',').map((origin) => origin.trim());
  }

  // Default origins based on environment
  if (process.env.NODE_ENV === 'production') {
    return [
      'https://minsahbeauty.cloud',
      'https://www.minsahbeauty.cloud',
    ];
  }

  return ['http://localhost:3000', 'http://127.0.0.1:3000'];
}

// Check if origin is allowed
function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return true; // Allow same-origin requests
  const allowedOrigins = getAllowedOrigins();
  return allowedOrigins.includes(origin);
}

// Generate nonce for CSP
function generateNonce(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Buffer.from(array).toString('base64');
}

const TRACKING_COOKIE_MAX_AGE = {
  fbp: 90 * 24 * 60 * 60,
  fbc: 90 * 24 * 60 * 60,
  attribution: 90 * 24 * 60 * 60,
  visitor: 180 * 24 * 60 * 60,
  tiktokClickId: resolveTikTokClickIdMaxAgeSeconds(
    process.env.TIKTOK_CLICK_ID_MAX_AGE_DAYS ?? process.env.NEXT_PUBLIC_TIKTOK_CLICK_ID_MAX_AGE_DAYS
  ),
};

const ATTRIBUTION_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'campaign_id',
  'adset_id',
  'ad_id',
  'placement',
  'offer_version',
  'ab_variant',
  'coupon_code',
  'free_delivery_threshold',
  'landing_offer',
  'campaign_source_url',
] as const;

const CAMPAIGN_TOUCH_KEYS = [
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
] as const;

function encodeCookieJson(value: Record<string, string>) {
  return JSON.stringify(value);
}

function parseExistingAttributionCookie(raw?: string): Record<string, string> {
  if (!raw) return {};
  let value = raw;
  for (let i = 0; i < 2; i += 1) {
    try {
      const parsed: unknown = JSON.parse(value);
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
        const decoded = decodeURIComponent(value);
        if (decoded === value) break;
        value = decoded;
      } catch {
        break;
      }
    }
  }
  return {};
}

function createFbp() {
  return `fb.1.${Date.now()}.${Math.floor(1000000000 + Math.random() * 9000000000)}`;
}

function createVisitorId() {
  return `mbv_${Date.now()}_${crypto.randomUUID()}`;
}

function hasExplicitCurrentConsent(request: NextRequest) {
  const consent = getServerTrackingConsentFromCookie(request.cookies.get(TRACKING_CONSENT_COOKIE)?.value);
  return consent !== 'denied' && consent !== 'withdrawn';
}

function canApplyTikTokAttributionCookies(request: NextRequest) {
  return hasExplicitCurrentConsent(request);
}

function shouldApplyTrackingCookies(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (pathname.startsWith('/api')) return false;
  if (pathname.startsWith('/admin')) return false;
  if (pathname.startsWith('/checkout/payment-bridge')) return false;
  return true;
}

function applyTrackingCookies(request: NextRequest, response: NextResponse): NextResponse {
  if (!shouldApplyTrackingCookies(request)) return response;

  const isHttps = request.headers.get('x-forwarded-proto') === 'https'
    || request.nextUrl.protocol === 'https:'
    || (process.env.NODE_ENV === 'production' && !request.headers.get('host')?.includes('localhost'));

  const cookieOptions = {
    path: '/',
    sameSite: 'lax' as const,
    secure: isHttps,
  };
  const rawConsent = request.cookies.get(TRACKING_CONSENT_COOKIE)?.value;
  const consent = getServerTrackingConsentFromCookie(rawConsent);

  // If user explicitly denied or withdrew consent, fail closed and purge non-essential cookies
  if (consent === 'denied' || consent === 'withdrawn') {
    for (const name of NON_ESSENTIAL_TRACKING_COOKIES) {
      response.cookies.set(name, '', { ...cookieOptions, maxAge: 0 });
    }
    return response;
  }

  // Auto-grant first-party consent cookies (1-year persistence) unless explicitly denied
  if (consent !== 'granted' || request.cookies.get(TRACKING_CONSENT_VERSION_COOKIE)?.value !== TRACKING_CONSENT_VERSION) {
    const consentCookieOptions = {
      ...cookieOptions,
      httpOnly: false,
      maxAge: 31536000,
    };
    response.cookies.set(TRACKING_CONSENT_COOKIE, 'granted', consentCookieOptions);
    response.cookies.set(TRACKING_CONSENT_VERSION_COOKIE, TRACKING_CONSENT_VERSION, consentCookieOptions);
  }

  const searchParams = request.nextUrl.searchParams;
  const fbclid = searchParams.get('fbclid')?.trim();
  const attribution = ATTRIBUTION_PARAMS.reduce<Record<string, string>>((acc, key) => {
    const value = searchParams.get(key)?.trim();
    if (value) acc[key] = value.slice(0, 300);
    return acc;
  }, {});

  if (!request.cookies.get('_fbp')?.value) {
    response.cookies.set('_fbp', createFbp(), {
      ...cookieOptions,
      maxAge: TRACKING_COOKIE_MAX_AGE.fbp,
    });
  }

  if (fbclid) {
    const cleanFbclid = fbclid.slice(0, 500);
    const existingFbc = request.cookies.get('_fbc')?.value;
    const existingFbclid = existingFbc?.split('.').slice(3).join('.');
    if (existingFbclid !== cleanFbclid) {
      response.cookies.set('_fbc', `fb.1.${Date.now()}.${cleanFbclid}`, {
        ...cookieOptions,
        maxAge: TRACKING_COOKIE_MAX_AGE.fbc,
      });
    }
  }

  const ttclid = cleanTikTokAttributionValue(searchParams.get('ttclid'));
  if (ttclid && canApplyTikTokAttributionCookies(request) && !request.cookies.get(TIKTOK_CLICK_ID_COOKIE)?.value) {
    response.cookies.set(TIKTOK_CLICK_ID_COOKIE, ttclid, {
      ...cookieOptions,
      maxAge: TRACKING_COOKIE_MAX_AGE.tiktokClickId,
    });
  }

  const existingVisitorId = request.cookies.get('mb_vid')?.value;
  const normalizedVisitorId = normalizeMetaExternalIdValue(existingVisitorId);
  if (!normalizedVisitorId) {
    response.cookies.set('mb_vid', createVisitorId(), {
      ...cookieOptions,
      maxAge: TRACKING_COOKIE_MAX_AGE.visitor,
    });
  } else if (existingVisitorId !== normalizedVisitorId) {
    response.cookies.set('mb_vid', normalizedVisitorId, {
      ...cookieOptions,
      maxAge: TRACKING_COOKIE_MAX_AGE.visitor,
    });
  }

  if (Object.keys(attribution).length > 0) {
    const existingAttribution = parseExistingAttributionCookie(
      request.cookies.get('mb_attribution')?.value
    );
    const isNewCampaignTouch = Boolean(
      attribution.utm_source || attribution.utm_campaign || attribution.campaign_id
    );
    const baseAttribution: Record<string, string> = { ...existingAttribution };
    if (isNewCampaignTouch) {
      for (const key of CAMPAIGN_TOUCH_KEYS) {
        delete baseAttribution[key];
      }
    }
    const mergedAttribution: Record<string, string> = {
      ...baseAttribution,
      ...attribution,
    };
    if (isNewCampaignTouch || !mergedAttribution.campaign_source_url) {
      const originForSource =
        process.env.NEXT_PUBLIC_SITE_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        'https://minsahbeauty.cloud';
      const safeSourceUrl =
        sanitizeTrackingUrl(attribution.campaign_source_url) ??
        sanitizeTrackingUrl(`${originForSource}${request.nextUrl.pathname}${request.nextUrl.search}`);
      if (safeSourceUrl) {
        mergedAttribution.campaign_source_url = safeSourceUrl;
      }
    }
    response.cookies.set('mb_attribution', encodeCookieJson(mergedAttribution), {
      ...cookieOptions,
      maxAge: TRACKING_COOKIE_MAX_AGE.attribution,
    });
  }

  const canonicalOrigin =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'https://minsahbeauty.cloud';

  if (!request.cookies.get('mb_first_landing_path')?.value) {
    const safePath = sanitizeTrackingPath(`${request.nextUrl.pathname}${request.nextUrl.search}`) ?? request.nextUrl.pathname;
    response.cookies.set('mb_first_landing_path', safePath, {
      ...cookieOptions,
      maxAge: TRACKING_COOKIE_MAX_AGE.visitor,
    });
  }

  if (!request.cookies.get('mb_first_landing_url')?.value) {
    const rawLandingUrl = `${canonicalOrigin}${request.nextUrl.pathname}${request.nextUrl.search}`;
    const safeLandingUrl = sanitizeTrackingUrl(rawLandingUrl) ?? canonicalOrigin;
    response.cookies.set('mb_first_landing_url', safeLandingUrl, {
      ...cookieOptions,
      maxAge: TRACKING_COOKIE_MAX_AGE.visitor,
    });
  }

  const referrer = request.headers.get('referer')?.trim();
  if (referrer && !request.cookies.get('mb_referrer')?.value) {
    const safeReferrer = sanitizeTrackingUrl(referrer);
    if (safeReferrer) {
      response.cookies.set('mb_referrer', safeReferrer, {
        ...cookieOptions,
        maxAge: TRACKING_COOKIE_MAX_AGE.visitor,
      });
    }
  }

  return response;
}

// Create base response with security headers
function createSecureResponse(response: NextResponse): NextResponse {
  // Security headers
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-XSS-Protection', '1; mode=block');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self), payment=(self)');

  // CSP header for production
  if (process.env.NODE_ENV === 'production') {
    const minioHost = process.env.MINIO_ENDPOINT || 'storage.minsahbeauty.cloud';

    response.headers.set(
      'Content-Security-Policy',
      "default-src 'self'; " +
      "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://*.googletagmanager.com https://connect.facebook.net https://www.google-analytics.com https://analytics.tiktok.com https://*.posthog.com; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      `img-src 'self' data: https: blob: http://${minioHost}:9000 https://${minioHost} https://analytics.tiktok.com; ` +
      "font-src 'self' https://fonts.gstatic.com; " +
      `connect-src 'self' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.doubleclick.net https://www.google.com https://connect.facebook.net https://graph.facebook.com https://www.facebook.com https://analytics.tiktok.com https://*.posthog.com wss: http://${minioHost}:9000 https://${minioHost}; ` +
      "worker-src 'self' blob: data:; " +
      "frame-src 'self' https://www.facebook.com; " +
      "object-src 'none'; " +
      "frame-ancestors 'none'; " +
      "base-uri 'self'; " +
      "form-action 'self' https://accounts.google.com https://www.facebook.com; " +
      "upgrade-insecure-requests;"
    );
  }

  return response;
}

// Handle CORS preflight and headers
function handleCors(request: NextRequest, response: NextResponse): NextResponse {
  const origin = request.headers.get('origin');
  const allowedOrigins = getAllowedOrigins();

  // Check if origin is allowed
  if (origin && isOriginAllowed(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
  } else if (!origin) {
    // Same-origin request or server-to-server
    const defaultOrigin = allowedOrigins[0];
    if (defaultOrigin) {
      response.headers.set('Access-Control-Allow-Origin', defaultOrigin);
    }
  }

  response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Idempotency-Key, X-POSTHOG-DISTINCT-ID, X-POSTHOG-SESSION-ID');
  response.headers.set('Access-Control-Allow-Credentials', 'true');
  response.headers.set('Access-Control-Max-Age', '86400');

  return response;
}

function buildPublicRedirectUrl(request: NextRequest, pathWithQuery: string): URL {
  const rawHost = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .trim();
  const isLocal = !rawHost || /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost);
  if (isLocal) {
    return new URL(pathWithQuery, request.url);
  }
  const forwardedProto = (request.headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : 'https';
  const cleanHost = rawHost.replace(/:(80|443|3000)$/, '');
  return new URL(pathWithQuery, `${proto}://${cleanHost}`);
}

// Official PostHog Next.js 16 Reverse Proxy (strips app cookies & auth headers, preserves GeoIP)
function handlePostHogProxy(request: NextRequest): NextResponse {
  const allowedMethods = new Set(['GET', 'POST', 'HEAD', 'OPTIONS']);
  if (!allowedMethods.has(request.method)) {
    return new NextResponse('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, POST, HEAD, OPTIONS' },
    });
  }

  const origin = request.headers.get('origin');
  const requestHost = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isSameHostOrigin = (() => {
    if (!origin || !requestHost) return false;
    try {
      return new URL(origin).host.toLowerCase() === requestHost;
    } catch {
      return false;
    }
  })();
  if (origin && !isSameHostOrigin && !isOriginAllowed(origin)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  if (request.method === 'OPTIONS') {
    const preflightHeaders = new Headers({
      'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
      'Access-Control-Allow-Headers':
        'Content-Type, Content-Encoding, Authorization, PostHog-Sdk-Info, PostHog-Attempt, PostHog-Request-Id, PostHog-Request-Timestamp',
      'Access-Control-Expose-Headers': 'Retry-After',
      'Access-Control-Max-Age': '86400',
    });
    if (origin) {
      preflightHeaders.set('Access-Control-Allow-Origin', origin);
      preflightHeaders.set('Vary', 'Origin');
    }
    return new NextResponse(null, { status: 204, headers: preflightHeaders });
  }

  const url = request.nextUrl.clone();
  const rawHost = (
    process.env.POSTHOG_HOST ||
    process.env.NEXT_PUBLIC_POSTHOG_HOST ||
    'https://us.i.posthog.com'
  ).trim();
  const isEu = /eu\.i\.posthog\.com|eu\.posthog\.com/i.test(rawHost);
  const isAssetPath =
    url.pathname.startsWith('/ingest/static/') ||
    url.pathname.startsWith('/ingest/array/');
  const hostname = isAssetPath
    ? isEu
      ? 'eu-assets.i.posthog.com'
      : 'us-assets.i.posthog.com'
    : isEu
      ? 'eu.i.posthog.com'
      : 'us.i.posthog.com';

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('host', hostname);
  requestHeaders.delete('cookie');
  if (!/^Bearer ph[csx]_/i.test(requestHeaders.get('authorization') ?? '')) {
    requestHeaders.delete('authorization');
  }
  const clientIp =
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('true-client-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (clientIp) {
    requestHeaders.set('x-forwarded-for', clientIp);
  }

  url.protocol = 'https';
  url.hostname = hostname;
  url.port = '443';
  url.pathname = url.pathname.replace(/^\/ingest(?=\/|$)/, '') || '/';

  return NextResponse.rewrite(url, {
    request: { headers: requestHeaders },
  });
}

export async function proxy(request: NextRequest) {
  const reqPath = request.nextUrl.pathname;
  if (reqPath === '/ingest' || reqPath.startsWith('/ingest/')) {
    return handlePostHogProxy(request);
  }
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');

  if (host === 'www.minsahbeauty.cloud') {
    const targetUrl = new URL(
      `${request.nextUrl.pathname}${request.nextUrl.search}`,
      'https://minsahbeauty.cloud',
    );
    return NextResponse.redirect(targetUrl, 301);
  }

  const { pathname } = request.nextUrl;

  // Handle CORS preflight requests
  if (request.method === 'OPTIONS') {
    const response = new NextResponse(null, { status: 204 });
    return handleCors(request, response);
  }

  // Handle API routes
  if (pathname.startsWith('/api')) {
    const response = NextResponse.next();
    return handleCors(request, createSecureResponse(response));
  }

  // Protect admin routes
  if (pathname.startsWith('/admin')) {
    if (pathname === '/admin/login') {
      return createSecureResponse(NextResponse.next());
    }

    const accessToken = request.cookies.get('admin_access_token');
    const refreshToken = request.cookies.get('admin_refresh_token');

    if (!accessToken && !refreshToken) {
      const loginUrl = buildPublicRedirectUrl(request, '/admin/login');
      loginUrl.searchParams.set('redirect', pathname);
      return createSecureResponse(NextResponse.redirect(loginUrl));
    }

    if (accessToken) {
      const payload = await verifyAdminAccessToken(accessToken.value);
      if (payload) {
        return createSecureResponse(NextResponse.next());
      }
    }

    if (refreshToken) {
      const refreshPayload = await verifyAdminRefreshToken(refreshToken.value);
      if (refreshPayload) {
        return createSecureResponse(NextResponse.next());
      }
    }

    const loginUrl = buildPublicRedirectUrl(request, '/admin/login');
    loginUrl.searchParams.set('redirect', pathname);
    return createSecureResponse(NextResponse.redirect(loginUrl));
  }

  // Protect user account routes with verified NextAuth JWT
  if (pathname.startsWith('/account')) {
    const token = await getToken({
      req: request,
      secret: process.env.NEXTAUTH_SECRET,
    }).catch(() => null);

    if (!token?.userId || token.revoked) {
      const loginUrl = buildPublicRedirectUrl(request, '/login');
      const returnTarget = `${pathname}${request.nextUrl.search}`;
      loginUrl.searchParams.set('redirect', returnTarget);
      return createSecureResponse(NextResponse.redirect(loginUrl));
    }

    const accountRes = NextResponse.next();
    accountRes.headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    return createSecureResponse(accountRes);
  }

  // All other routes
  return applyTrackingCookies(request, createSecureResponse(NextResponse.next()));
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/account/:path*',
    '/ingest/:path*',
    '/api/:path*',
    '/((?!ingest|_next/static|_next/image|favicon.ico|.*\\.png$|.*\\.jpg$|.*\\.jpeg$|.*\\.gif$|.*\\.svg$|.*\\.ico$).*)',
  ],
};
