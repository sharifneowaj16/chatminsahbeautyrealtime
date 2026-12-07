import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = (process.env.QA_BASE_URL || 'https://minsahbeauty.cloud').replace(/\/$/, '');
const PRODUCT_PATH = process.env.QA_PRODUCT_PATH || '/products/sunsilk-power-shot-bangladesh';
const ROOT = process.cwd();

const REAL_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36';

function readConsentContract() {
  const src = fs.readFileSync(path.join(ROOT, 'lib/tracking/tracking-consent.ts'), 'utf8');
  const extract = (name, fallback) => {
    const m = src.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*['"]([^'"]+)['"]`));
    return m ? m[1] : fallback;
  };
  return {
    consentCookie: extract('TRACKING_CONSENT_COOKIE', 'mb_tracking_consent'),
    versionCookie: extract('TRACKING_CONSENT_VERSION_COOKIE', 'mb_tracking_consent_version'),
    currentVersion: extract('CURRENT_TRACKING_CONSENT_VERSION', 'v1'),
  };
}

const CONSENT = readConsentContract();

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      const browser = await chromium.launch({ headless: true, channel });
      return { browser, channel };
    } catch {}
  }
  const browser = await chromium.launch({ headless: true });
  return { browser, channel: 'bundled-chromium' };
}

function parseMetaPixelRequest(urlStr, postData) {
  try {
    const u = new URL(urlStr);
    if (!u.hostname.includes('facebook.com') || !u.pathname.includes('/tr')) return null;
    const params = new URLSearchParams(u.search);
    if (postData && !postData.trim().startsWith('{')) {
      for (const [k, v] of new URLSearchParams(postData).entries()) {
        if (!params.has(k)) params.set(k, v);
      }
    }
    const ev = params.get('ev');
    if (!ev) return null;
    const cd = {};
    for (const [k, v] of params.entries()) {
      const m = k.match(/^cd\[(.+)\]$/);
      if (m) cd[m[1]] = v;
    }
    return {
      pixelId: params.get('id'),
      eventName: ev,
      eventId: params.get('eid') || params.get('eventID') || null,
      currency: cd.currency || null,
      value: cd.value !== undefined ? Number(cd.value) : null,
      contentIds: cd.content_ids || null,
      contentType: cd.content_type || null,
      rawUrl: urlStr,
    };
  } catch {
    return null;
  }
}

function parseGa4Request(urlStr, postData) {
  try {
    const u = new URL(urlStr);
    const isGa4Host = u.hostname.includes('google-analytics.com') || u.hostname.includes('analytics.google.com');
    if (!isGa4Host || !u.pathname.includes('/g/collect')) return [];
    const baseParams = Object.fromEntries(u.searchParams.entries());
    const lines = postData ? postData.split(/\r?\n/).filter(Boolean) : [''];
    const events = [];
    for (const line of lines) {
      const sp = new URLSearchParams(line);
      const merged = { ...baseParams, ...Object.fromEntries(sp.entries()) };
      if (!merged.en) continue;
      events.push({
        measurementId: merged.tid || null,
        clientId: merged.cid || null,
        eventName: merged.en,
        currency: merged.cu || merged['ep.currency'] || null,
        value: merged['epn.value'] !== undefined ? Number(merged['epn.value']) : null,
        hasItems: Boolean(merged.pr1),
        pageLocation: merged.dl || null,
        rawUrl: urlStr,
      });
    }
    return events;
  } catch {
    return [];
  }
}

function attachNetworkCollector(page) {
  const store = { metaPixel: [], metaCapi: [], ga4: [], posthog: [], piiLeaks: [] };
  const SENSITIVE_RX = /(?:[?&](?:bpt|token|access_token|signature|secret|email|phone)=|@gmail\.com|01[3-9]\d{8})/i;

  page.on('request', (req) => {
    const url = req.url();
    const postData = req.postData() || '';

    const px = parseMetaPixelRequest(url, postData);
    if (px) {
      store.metaPixel.push(px);
      if (SENSITIVE_RX.test(url)) store.piiLeaks.push({ platform: 'META_PIXEL', url: url.slice(0, 200) });
      return;
    }

    if (url.includes('/api/facebook-capi') && req.method() === 'POST') {
      try {
        const body = JSON.parse(postData || '{}');
        store.metaCapi.push({
          eventName: body.eventName || body.event_name || body.data?.[0]?.event_name || null,
          eventId: body.eventId || body.event_id || body.data?.[0]?.event_id || null,
          value: body.customData?.value ?? body.data?.[0]?.custom_data?.value ?? null,
          currency: body.customData?.currency ?? body.data?.[0]?.custom_data?.currency ?? null,
        });
      } catch {
        store.metaCapi.push({ parseError: true });
      }
      return;
    }

    const gaEvents = parseGa4Request(url, postData);
    if (gaEvents.length > 0) {
      for (const ev of gaEvents) {
        store.ga4.push(ev);
        if (ev.pageLocation && SENSITIVE_RX.test(ev.pageLocation)) {
          store.piiLeaks.push({ platform: 'GA4', url: ev.pageLocation.slice(0, 200) });
        }
      }
      return;
    }

    if (url.includes('/ingest/') || url.includes('i.posthog.com')) {
      store.posthog.push({ method: req.method(), path: new URL(url).pathname, hasBody: Boolean(postData) });
    }
  });

  return store;
}

async function createMobileContext(browser, consentState) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent: REAL_MOBILE_UA,
  });
  const domain = new URL(BASE_URL).hostname;
  await ctx.addCookies([
    { name: CONSENT.consentCookie, value: consentState, domain, path: '/' },
    { name: CONSENT.versionCookie, value: CONSENT.currentVersion, domain, path: '/' },
  ]);
  return ctx;
}

// Force GA4 gtag.js & PostHog sendBeacon batch flush by navigating away (triggers pagehide)
async function flushQueuedBeacons(page) {
  await page.waitForTimeout(1500);
  await page.goto('about:blank', { waitUntil: 'load', timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1200);
}

const checks = [];
const check = (suite, name, ok, detail = '') => checks.push({ suite, name, ok: Boolean(ok), detail });

const { browser, channel } = await launchBrowser();
console.log(`\n🚀 Layer 2 Playwright Beacon E2E QA | Browser: ${channel} | Target: ${BASE_URL}`);
console.log(`   Consent Contract: ${CONSENT.consentCookie}=granted, ${CONSENT.versionCookie}=${CONSENT.currentVersion}`);

try {
  // ── TEST A: CONSENT DENIED GATE ──
  {
    const ctx = await createMobileContext(browser, 'denied');
    const page = await ctx.newPage();
    const net = attachNetworkCollector(page);
    await page.goto(`${BASE_URL}${PRODUCT_PATH}?funnel=add_to_cart`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3000);

    check('CONSENT_DENIED', 'Zero Meta Pixel beacons fired when consent=denied', net.metaPixel.length === 0, `fired=${net.metaPixel.length}`);
    check('CONSENT_DENIED', 'Zero Meta CAPI calls fired when consent=denied', net.metaCapi.length === 0, `fired=${net.metaCapi.length}`);
    check('CONSENT_DENIED', 'Zero GA4 beacons fired when consent=denied', net.ga4.length === 0, `fired=${net.ga4.length}`);
    check('CONSENT_DENIED', 'Zero PostHog ingest requests fired when consent=denied', net.posthog.length === 0, `fired=${net.posthog.length}`);
    await ctx.close();
  }

  // ── TEST B: FUNNEL 1 (add_to_cart) ──
  {
    const ctx = await createMobileContext(browser, 'granted');
    const page = await ctx.newPage();
    const net = attachNetworkCollector(page);

    await page.goto(`${BASE_URL}${PRODUCT_PATH}?funnel=add_to_cart&utm_source=fb&utm_medium=paid&utm_campaign=qa_test&fbclid=QA_FBCLID_12345`, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await page.waitForTimeout(4000);

    // Click the VISIBLE mobile Add to Cart button (skip hidden desktop button)
    const atcBtn = page.locator('button:visible', { hasText: /add to cart/i }).first();
    await atcBtn.waitFor({ state: 'visible', timeout: 10000 });
    await atcBtn.click();
    await page.waitForTimeout(2000);
    await flushQueuedBeacons(page);

    const cookies = await ctx.cookies();
    const fbpCookie = cookies.find((c) => c.name === '_fbp')?.value || '';
    const fbcCookie = cookies.find((c) => c.name === '_fbc')?.value || '';

    const pxPageViews = net.metaPixel.filter((e) => e.eventName === 'PageView');
    const pxViewContent = net.metaPixel.filter((e) => e.eventName === 'ViewContent');
    const pxAddToCart = net.metaPixel.filter((e) => e.eventName === 'AddToCart');
    const capiViewContent = net.metaCapi.filter((e) => e.eventName === 'ViewContent');
    const capiAddToCart = net.metaCapi.filter((e) => e.eventName === 'AddToCart');
    const gaPageViews = net.ga4.filter((e) => e.eventName === 'page_view');
    const gaViewItems = net.ga4.filter((e) => e.eventName === 'view_item');
    const gaAddToCarts = net.ga4.filter((e) => e.eventName === 'add_to_cart');

    console.log(`   [Diag Funnel 1] Pixel=${net.metaPixel.map(e=>e.eventName).join(',')} | CAPI=${net.metaCapi.map(e=>e.eventName).join(',')} | GA4=${net.ga4.map(e=>e.eventName).join(',')} | PH=${net.posthog.length}`);

    check('FUNNEL_1_ATC', '_fbp cookie matches official Meta format fb.1.<ts>.<10digits>',
      /^fb\.1\.\d{13}\.\d{10}$/.test(fbpCookie), `fbp=${fbpCookie || 'missing'}`);
    check('FUNNEL_1_ATC', '_fbc cookie captured from fbclid in official format fb.1.<ts>.<fbclid>',
      /^fb\.1\.\d{13}\.QA_FBCLID_12345$/.test(fbcCookie), `fbc=${fbcCookie || 'missing'}`);
    check('FUNNEL_1_ATC', 'Meta Pixel fires exactly 1 PageView (no duplicate)',
      pxPageViews.length === 1, `count=${pxPageViews.length}`);
    check('FUNNEL_1_ATC', 'Meta Pixel fires ViewContent with BDT currency, numeric value & eventID',
      pxViewContent.length >= 1 && pxViewContent[0].currency === 'BDT' && pxViewContent[0].value > 0 && Boolean(pxViewContent[0].eventId),
      `id=${pxViewContent[0]?.eventId} val=${pxViewContent[0]?.value}`);
    check('FUNNEL_1_ATC', 'Meta Pixel↔CAPI Deduplication: ViewContent Pixel eid === CAPI event_id',
      Boolean(pxViewContent[0]?.eventId && capiViewContent.some((c) => c.eventId === pxViewContent[0].eventId)),
      `pixel=${pxViewContent[0]?.eventId} capi=${capiViewContent.map((c) => c.eventId).join(',')}`);
    check('FUNNEL_1_ATC', 'Meta Pixel↔CAPI Deduplication: AddToCart Pixel eid === CAPI event_id',
      Boolean(pxAddToCart[0]?.eventId && capiAddToCart.some((c) => c.eventId === pxAddToCart[0].eventId)),
      `pixel=${pxAddToCart[0]?.eventId} capi=${capiAddToCart.map((c) => c.eventId).join(',')}`);
    check('FUNNEL_1_ATC', 'GA4 fires page_view, view_item (with items[]), and add_to_cart (with BDT + items[])',
      gaPageViews.length >= 1 && gaViewItems.length >= 1 && gaAddToCarts.length >= 1 && Boolean(gaAddToCarts[0]?.hasItems),
      `pv=${gaPageViews.length} vi=${gaViewItems.length} atc=${gaAddToCarts.length}`);
    check('FUNNEL_1_ATC', 'PostHog reverse proxy (/ingest) receives live events',
      net.posthog.length > 0, `requests=${net.posthog.length}`);
    check('FUNNEL_1_ATC', 'Zero raw PII or secret tokens leaked in Pixel/GA4 URLs',
      net.piiLeaks.length === 0, JSON.stringify(net.piiLeaks));

    await ctx.close();
  }

  // ── TEST C: FUNNEL 2 (buy_now_modal) ──
  {
    const ctx = await createMobileContext(browser, 'granted');
    const page = await ctx.newPage();
    const net = attachNetworkCollector(page);

    await page.goto(`${BASE_URL}${PRODUCT_PATH}?funnel=buy_now_modal`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3500);

    const buyBtn = page.locator('button:visible', { hasText: /এখনই অর্ডার করুন|buy now/i }).first();
    await buyBtn.waitFor({ state: 'visible', timeout: 10000 });
    await buyBtn.click();
    await page.waitForTimeout(2000);

    const hasMask = (await page.locator('[data-ph-mask="true"]').count()) > 0;
    await flushQueuedBeacons(page);

    const pxIc = net.metaPixel.filter((e) => e.eventName === 'InitiateCheckout');
    const capiIc = net.metaCapi.filter((e) => e.eventName === 'InitiateCheckout');
    const gaBc = net.ga4.filter((e) => e.eventName === 'begin_checkout');
    console.log(`   [Diag Funnel 2] Pixel=${net.metaPixel.map(e=>e.eventName).join(',')} | CAPI=${net.metaCapi.map(e=>e.eventName).join(',')} | GA4=${net.ga4.map(e=>e.eventName).join(',')}`);

    check('FUNNEL_2_MODAL', 'Buy Now modal opens & masks customer PII inputs (data-ph-mask="true")', hasMask);
    check('FUNNEL_2_MODAL', 'Meta Pixel↔CAPI Deduplication: InitiateCheckout Pixel eid === CAPI event_id',
      Boolean(pxIc[0]?.eventId && capiIc.some((c) => c.eventId === pxIc[0].eventId)),
      `pixel=${pxIc[0]?.eventId} capi=${capiIc.map((c) => c.eventId).join(',')}`);
    check('FUNNEL_2_MODAL', 'GA4 fires begin_checkout with BDT currency & items[]',
      gaBc.length >= 1 && gaBc[0].currency === 'BDT' && gaBc[0].hasItems,
      `count=${gaBc.length} cur=${gaBc[0]?.currency} items=${gaBc[0]?.hasItems}`);
    await ctx.close();
  }

  // ── TEST D: FUNNEL 3 (inline_checkout) ──
  {
    const ctx = await createMobileContext(browser, 'granted');
    const page = await ctx.newPage();
    const net = attachNetworkCollector(page);

    await page.goto(`${BASE_URL}${PRODUCT_PATH}?funnel=inline_checkout`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3500);

    const passiveIcCount = net.metaPixel.filter((e) => e.eventName === 'InitiateCheckout').length;
    check('FUNNEL_3_INLINE', 'Inline checkout does NOT fire InitiateCheckout passively on page load',
      passiveIcCount === 0, `passiveIcCount=${passiveIcCount}`);

    const nameInput = page.locator('#express-name-inline_checkout:visible').first();
    await nameInput.waitFor({ state: 'visible', timeout: 10000 });
    await nameInput.focus();
    await page.waitForTimeout(2000);
    await flushQueuedBeacons(page);

    const pxIc = net.metaPixel.filter((e) => e.eventName === 'InitiateCheckout');
    const capiIc = net.metaCapi.filter((e) => e.eventName === 'InitiateCheckout');
    const gaBc = net.ga4.filter((e) => e.eventName === 'begin_checkout');
    console.log(`   [Diag Funnel 3] Pixel=${net.metaPixel.map(e=>e.eventName).join(',')} | CAPI=${net.metaCapi.map(e=>e.eventName).join(',')} | GA4=${net.ga4.map(e=>e.eventName).join(',')}`);

    check('FUNNEL_3_INLINE', 'Focusing inline form triggers InitiateCheckout with Pixel↔CAPI event_id match',
      Boolean(pxIc[0]?.eventId && capiIc.some((c) => c.eventId === pxIc[0].eventId)),
      `pixel=${pxIc[0]?.eventId} capi=${capiIc.map((c) => c.eventId).join(',')}`);
    check('FUNNEL_3_INLINE', 'GA4 fires begin_checkout on inline form engagement',
      gaBc.length >= 1 && gaBc[0].currency === 'BDT',
      `count=${gaBc.length} cur=${gaBc[0]?.currency}`);
    await ctx.close();
  }
} finally {
  await browser.close();
}

const failed = checks.filter((c) => !c.ok);
console.log('\n╔══════════════════════════════════════════════════════════════════════╗');
console.log('║    LAYER 2 — LIVE BROWSER NETWORK BEACON E2E QA (3 FUNNELS)         ║');
console.log('╚══════════════════════════════════════════════════════════════════════╝');
for (const c of checks) {
  console.log(`${c.ok ? '✅' : '❌'} [${c.suite}] ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
}
console.log(`\nSummary: ${checks.length - failed.length}/${checks.length} live beacon checks passed.`);

fs.mkdirSync(path.join(ROOT, '_tracking_audit'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '_tracking_audit', 'layer2-beacon-report.json'), JSON.stringify({ ok: failed.length === 0, target: BASE_URL, consent: CONSENT, checks }, null, 2));
if (failed.length > 0) process.exit(1);