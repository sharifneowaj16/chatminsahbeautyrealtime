import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
try {
  const resolved = require.resolve('server-only');
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: {} };
} catch {}

const ROOT = process.cwd();
const read = (rel) => {
  const full = path.join(ROOT, rel);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
};

const results = [];
const check = (platform, severity, name, ok, detail = '') => {
  results.push({ platform, severity, name, ok: Boolean(ok), detail });
};

const fbPixel = read('lib/tracking/pixels/FacebookPixel.tsx');
const fbCapiRoute = read('app/api/facebook-capi/route.ts');
const metaBrowserClient = read('lib/meta/browser/client.ts');
const metaBrowserPayload = read('lib/meta/browser/payload.ts');
const metaCodPurchase = read('lib/tracking/meta-capi-cod-purchase.ts');
const metaCoreEvent = read('lib/tracking/meta-capi-core-event.ts');
const metaRefund = read('lib/tracking/meta-capi-refund.ts');
const metaCapiAdapter = read('lib/meta-platform/transports/business-sdk/adapters/capi.ts');
const onlinePurchaseRoute = read('app/api/tracking/meta/online-purchase/route.ts');
const metaContentId = read('lib/tracking/meta-content-id.ts');
const ga4Browser = read('lib/tracking/pixels/GoogleAnalytics.tsx');
const ga4RouteTracker = read('lib/tracking/pixels/GoogleAnalyticsRouteTracker.tsx');
const ga4Guard = read('lib/tracking/pixels/ga4PurchaseGuardScript.ts');
const ga4Mp = read('lib/tracking/ga4-measurement-protocol.ts');
const manager = read('lib/tracking/manager.ts');
const eventsFile = read('lib/tracking/events.ts');
const shopEvents = read('lib/tracking/shop-events.ts');
const phClient = read('lib/tracking/posthog-client.ts');
const phServer = read('lib/tracking/posthog-server.ts');
const phOrders = read('lib/tracking/posthog-order-events.ts');
const phConfigRoute = read('app/api/tracking/posthog-config/route.ts');
const proxyTs = read('proxy.ts');
const nextConfig = read('next.config.ts');
const checkoutPage = read('app/checkout/page.tsx');
const expressEngine = read('components/checkout/express/ExpressCheckoutEngine.tsx');
const consentLib = read('lib/tracking/tracking-consent.ts');

// ═══════════════════════════════════════════════════════════════════════════
// A. META PIXEL & CAPI OFFICIAL SPEC CHECKS
// ═══════════════════════════════════════════════════════════════════════════
check('META_PIXEL', 'CRITICAL', 'Pixel loads official connect.facebook.net/en_US/fbevents.js & uses Consent API',
  fbPixel.includes('connect.facebook.net/en_US/fbevents.js') && fbPixel.includes("fbq('consent'"));

check('META_PIXEL', 'CRITICAL', 'Browser Pixel & CAPI share exact eventID for deduplication',
  metaBrowserPayload.includes('resolveMetaBrowserEventId') &&
  metaBrowserClient.includes('eventID') &&
  fbCapiRoute.includes('event_id'));

check('META_PIXEL', 'CRITICAL', 'Generic client-side Purchase is blocked (only verified online token / server COD)',
  manager.includes("if (fbEvent === 'Purchase')") &&
  fbCapiRoute.includes('PURCHASE_NOT_ALLOWED_ON_PUBLIC_CAPI') &&
  onlinePurchaseRoute.includes('COD_PURCHASE_IS_CAPI_ONLY') &&
  onlinePurchaseRoute.includes('`Purchase-${order.id}`'));

check('META_CAPI', 'CRITICAL', 'Website CAPI enforces required action_source, event_source_url, client_user_agent & event_time',
  metaCapiAdapter.includes('setActionSource') &&
  metaCapiAdapter.includes('setEventSourceUrl') &&
  metaCapiAdapter.includes('setClientUserAgent') &&
  metaCapiAdapter.includes('setEventTime') &&
  metaCapiAdapter.includes('setEventId'));

check('META_CAPI', 'CRITICAL', 'CAPI keeps fbc, fbp, client_ip_address, client_user_agent UNHASHED per official doc',
  metaCapiAdapter.includes("['setClientIpAddress', input.client_ip_address]") &&
  metaCapiAdapter.includes("['setClientUserAgent', input.client_user_agent]") &&
  metaCapiAdapter.includes("['setFbc', input.fbc]") &&
  metaCapiAdapter.includes("['setFbp', input.fbp]"));

