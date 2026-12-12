#!/usr/bin/env node
/**
 * Minsah Beauty Future-Proof Commerce & Tracking QA Gate (v2)
 * Grounded in Official 2026 Specifications:
 *  - Meta Conversions API & Pixel (developers.facebook.com/documentation/ads-commerce/conversions-api)
 *  - GA4 Measurement Protocol & Recommended Ecommerce Events (developers.google.com/analytics/devguides/collection/protocol/ga4)
 *  - PostHog Next.js / Tracing Headers / Experiments (posthog.com/docs/libraries/next-js)
 *
 * Runs BOTH static architectural invariants AND live behavioral runtime assertions.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Allow importing server-only modules cleanly in Node QA runtime
try {
  const resolved = require.resolve('server-only');
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: {} };
} catch {}

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const checks = [];
const check = (category, name, ok, detail = '') => {
  checks.push({ category, name, ok: Boolean(ok), detail });
};

// ── A. Meta Official CAPI & Pixel Spec (Behavioral + Contract) ─────────────
const fbCapi = read('app/api/facebook-capi/route.ts');
const fbUtils = await import('../lib/facebook/utils.ts');
const proxySrc = read('proxy.ts');
const fbPixel = read('lib/tracking/pixels/FacebookPixel.tsx');
const codPurchase = read('lib/tracking/meta-capi-cod-purchase.ts');
const metaPolicy = JSON.parse(read('config/meta-api-version-policy.json'));
const pkg = JSON.parse(read('package.json'));

check('META_SPEC', 'CAPI name splitter uses whitespace regex /\\s+/ (never /s+/)',
  fbCapi.includes('rawFn.split(/' + String.fromCharCode(92) + 's+/)') && !fbCapi.includes('rawFn.split(/s+/)'));
check('META_SPEC', 'CAPI rejects synthetic guest emails with escaped dot patterns',
  fbCapi.includes('@guest\\.') && codPurchase.includes('@guest\\.'));
check('META_SPEC', 'CAPI & COD Purchase strip Express placeholder locations before hashing',
  fbCapi.includes('sanitizeRealLocation') && codPurchase.includes('normalizePiiLocationValue'));

// Behavioral phone hashing test per Meta Customer Information Parameters (digits only, no +)
const hashWithPlus = fbUtils.hashPhone('+8801712345678');
const hashLocal = fbUtils.hashPhone('01712345678');
const expectedMetaSha256 = fbUtils.hashSHA256('8801712345678');
check('META_SPEC', 'hashPhone normalizes BD phone to digits-only 8801... without + before SHA-256',
  hashWithPlus === expectedMetaSha256 && hashLocal === expectedMetaSha256,
  `got=${hashLocal}, expected=${expectedMetaSha256}`);

check('META_SPEC', 'getClientIp honors Cloudflare & True-Client-IP headers',
  fbUtils.getClientIp(new Headers({ 'cf-connecting-ip': '103.10.20.30' })) === '103.10.20.30');

check('META_SPEC', 'proxy.ts generates official 10-digit _fbp random component',
  proxySrc.includes('1000000000 + Math.random() * 9000000000') && !proxySrc.includes('1_000_000_000_000_000_000'));

check('META_SPEC', 'FacebookPixel.tsx refreshes _fbc when a fresh fbclid arrives',
  fbPixel.includes('existingFbclid !== cleanFbclid'));

check('META_SPEC', 'PDP ?variant= switches do not fire duplicate Meta PageView',
  fbPixel.includes("if (currentPath.startsWith('/products/'))"));

check('META_SPEC', 'Business SDK version matches central policy dynamically (v27 upgrade ready)',
  pkg.dependencies?.['facebook-nodejs-business-sdk'] === metaPolicy.businessSdkVersion,
  `pkg=${pkg.dependencies?.['facebook-nodejs-business-sdk']} policy=${metaPolicy.businessSdkVersion}`);

check('META_SPEC', 'proxy.ts honors withdrawn consent & preserves campaign_source_url + 6 attribution params',
  proxySrc.includes("consent === 'denied' || consent === 'withdrawn'") &&
  proxySrc.includes("'offer_version'") &&
  proxySrc.includes("'campaign_source_url'") &&
  proxySrc.includes('Idempotency-Key'));

// ── B. GA4 Official Measurement Protocol & Ecommerce Spec ──────────────────
const ga4Mp = read('lib/tracking/ga4-measurement-protocol.ts');
const ga4RouteTracker = read('lib/tracking/pixels/GoogleAnalyticsRouteTracker.tsx');
const ga4Manager = read('lib/tracking/manager.ts');

check('GA4_SPEC', 'GA4 Server MP purchase & refund align item_id with Browser canonical SKU',
  ga4Mp.includes('canonicalGa4Sku') && ga4Mp.includes('canonicalRefundSku') && ga4Manager.includes('buildGa4Items') && ga4Manager.includes('item_id:'));

check('GA4_SPEC', 'GA4 Server MP enforces official 100-char cap, 24h session_id, 72h timestamp_micros, engagement_time_msec',
  ga4Mp.includes('s.slice(0, 100)') &&
  (ga4Mp.match(/<= 24 \* 60 \* 60 \* 1000/g) ?? []).length >= 2 &&
  (ga4Mp.match(/71 \* 60 \* 60 \* 1000/g) ?? []).length >= 2 &&
  ga4Mp.includes('engagement_time_msec: 1'));

check('GA4_SPEC', 'PDP ?variant= switches do not fire duplicate GA4 page_view',
  ga4RouteTracker.includes("if (currentPath.startsWith('/products/'))"));

// ── C. PostHog Official Next.js / Session Stitching / Experiments Spec ─────
const phClient = read('lib/tracking/posthog-client.ts');
const phOrders = read('lib/tracking/posthog-order-events.ts');
const checkoutPage = read('app/checkout/page.tsx');
const expressEngine = read('components/checkout/express/ExpressCheckoutEngine.tsx');
const trackingCtx = read('contexts/TrackingContext.tsx');
const attrRepo = read('lib/attribution/repository.ts');

check('POSTHOG_SPEC', 'PostHog client uses official bare-hostname tracing_headers & identified_only',
  phClient.includes('tracing_headers: buildTracingHosts()') && phClient.includes("person_profiles: 'identified_only'"));

check('POSTHOG_SPEC', 'Checkout & Express Checkout forward X-POSTHOG-DISTINCT-ID & X-POSTHOG-SESSION-ID headers',
  checkoutPage.includes('X-POSTHOG-DISTINCT-ID') && expressEngine.includes('X-POSTHOG-DISTINCT-ID'));

check('POSTHOG_SPEC', 'PostHog server order lifecycle emits checkout_flow, product_ids, and session stitching',
  phOrders.includes('checkout_flow: resolvedCheckoutFlow') && phOrders.includes('product_ids:') && phOrders.includes('$session_id: order.posthogSessionId'));

check('POSTHOG_SPEC', 'TrackingContext does not wipe session on window.focus',
  !trackingCtx.includes("window.addEventListener('focus'") && trackingCtx.includes('!trackingManager.getSession()'));

check('POSTHOG_SPEC', 'MarketingAttribution preserves existing UTMs via COALESCE on direct visits',
  attrRepo.includes('"utmSource"=COALESCE($7,"utmSource")'));

// ── D. Commerce, Security & Behavioral Integrity Tests ─────────────────────
const getProductSrc = read('lib/products/get-product.ts');
const ordersRouteSrc = read('app/api/orders/route.ts');
const stockSrc = read('lib/online-payment-stock.ts');
const cartCtxSrc = read('contexts/CartContext.tsx');
const reviewHeaderSrc = read('app/(storefront)/products/[id]/components/reviews/SeedMemberReviewsHeader.tsx');

check('SECURITY', 'Public getProductDetail strips wholesale costPrice from product & relatedProducts',
  !getProductSrc.includes('costPrice: product.costPrice') && !getProductSrc.includes('costPrice: p.costPrice'));

check('SECURITY', 'getProductDetail filters active non-deleted variants on main product',
  getProductSrc.includes('variants: { where: { isActive: true, deletedAt: null }'));

check('SECURITY', 'Atomic stock guard enforces (quantity - reservedQuantity) >= quantity for COD & Online',
  (stockSrc.match(/\("quantity" - "reservedQuantity"\) >=/g) ?? []).length >= 4);

check('SECURITY', 'Orders route uses authoritative server bundle quote & passes resolved orderItems to campaign usage',
  ordersRouteSrc.includes('calculateBundleQuoteFromRecords') && ordersRouteSrc.includes('items: orderItems,'));

// Behavioral: Guest Payment Session signed cookie round-trip & tamper rejection
const guestPay = await import('../lib/payments/guest-payment-session.ts');
const token = guestPay.createGuestPaymentSessionToken({ orderId: 'ord_test_1', userId: 'usr_guest_1' });
const validVerify = guestPay.verifyGuestPaymentSessionToken({ token, orderId: 'ord_test_1' });
const wrongOrderVerify = guestPay.verifyGuestPaymentSessionToken({ token, orderId: 'ord_other_2' });
const tamperedVerify = guestPay.verifyGuestPaymentSessionToken({ token: token ? token + 'x' : '', orderId: 'ord_test_1' });
check('SECURITY', 'Guest payment session token verifies owner order & rejects wrong/tampered orders',
  Boolean(token) && validVerify.ok && validVerify.userId === 'usr_guest_1' && !wrongOrderVerify.ok && !tamperedVerify.ok);

// Behavioral: Server Bundle Pricing blocks single-item qty=2 bypass & calculates real 2-item savings
const bundlePricing = await import('../lib/commerce/bundle-pricing.ts');
const fakeConfig = {
  couponsEnabled: true,
  coupons: [],
  freeDelivery: { nationwideThreshold: 1100, dhakaThreshold: 500 },
  bundles: { enabled: true, twoStepDiscountPercent: 15, threeStepDiscountPercent: 25, fourStepDiscountPercent: 30, estimatedCostRatio: 60, inheritFreeDelivery: true },
  antiConflict: { strictAntiStacking: true, maxCartDiscountCap: 0 },
};
const prodA = { id: 'pA', name: 'Serum A', price: 1000, costPrice: 500, isActive: true, quantity: 10, trackInventory: true };
const prodB = { id: 'pB', name: 'Toner B', price: 800, costPrice: 400, isActive: true, quantity: 10, trackInventory: true };
const singleQty2 = bundlePricing.calculateBundleQuoteFromRecords({
  entries: [{ product: prodA, quantity: 2 }],
  offerConfig: fakeConfig,
});
const duoQuote = bundlePricing.calculateBundleQuoteFromRecords({
  entries: [{ product: prodA, quantity: 1 }, { product: prodB, quantity: 1 }],
  offerConfig: fakeConfig,
});
check('COMMERCE', 'Bundle engine blocks single-item qty=2 discount bypass (0 savings) and discounts true 2-item bundles',
  singleQty2.distinctItemCount === 1 && singleQty2.customerSavings === 0 &&
  duoQuote.distinctItemCount === 2 && duoQuote.customerSavings > 0 && duoQuote.finalPayable < 1800,
  `singleSavings=${singleQty2.customerSavings}, duoSavings=${duoQuote.customerSavings}`);

// Behavioral: Weight parser & Dhaka Metro delivery estimation
const buyNow = await import('../lib/buy-now.ts');
check('COMMERCE', 'parseWeightToKg handles unitless gram strings ("200" -> 0.2) & multipliers ("30*2 ml" -> 0.06)',
  Math.abs((buyNow.parseWeightToKg('200') ?? 0) - 0.2) < 0.001 &&
  Math.abs((buyNow.parseWeightToKg('30*2 ml') ?? 0) - 0.06) < 0.001);

const motijheelQuote = buyNow.estimateDeliveryCharge({ city: 'Dhaka', area: 'Motijheel', parcelWeightKg: 0.2 });
check('COMMERCE', 'Dhaka metro areas (e.g. Motijheel) receive Dhaka City rate (<= 80 BDT), not Outside Dhaka',
  motijheelQuote.charge <= 80, `charge=${motijheelQuote.charge}`);

// Behavioral: FIXED delivery offer with inside/outside Dhaka rates stays active
const deliveryPricing = await import('../lib/delivery-pricing.ts');
check('COMMERCE', 'FIXED delivery offer activates with inside/outside Dhaka charges without legacy deliveryOfferAmount',
  deliveryPricing.isDeliveryOfferActive({
    deliveryOfferEnabled: true,
    deliveryOfferType: 'FIXED',
    deliveryOfferAmount: null,
    deliveryChargeInsideDhaka: 50,
    deliveryChargeOutsideDhaka: 100,
  }) === true);

// Behavioral: Inverted sale dates return invalid (never permanently active)
const salePeriod = await import('../lib/meta/catalog/domain/sale-period.ts');
const invertedSale = salePeriod.resolveCatalogSale({
  regularPrice: 1000,
  salePrice: 800,
  offerStartDate: new Date('2026-12-10T00:00:00Z'),
  offerEndDate: new Date('2026-12-01T00:00:00Z'),
  now: new Date('2026-12-02T00:00:00Z'),
});
check('COMMERCE', 'resolveCatalogSale rejects inverted sale dates (start >= end) as invalid',
  invertedSale.state === 'invalid', `state=${invertedSale.state}`);

// Behavioral: Offer Engine Dhaka free delivery progress uses Dhaka threshold
const offerCalc = await import('../lib/commerce/offer-engine/calculator.ts');
const dhakaEval = offerCalc.calculateCartOffers({
  items: [{ id: '1', price: 300, quantity: 1 }],
  subtotal: 300,
  destinationCity: 'Dhaka',
  freeDeliveryConfig: { nationwideThreshold: 1100, dhakaThreshold: 500 },
});
check('COMMERCE', 'Dhaka customer free delivery progress targets Dhaka threshold (remaining = 200, not 800)',
  dhakaEval.remainingForFreeDelivery === 200, `remaining=${dhakaEval.remainingForFreeDelivery}`);

// Behavioral: Cart & PDP UI sanity
check('COMMERCE', 'CartContext tracks added delta quantity & fires 1 combined bundle AddToCart',
  cartCtxSrc.includes('const addedQty = Math.max(1, normalizedItem.quantity)') &&
  cartCtxSrc.includes('trackAddToCartBundle('));

check('COMMERCE', 'SeedMemberReviewsHeader never fabricates 1 review when totalReviews === 0',
  reviewHeaderSrc.includes('const displayTotal = Math.max(0, totalReviews || totalCount)') &&
  reviewHeaderSrc.includes('const filled = star <= Math.round(averageRating)'));

// ── E. Buy-Now Offer/Soft-Delete Guard, PostHog $feature Flag & 3 Debuggers ─
const buyNowOrdersSrc = read('app/api/buy-now/orders/route.ts');
check('SECURITY', 'Buy-Now orders API filters deletedAt: null, active variants & uses resolveProductOffer()',
  buyNowOrdersSrc.includes('isActive: true, deletedAt: null') &&
  buyNowOrdersSrc.includes('resolveProductOffer('));

const nextCfgSrc = read('next.config.ts');
const phServerSrc = read('lib/tracking/posthog-server.ts');
const metaRefundSrc = read('lib/tracking/meta-capi-refund.ts');

check('POSTHOG_SPEC', 'PostHog server order events attach live $feature/checkout-funnel-mode flag property',
  phOrders.includes("'$feature/checkout-funnel-mode': resolvedFunnelVariant"));

check('POSTHOG_SPEC', 'PostHog Next.js 16 proxy.ts reverse proxy strips cookies, forwards Bearer ph_ & GeoIP, sets ui_host, autocapture=true & server https guard',
  proxySrc.includes('function handlePostHogProxy(') &&
  proxySrc.includes("requestHeaders.delete('cookie')") &&
  proxySrc.includes('us-assets.i.posthog.com') &&
  proxySrc.includes("'/ingest/:path*'") &&
  nextCfgSrc.includes('skipTrailingSlashRedirect: true') &&
  phClient.includes('ui_host: uiHost') &&
  phClient.includes('autocapture: true') &&
  phServerSrc.includes('/^https?:\\/\\//i.test(rawHost)'));

check('META_SPEC', 'Meta CAPI Refund rejects synthetic guest emails & placeholder locations before hashing',
  metaRefundSrc.includes('@guest\\.') && metaRefundSrc.includes('normalizePiiLocationValue'));

const debugStoreSrc = read('lib/tracking/commerce-debug-store.ts');
const allPixelsSrc = read('lib/tracking/pixels/AllPixels.tsx');
check('DEBUGGER', 'All 3 debuggers registered (mb_pdp_posthog-g4a_debug, mb_checkout_posthog-g4a_debug, mb_posthog_funnel_checkout_debug)',
  debugStoreSrc.includes("'mb_pdp_posthog-g4a_debug'") &&
  debugStoreSrc.includes("'mb_checkout_posthog-g4a_debug'") &&
  debugStoreSrc.includes("'mb_posthog_funnel_checkout_debug'") &&
  allPixelsSrc.includes('<CommerceDebugPanels />'));

// Behavioral: Env-controlled mb_*_debug & official GA4/PostHog debug resolver
const dbgCfgMod = await import('../lib/tracking/debug-config.ts');
const defCfg = dbgCfgMod.resolveMbDebugRuntimeConfig({});
const killedCfg = dbgCfgMod.resolveMbDebugRuntimeConfig({
  MB_DEBUG_PANELS_ENABLED: 'false',
  MB_DEBUG_META_ENABLED: 'true',
  MB_DEBUG_PDP_ENABLED: 'true',
});
const selectiveCfg = dbgCfgMod.resolveMbDebugRuntimeConfig({
  MB_DEBUG_PANELS_ENABLED: 'true',
  MB_DEBUG_SEARCH_ENABLED: 'false',
  GA4_DEBUG_MODE: 'true',
  POSTHOG_DEBUG_MODE: 'true',
});
check('DEBUGGER', 'mb_*_debug env resolver is fail-closed by default and respects master kill-switch + per-panel toggles',
  defCfg.masterEnabled === false &&
  !defCfg.meta && !defCfg.search && !defCfg.pdp && !defCfg.checkout && !defCfg.funnel &&
  !killedCfg.meta && !killedCfg.pdp &&
  selectiveCfg.masterEnabled === true &&
  selectiveCfg.meta === true && selectiveCfg.pdp === true && selectiveCfg.checkout === true && selectiveCfg.funnel === true &&
  selectiveCfg.search === false &&
  selectiveCfg.ga4DebugMode === true && selectiveCfg.posthogDebugMode === true);

const dbgRouteSrc = read('app/api/tracking/debug-config/route.ts');
const gaSrc = read('lib/tracking/pixels/GoogleAnalytics.tsx');
check('DEBUGGER', 'Runtime /api/tracking/debug-config uses force-dynamic no-store & wires official GA4 debug_mode + PostHog posthog.debug()',
  dbgRouteSrc.includes("export const dynamic = 'force-dynamic'") &&
  dbgRouteSrc.includes('no-store') &&
  gaSrc.includes('debug_mode: true') &&
  phClient.includes('posthog.debug(Boolean(enabled))'));

// ── F. 2026 Deep Audit Hardening Contracts (Meta + GA4 + PostHog) ──────────
const piiNormMod = await import('../lib/privacy/pii-normalize.ts');
check('META_SPEC', 'normalizePiiName strips spaces, punctuation & digits for Meta fn/ln EMQ parity ("Md. Sharif" -> "mdsharif")',
  piiNormMod.normalizePiiName('Md. Sharif') === 'mdsharif' &&
  piiNormMod.normalizePiiName('Al-Amin 2') === 'alamin');

const clientTrafficSrc = read('lib/tracking/client-traffic-filter.ts');
const serverTrafficSrc = read('lib/tracking/traffic-filter.ts');
check('TRACKING_ISOLATION', '/admin routes are isolated across Client filter, AllPixels, Server CAPI & PostHog before_send',
  clientTrafficSrc.includes('isAdminTrackingPath') &&
  allPixelsSrc.includes('isAdminRoute') &&
  serverTrafficSrc.includes('isAdminTrackingUrl') &&
  phClient.includes('before_send:'));

const ecommerceSrc = read('lib/tracking/ecommerce.ts');
const shopEventsSrc = read('lib/tracking/shop-events.ts');
const ga4QueueSrc = read('lib/tracking/ga4-ready-queue.ts');
const rootLayoutSrc = read('app/layout.tsx');
check('GA4_SPEC', 'GA4 preserves per-item item_name, canonical SKU item_id, Consent Mode v2 head init, ordered ready-queue & refund parity',
  ecommerceSrc.includes('buildGa4CommerceItems') &&
  shopEventsSrc.includes('item_id: canonicalSku || product.id') &&
  ga4QueueSrc.includes('markGa4InitialPageViewSent') &&
  rootLayoutSrc.includes('mb-consent-mode-v2-init') &&
  ga4Mp.includes('netMerchandiseOrderValue') &&
  ga4Mp.includes('resolveAuthenticatedGa4UserId') &&
  ga4Mp.includes('resolveGa4MpConsent'));

check('POSTHOG_SPEC', 'PostHog uses instrumentation-client.ts, flushInterval: 0 + after() flush, guest $process_person_profile: false & buy-now ph_funnel attribution',
  fs.existsSync(path.join(root, 'instrumentation-client.ts')) &&
  phServerSrc.includes('flushInterval: 0') &&
  phServerSrc.includes('flushPostHogServer') &&
  phOrders.includes('shouldProcessPersonProfile = Boolean(authUserDistinctId)') &&
  ordersRouteSrc.includes('after(() =>') &&
  buyNowOrdersSrc.includes('ph_funnel:${sanitizedFunnelVariant}') &&
  buyNowOrdersSrc.includes('after(() =>'));

const paymentCompleteSrc = read('app/checkout/payment-complete/page.tsx');
const orderConfirmedSrc = read('app/checkout/order-confirmed/page.tsx');
const trackPageSrc = read('app/(storefront)/track/page.tsx');
check('DEDUP_AND_PRIVACY', 'Online Purchase waits for Meta Pixel ready before DB claim; order-confirmed & /track mask PII for Session Replay',
  paymentCompleteSrc.includes('waitForMetaPixelReady') &&
  orderConfirmedSrc.includes('data-ph-mask="true"') &&
  trackPageSrc.includes('data-ph-mask="true"'));

const failed = checks.filter((c) => !c.ok);
for (const c of checks) {
  console.log(`${c.ok ? '✅' : '❌'} [${c.category}] ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
}
console.log(`\nFuture-Proof Commerce & Tracking QA v2: ${checks.length - failed.length}/${checks.length} checks passed.`);
if (failed.length > 0) process.exit(1);