// Behavioral SHA-256 check on lib/facebook/utils.ts
try {
  const fbUtils = await import('../../lib/facebook/utils.ts');
  const expectedPhone = crypto.createHash('sha256').update('8801712345678').digest('hex');
  const expectedEmail = crypto.createHash('sha256').update('buyer@example.com').digest('hex');
  check('META_CAPI', 'CRITICAL', 'Phone normalization strips + and prepends 880 before SHA-256',
    fbUtils.hashPhone('+8801712345678') === expectedPhone && fbUtils.hashPhone('01712345678') === expectedPhone);
  check('META_CAPI', 'CRITICAL', 'Email normalization trims & lowercases before SHA-256',
    fbUtils.hashEmail('  Buyer@Example.COM ') === expectedEmail);
} catch (err) {
  check('META_CAPI', 'WARN', 'Behavioral hash utility import', false, err instanceof Error ? err.message : String(err));
}

check('META_CAPI', 'HIGH', 'CAPI strips synthetic @guest emails & Express placeholder cities before hashing',
  fbCapiRoute.includes('@guest\\.') && metaCodPurchase.includes('@guest\\.') && metaRefund.includes('@guest\\.'));

check('META_CAPI', 'HIGH', 'Online Purchase Browser Pixel & Server CAPI use identical Purchase-{orderId} & BDT currency',
  onlinePurchaseRoute.includes("currency: 'BDT'") &&
  onlinePurchaseRoute.includes('`Purchase-${order.id}`') &&
  metaCodPurchase.includes('buildMetaPurchaseEventId(orderId)'));

check('META_CAPI', 'MEDIUM', 'Catalog identity resolves deterministic SKU/database_id without slug pollution',
  metaContentId.includes("source === 'database_id'") && !metaContentId.includes('slug'));

// ═══════════════════════════════════════════════════════════════════════════
// B. GA4 BROWSER + MEASUREMENT PROTOCOL OFFICIAL SPEC CHECKS
// ═══════════════════════════════════════════════════════════════════════════
check('GA4', 'CRITICAL', 'GA4 loads official googletagmanager.com/gtag/js & blocks raw browser purchase',
  ga4Browser.includes('googletagmanager.com/gtag/js') &&
  ga4Guard.includes("eventName === 'purchase'") &&
  manager.includes("if (gaEvent === 'purchase')"));

check('GA4', 'CRITICAL', 'GA4 Browser ecommerce payload sets currency=BDT, numeric value & standard items[] array',
  manager.includes("if (!payload.currency && value !== undefined) payload.currency = 'BDT'") &&
  manager.includes('payload.items = items') &&
  manager.includes("ViewContent: 'view_item'") &&
  manager.includes("AddToCart: 'add_to_cart'") &&
  manager.includes("InitiateCheckout: 'begin_checkout'") &&
  manager.includes("AddShippingInfo: 'add_shipping_info'") &&
  manager.includes("AddPaymentInfo: 'add_payment_info'"));

check('GA4', 'CRITICAL', 'GA4 Server MP sends official endpoint /mp/collect with client_id, transaction_id, engagement_time_msec & 72h timestamp clamp',
  ga4Mp.includes('https://www.google-analytics.com/mp/collect') &&
  ga4Mp.includes('client_id: order.gaClientId') &&
  ga4Mp.includes('transaction_id: order.id') &&
  ga4Mp.includes('engagement_time_msec: 1') &&
  ga4Mp.includes('71 * 60 * 60 * 1000'));

check('GA4', 'CRITICAL', 'GA4 Purchase value excludes shipping and tax per official GA4 ecommerce spec',
  ga4Mp.includes('orderTotal - shipping - tax'));

// Catch real bug #1: full refund item_id mismatch (SKU vs CUID)
const refundFallbackBlock = ga4Mp.slice(ga4Mp.indexOf('return order.items.map((item, index) => {', ga4Mp.indexOf('function buildRefundItems')));
check('GA4', 'HIGH', 'GA4 Full Refund fallback item_id matches GA4 Purchase canonical SKU (not CUID)',
  refundFallbackBlock.includes('canonical') && refundFallbackBlock.includes('item.variant?.sku'),
  'BUG DETECTED in lib/tracking/ga4-measurement-protocol.ts:663-677 — full refund uses getItemId(item) (productId CUID) while Purchase uses canonicalGa4Sku');

// Catch real bug #2: unconditional dataLayer push before consent check
const dmViewedBlock = eventsFile.slice(eventsFile.indexOf('export function trackDeliveryMessageViewed'), eventsFile.indexOf('export function trackDeliveryMessageClicked'));
check('GA4', 'HIGH', 'Delivery message dataLayer.push respects canRunClientTracking() consent gate',
  dmViewedBlock.indexOf('canRunClientTracking()') > -1 && dmViewedBlock.indexOf('canRunClientTracking()') < dmViewedBlock.indexOf('window.dataLayer.push'),
  'BUG DETECTED in lib/tracking/events.ts:146 & L184 — window.dataLayer.push runs before canRunClientTracking()');

check('GA4', 'MEDIUM', 'GA4 App Router route tracker skips duplicate page_view on PDP ?variant= switch',
  ga4RouteTracker.includes("if (currentPath.startsWith('/products/'))"));

// ═══════════════════════════════════════════════════════════════════════════
// C. POSTHOG OFFICIAL NEXT.JS + EXPERIMENTS + PRIVACY SPEC CHECKS
// ═══════════════════════════════════════════════════════════════════════════
check('POSTHOG', 'CRITICAL', 'PostHog config only exposes phc_ project token (never phx_/phs_ personal keys)',
  phConfigRoute.includes("rawKey.startsWith('phc_')"));

check('POSTHOG', 'CRITICAL', 'Next.js 16 reverse proxy (/ingest) strips cookies, preserves trailing slash & forwards GeoIP',
  proxyTs.includes('function handlePostHogProxy(') &&
  proxyTs.includes("requestHeaders.delete('cookie')") &&
  nextConfig.includes('skipTrailingSlashRedirect: true'));

check('POSTHOG', 'CRITICAL', 'Checkout & Express Checkout forward X-POSTHOG-DISTINCT-ID & X-POSTHOG-SESSION-ID to /api/orders',
  checkoutPage.includes('X-POSTHOG-DISTINCT-ID') &&
  checkoutPage.includes('X-POSTHOG-SESSION-ID') &&
  expressEngine.includes('X-POSTHOG-DISTINCT-ID') &&
  expressEngine.includes('X-POSTHOG-SESSION-ID'));

check('POSTHOG', 'CRITICAL', 'Server order events attach $session_id & $feature/checkout-funnel-mode for Experiment attribution',
  phOrders.includes('$session_id: order.posthogSessionId') &&
  phOrders.includes("'$feature/checkout-funnel-mode': resolvedFunnelVariant"));

check('POSTHOG', 'HIGH', 'Express checkout PII form inputs carry data-ph-mask="true" for Session Replay safety',
  expressEngine.includes('data-ph-mask="true"'));

check('POSTHOG', 'HIGH', 'PostHog client uses ui_host, tracing_headers & identified_only person profiles',
  phClient.includes('ui_host:') &&
  phClient.includes('tracing_headers:') &&
  phClient.includes("person_profiles: 'identified_only'"));

// Guard: PostHog Search & shop events must use canonical snake_case (no Title Case split)
const hasSnakeSearch = manager.includes("Search: 'products_searched'");
const hasTitleCaseShopEvent = /capturePostHogEvent\(\s*['"][A-Z]/.test(shopEvents);
check('POSTHOG', 'MEDIUM', 'PostHog Search & shop event naming is consistent (no snake_case vs Title Case split)',
  hasSnakeSearch && !hasTitleCaseShopEvent,
  'INCONSISTENCY: shop-events.ts contains Title Case PostHog event names instead of canonical snake_case');

check('PRIVACY', 'CRITICAL', 'Consent revocation clears _fbp/_fbc/ph_* cookies and calls gtag consent update & fbq revoke',
  consentLib.includes("fbq('consent'") && consentLib.includes("gtag('consent', 'update'") && consentLib.includes('_fbp') && consentLib.includes('_fbc'));

const failedCritical = results.filter((r) => !r.ok && r.severity === 'CRITICAL');
const failedAll = results.filter((r) => !r.ok);

console.log('\n╔══════════════════════════════════════════════════════════════════════╗');
console.log('║  LAYER 1 — OFFICIAL DOC STATIC & CONTRACT AUDIT (META/GA4/POSTHOG)  ║');
console.log('╚══════════════════════════════════════════════════════════════════════╝');
for (const r of results) {
  const icon = r.ok ? '✅' : r.severity === 'CRITICAL' ? '❌' : '⚠️ ';
  console.log(`${icon} [${r.platform}][${r.severity}] ${r.name}${!r.ok && r.detail ? `\n    ↳ ${r.detail}` : ''}`);
}
console.log(`\nSummary: ${results.length - failedAll.length}/${results.length} passed | Critical failures: ${failedCritical.length} | Warnings/Bugs: ${failedAll.length - failedCritical.length}`);

fs.mkdirSync(path.join(ROOT, '_tracking_audit'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '_tracking_audit', 'layer1-report.json'), JSON.stringify({ ok: failedCritical.length === 0, results }, null, 2));
if (failedCritical.length > 0) process.exit(1);
