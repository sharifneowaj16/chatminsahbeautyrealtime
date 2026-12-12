import 'server-only';
import prisma from '@/lib/prisma';
import { buildGa4CatalogContents, getGa4ItemId } from '@/lib/tracking/ga4-item-id';
import { classifyStoredOrderTraffic } from '@/lib/tracking/traffic-filter';
import { TRACKING_SCHEMA_VERSION } from '@/lib/tracking/meta-schema';
import { getTrackingFailureLogRetentionMetadata } from '@/lib/tracking/failure-retention';

const getGa4MeasurementId = () => (process.env.GA4_MEASUREMENT_ID ?? process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID ?? process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '').trim();
const getGa4ApiSecret = () => (process.env.GA4_API_SECRET ?? process.env.GOOGLE_ANALYTICS_API_SECRET ?? '').trim();
const GA4_MP_TIMEOUT_MS = Number(process.env.GA4_MP_TIMEOUT_MS ?? 10_000) || 10_000;
const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ??
  process.env.NEXT_PUBLIC_APP_URL ??
  'https://minsahbeauty.cloud';
const GA4_PURCHASE_CLAIM_STALE_MS = 15 * 60 * 1000;

type Ga4PurchaseSource = 'cod_phone_confirmed' | 'online_paid';
type Ga4RefundSource = 'admin_refund' | 'return_completed' | 'manual_retry';

type OrderForGa4 = Awaited<ReturnType<typeof loadOrderForGa4>>;
type OrderForGa4Refund = Awaited<ReturnType<typeof loadOrderForGa4Refund>>;

function decimalToNumber(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value);
  if (value && typeof value === 'object' && 'toString' in value) {
    return Number(value.toString());
  }
  return 0;
}

function toPrismaJson(value: unknown) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function isCodPaymentMethod(paymentMethod?: string | null) {
  const normalized = paymentMethod?.toLowerCase() ?? '';
  return normalized.includes('cod') || normalized.includes('cash');
}

function isCompletedPaymentStatus(paymentStatus?: unknown) {
  return String(paymentStatus ?? '').toUpperCase() === 'COMPLETED';
}

function isOlderThanSevenDays(eventTimeSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  return now - eventTimeSeconds > 7 * 24 * 60 * 60;
}

function isFutureEventTime(eventTimeSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  return eventTimeSeconds > now + 60;
}

function getGaSessionId(gaSessionId?: string | null) {
  if (!gaSessionId) return undefined;
  const parsed = Number(gaSessionId);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function getItemId(item: { productId?: string | null; variantId?: string | null; sku?: string | null; id: string }) {
  return getGa4ItemId(item);
}

type Ga4AttributionOrder = {
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  campaignId?: string | null;
  adsetId?: string | null;
  adId?: string | null;
  placement?: string | null;
  offerVersion?: string | null;
  abVariant?: string | null;
  attributionCouponCode?: string | null;
  couponCode?: string | null;
  freeDeliveryThreshold?: unknown;
  landingOffer?: string | null;
  campaignSourceUrl?: string | null;
};

function capGa4Param(value?: string | null) {
  const s = value?.trim();
  return s ? s.slice(0, 100) : undefined;
}

function cleanGa4ItemName(value?: string | null) {
  const s = value?.trim();
  if (!s) return undefined;
  const parts = s.split(' - ');
  if (parts.length === 2 && parts[0].trim().toLowerCase() === parts[1].trim().toLowerCase()) {
    return parts[0].trim().slice(0, 100);
  }
  return s.slice(0, 100);
}

function resolveGa4MpConsent(trackingConsent?: string | null): {
  ad_user_data: 'GRANTED' | 'DENIED';
  ad_personalization: 'GRANTED' | 'DENIED';
} {
  const normalized = String(trackingConsent ?? '').trim().toLowerCase();
  const state = normalized === 'denied' || normalized === 'withdrawn' ? 'DENIED' : 'GRANTED';
  return { ad_user_data: state, ad_personalization: state };
}

function resolveAuthenticatedGa4UserId(order: {
  userId?: string | null;
  user?: {
    lastLoginAt?: Date | null;
    passwordHash?: string | null;
    emailVerified?: Date | boolean | null;
    phoneVerified?: Date | boolean | null;
  } | null;
}): string | undefined {
  const isAuthenticated = Boolean(
    order.user?.lastLoginAt ||
      order.user?.passwordHash ||
      order.user?.emailVerified ||
      order.user?.phoneVerified
  );
  if (!isAuthenticated) return undefined;
  return capGa4Param(order.userId);
}

function computeGa4PurchaseValue(orderTotal: number, shipping: number, tax: number) {
  const net = Number((orderTotal - shipping - tax).toFixed(2));
  return Math.max(0, net);
}

function buildGa4AttributionParams(order: Ga4AttributionOrder) {
  return {
    ...(capGa4Param(order.utmSource) && { utm_source: capGa4Param(order.utmSource) }),
    ...(capGa4Param(order.utmMedium) && { utm_medium: capGa4Param(order.utmMedium) }),
    ...(capGa4Param(order.utmCampaign) && { utm_campaign: capGa4Param(order.utmCampaign) }),
    ...(capGa4Param(order.utmContent) && { utm_content: capGa4Param(order.utmContent) }),
    ...(capGa4Param(order.utmTerm) && { utm_term: capGa4Param(order.utmTerm) }),
    ...(capGa4Param(order.campaignId) && { campaign_id: capGa4Param(order.campaignId) }),
    ...(capGa4Param(order.adsetId) && { adset_id: capGa4Param(order.adsetId) }),
    ...(capGa4Param(order.adId) && { ad_id: capGa4Param(order.adId) }),
    ...(capGa4Param(order.offerVersion) && { offer_version: capGa4Param(order.offerVersion) }),
    ...(capGa4Param(order.abVariant) && { ab_variant: capGa4Param(order.abVariant) }),
  };
}

async function loadOrderForGa4(orderId: string) {
  return prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: true,
      shippingAddress: { select: { phone: true } },
      items: { include: { product: true, variant: true } },
      payments: {
        where: {
          status: 'COMPLETED',
          signatureVerified: true,
          amountMatched: true,
          currencyMatched: true,
          currency: 'BDT',
        },
        orderBy: { verifiedAt: 'desc' },
        take: 1,
      },
    },
  });
}

async function loadOrderForGa4Refund(orderId: string) {
  return prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: true,
      shippingAddress: { select: { phone: true } },
      items: { include: { product: true, variant: true } },
      payments: {
        where: {
          status: { in: ['COMPLETED', 'REFUNDED'] },
          currency: 'BDT',
        },
        orderBy: { verifiedAt: 'desc' },
      },
      returns: {
        where: { status: 'COMPLETED' },
        include: { items: true },
        orderBy: { updatedAt: 'desc' },
      },
    },
  });
}

async function claimGa4PurchaseSend(orderId: string) {
  const staleBefore = new Date(Date.now() - GA4_PURCHASE_CLAIM_STALE_MS);

  const result = await prisma.order.updateMany({
    where: {
      id: orderId,
      gaPurchaseSent: false,
      OR: [
        { gaPurchaseProcessingAt: null },
        { gaPurchaseProcessingAt: { lt: staleBefore } },
      ],
    },
    data: {
      gaPurchaseProcessingAt: new Date(),
    },
  });

  return result.count === 1;
}

async function releaseGa4PurchaseClaim(orderId: string) {
  await prisma.order.updateMany({
    where: {
      id: orderId,
      gaPurchaseSent: false,
    },
    data: {
      gaPurchaseProcessingAt: null,
    },
  });
}

async function markGa4PurchaseSent(orderId: string) {
  await prisma.order.update({
    where: { id: orderId },
    data: {
      gaPurchaseSent: true,
      gaPurchaseSentAt: new Date(),
      gaPurchaseProcessingAt: null,
    },
  });
}

async function logGa4Failure(params: {
  orderId?: string;
  eventName?: string;
  eventId?: string;
  errorCode?: string;
  errorMessage: string;
  statusCode?: number;
  retryCount?: number;
  finalFailed?: boolean;
  safePayload?: Record<string, unknown>;
  responsePayload?: unknown;
}) {
  const retention = getTrackingFailureLogRetentionMetadata({
    provider: 'GA4',
    statusCode: params.statusCode,
    errorCode: params.errorCode,
    errorMessage: params.errorMessage,
    finalFailed: params.finalFailed ?? false,
  });

  await prisma.metaCapiFailure.create({
    data: {
      orderId: params.orderId,
      eventName: params.eventName ?? 'purchase',
      eventId: params.eventId,
      provider: 'GA4',
      schemaVersion: TRACKING_SCHEMA_VERSION,
      statusCode: params.statusCode,
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
      retryCount: params.retryCount ?? 0,
      finalFailed: params.finalFailed ?? false,
      failureCategory: retention.failureCategory,
      cleanupAfter: retention.cleanupAfter,
      safePayload: toPrismaJson(params.safePayload),
      responsePayload: toPrismaJson(params.responsePayload),
      hasExternalId: Boolean(params.safePayload?.has_ga_client_id),
    },
  });
}

function shouldRetryGa4(status?: number) {
  if (!status) return true;
  if (status === 429) return true;
  if (status >= 500) return true;
  if (status >= 400 && status < 500) return false;
  return false;
}

async function postGa4MeasurementProtocol(url: string, payload: unknown) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GA4_MP_TIMEOUT_MS);

  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildSafePayload(order: NonNullable<OrderForGa4>, source: Ga4PurchaseSource, eventTimeSeconds?: number) {
  return {
    event_name: 'purchase',
    transaction_id: order.id,
    order_id: order.id,
    order_number: capGa4Param(order.orderNumber),
    source,
    event_time: eventTimeSeconds,
    value: decimalToNumber(order.total),
    currency: 'BDT',
    item_count: order.items.reduce((sum, item) => sum + item.quantity, 0),
    attribution_keys: Object.keys(buildGa4AttributionParams(order)).sort(),
    has_ga_client_id: Boolean(order.gaClientId),
    has_ga_session_id: Boolean(order.gaSessionId),
  };
}

export async function sendGa4Purchase(params: {
  orderId: string;
  source: Ga4PurchaseSource;
  retryCount?: number;
  finalAttempt?: boolean;
}) {
  const { orderId, source, retryCount = 0, finalAttempt = false } = params;
  const eventId = `GA4-Purchase-${orderId}`;
  const GA4_MEASUREMENT_ID = getGa4MeasurementId();
  const GA4_API_SECRET = getGa4ApiSecret();

  if (!GA4_MEASUREMENT_ID || !GA4_API_SECRET) {
    await logGa4Failure({
      orderId,
      eventId,
      errorCode: 'GA4_ENV_MISSING',
      errorMessage: 'GA4_MEASUREMENT_ID or GA4_API_SECRET is missing.',
      retryCount,
      finalFailed: true,
      safePayload: { event_name: 'purchase', order_id: orderId, has_ga_client_id: false },
    });
    return { ok: true, skipped: true, reason: 'GA4_ENV_MISSING' };
  }

  const order = await loadOrderForGa4(orderId);
  if (!order) {
    await logGa4Failure({
      orderId,
      eventId,
      errorCode: 'ORDER_NOT_FOUND',
      errorMessage: 'Order not found for GA4 Purchase.',
      retryCount,
      finalFailed: true,
      safePayload: { event_name: 'purchase', order_id: orderId, has_ga_client_id: false },
    });
    return { ok: false, retry: false, reason: 'ORDER_NOT_FOUND' };
  }

  const traffic = classifyStoredOrderTraffic(order);
  if (!traffic.allowed) return { ok: true, skipped: true, reason: traffic.reason };
  if (order.gaPurchaseSent) return { ok: true, skipped: true, reason: 'GA4_PURCHASE_ALREADY_SENT' };
  if (!order.gaClientId) {
    await logGa4Failure({
      orderId,
      eventId,
      errorCode: 'GA_CLIENT_ID_MISSING',
      errorMessage: 'gaClientId missing on order; GA4 Measurement Protocol purchase skipped.',
      retryCount,
      finalFailed: true,
      safePayload: buildSafePayload(order, source),
    });
    return { ok: true, skipped: true, reason: 'GA_CLIENT_ID_MISSING' };
  }

  const orderValue = decimalToNumber(order.total);
  if (!Number.isFinite(orderValue) || orderValue <= 0) {
    await logGa4Failure({
      orderId,
      eventId,
      errorCode: 'INVALID_ORDER_VALUE',
      errorMessage: 'Order total must be greater than 0 for GA4 Purchase.',
      retryCount,
      finalFailed: true,
      safePayload: buildSafePayload(order, source),
    });
    return { ok: false, retry: false, reason: 'INVALID_ORDER_VALUE' };
  }

  let eventDate: Date | null = null;
  if (source === 'cod_phone_confirmed') {
    if (!isCodPaymentMethod(order.paymentMethod)) {
      return { ok: true, skipped: true, reason: 'NOT_COD_ORDER' };
    }
    if (!order.phoneConfirmedAt) {
      await logGa4Failure({
        orderId,
        eventId,
        errorCode: 'PHONE_CONFIRMED_AT_MISSING',
        errorMessage: 'phoneConfirmedAt missing for COD GA4 Purchase.',
        retryCount,
        finalFailed: true,
        safePayload: buildSafePayload(order, source),
      });
      return { ok: false, retry: false, reason: 'PHONE_CONFIRMED_AT_MISSING' };
    }
    eventDate = order.phoneConfirmedAt;
  }

  if (source === 'online_paid') {
    if (isCodPaymentMethod(order.paymentMethod)) {
      return { ok: true, skipped: true, reason: 'COD_ORDER_NOT_ONLINE_PAID' };
    }
    if (!isCompletedPaymentStatus(order.paymentStatus) || !order.paymentPaidAt) {
      return { ok: true, skipped: true, reason: 'PAYMENT_NOT_COMPLETED' };
    }
    if (order.payments.length < 1) {
      await logGa4Failure({
        orderId,
        eventId,
        errorCode: 'VERIFIED_PAYMENT_NOT_FOUND',
        errorMessage: 'Verified Payment row missing for online GA4 Purchase.',
        retryCount,
        finalFailed: true,
        safePayload: buildSafePayload(order, source),
      });
      return { ok: false, retry: false, reason: 'VERIFIED_PAYMENT_NOT_FOUND' };
    }
    const verifiedAmount = decimalToNumber(order.payments[0].amount);
    if (Math.abs(verifiedAmount - orderValue) > 0.01) {
      await logGa4Failure({
        orderId,
        eventId,
        errorCode: 'VERIFIED_PAYMENT_AMOUNT_MISMATCH',
        errorMessage: 'Verified Payment amount does not match order total for GA4 Purchase.',
        retryCount,
        finalFailed: true,
        safePayload: buildSafePayload(order, source),
      });
      return { ok: false, retry: false, reason: 'VERIFIED_PAYMENT_AMOUNT_MISMATCH' };
    }
    eventDate = order.paymentPaidAt;
  }

  if (!eventDate) {
    return { ok: false, retry: false, reason: 'INVALID_GA4_PURCHASE_SOURCE' };
  }

  const eventTimeSeconds = Math.floor(eventDate.getTime() / 1000);
  const safePayload = buildSafePayload(order, source, eventTimeSeconds);

  if (isFutureEventTime(eventTimeSeconds)) {
    await logGa4Failure({
      orderId,
      eventId,
      errorCode: 'EVENT_TIME_IN_FUTURE',
      errorMessage: 'GA4 Purchase event time is in the future.',
      retryCount,
      finalFailed: true,
      safePayload,
    });
    return { ok: false, retry: false, reason: 'EVENT_TIME_IN_FUTURE' };
  }

  if (isOlderThanSevenDays(eventTimeSeconds)) {
    await logGa4Failure({
      orderId,
      eventId,
      errorCode: 'EVENT_TIME_TOO_OLD',
      errorMessage: 'GA4 Purchase event time is older than 7 days; not sent.',
      retryCount,
      finalFailed: true,
      safePayload,
    });
    return { ok: false, retry: false, reason: 'EVENT_TIME_TOO_OLD' };
  }

  const claimed = await claimGa4PurchaseSend(orderId);
  if (!claimed) return { ok: true, skipped: true, reason: 'GA4_PURCHASE_ALREADY_CLAIMED_OR_SENT' };

  const isWithin24hSessionWindow =
    Math.abs(eventDate.getTime() - order.createdAt.getTime()) <= 24 * 60 * 60 * 1000;
  const sessionId = isWithin24hSessionWindow ? getGaSessionId(order.gaSessionId) : undefined;
  const catalogItems = order.items.map((item) => ({
    ...item,
    price: decimalToNumber(item.price),
  }));
  const catalogContents = buildGa4CatalogContents(catalogItems);
  const items = order.items.map((item, index) => {
    const catalogContent = catalogContents[index];
    const canonicalGa4Sku =
      item.variant?.sku?.trim() ||
      item.sku?.trim() ||
      item.product?.sku?.trim() ||
      undefined;

    return {
      item_id: capGa4Param(canonicalGa4Sku ?? getItemId(item)) ?? item.id.slice(0, 100),
      ...(capGa4Param(item.productId) && { product_id: capGa4Param(item.productId) }),
      item_name: cleanGa4ItemName(item.name) ?? "Product",
      price: decimalToNumber(item.price),
      quantity: item.quantity,
      ...(capGa4Param(catalogContent?.item_group_id) && { item_group_id: capGa4Param(catalogContent?.item_group_id) }),
      ...(capGa4Param(catalogContent?.variant_id) && { variant_id: capGa4Param(catalogContent?.variant_id) }),
      ...(capGa4Param(catalogContent?.item_variant) && { item_variant: capGa4Param(catalogContent?.item_variant) }),
      ...(capGa4Param(catalogContent?.shade) && { shade: capGa4Param(catalogContent?.shade) }),
      ...(capGa4Param(catalogContent?.size) && { size: capGa4Param(catalogContent?.size) }),
    };
  });

  const authenticatedUserId = resolveAuthenticatedGa4UserId(order);
  const payload = {
    client_id: order.gaClientId,
    ...(authenticatedUserId ? { user_id: authenticatedUserId } : {}),
    timestamp_micros: Math.max(eventDate.getTime(), Date.now() - 71 * 60 * 60 * 1000) * 1000,
    consent: resolveGa4MpConsent(order.trackingConsent),
    ...(order.customerIp?.trim() ? { ip_override: order.customerIp.trim() } : {}),
    ...(order.customerUa?.trim() ? { user_agent: order.customerUa.trim() } : {}),
    events: [
      {
        name: 'purchase',
        params: {
          transaction_id: order.id,
          event_id: capGa4Param(eventId),
          affiliation: 'Minsah Beauty',
          currency: 'BDT',
          value: computeGa4PurchaseValue(orderValue, decimalToNumber(order.shippingCost), decimalToNumber(order.taxAmount)),
          shipping: decimalToNumber(order.shippingCost),
          tax: decimalToNumber(order.taxAmount),
          coupon: capGa4Param(order.couponCode),
          items,
          engagement_time_msec: 1,
          page_location: `${SITE_URL.replace(/\/$/, '')}/checkout/${source === 'online_paid' ? 'payment-complete' : 'phone-confirmed'}`,
          order_number: capGa4Param(order.orderNumber),
          purchase_source: source,
          ...buildGa4AttributionParams(order),
          ...(sessionId ? { session_id: sessionId } : {}),
        },
      },
    ],
  };

  const url = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(GA4_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(GA4_API_SECRET)}`;

  try {
    const res = await postGa4MeasurementProtocol(url, payload);
    const responseText = await res.text().catch(() => '');
    const responsePayload = responseText ? { body: responseText.slice(0, 500) } : undefined;

    if (res.ok || res.status === 204) {
      await markGa4PurchaseSent(orderId);
      console.log(`[GA4][Purchase] Sent successfully: order ${orderId} (${source})`);
      return { ok: true, retry: false };
    }

    const retry = shouldRetryGa4(res.status);
    await logGa4Failure({
      orderId,
      eventId,
      statusCode: res.status,
      errorCode: `GA4_HTTP_${res.status}`,
      errorMessage: `GA4 Measurement Protocol failed with status ${res.status}`,
      retryCount,
      finalFailed: !retry || finalAttempt,
      safePayload,
      responsePayload,
    });

    if (retry) throw new Error(`Retryable GA4 Measurement Protocol error: ${res.status}`);

    await releaseGa4PurchaseClaim(orderId);
    return { ok: false, retry: false, reason: 'GA4_PERMANENT_FAILURE' };
  } catch (error) {
    await logGa4Failure({
      orderId,
      eventId,
      errorCode: 'NETWORK_OR_RETRYABLE_ERROR',
      errorMessage: error instanceof Error ? error.message : 'Unknown GA4 network/retryable error',
      retryCount,
      finalFailed: finalAttempt,
      safePayload,
    });

    if (finalAttempt) {
      await releaseGa4PurchaseClaim(orderId);
    }

    throw error;
  }
}


function buildGa4RefundSafePayload(
  order: NonNullable<OrderForGa4Refund>,
  source: Ga4RefundSource,
  refundAmount: number,
  itemCount: number,
  eventTimeSeconds?: number
) {
  return {
    event_name: 'refund',
    transaction_id: order.id,
    order_id: order.id,
    order_number: capGa4Param(order.orderNumber),
    source,
    event_time: eventTimeSeconds,
    value: refundAmount,
    currency: 'BDT',
    item_count: itemCount,
    has_ga_client_id: Boolean(order.gaClientId),
    has_ga_session_id: Boolean(order.gaSessionId),
    ga_purchase_sent: Boolean(order.gaPurchaseSent),
    completed_return_count: order.returns.length,
  };
}

function getCompletedReturnRefundAmount(order: NonNullable<OrderForGa4Refund>) {
  return order.returns.reduce((total, returnRequest) => total + decimalToNumber(returnRequest.refundAmount), 0);
}

function hasActualRefundSignal(order: NonNullable<OrderForGa4Refund>) {
  const paymentStatus = String(order.paymentStatus ?? '').toUpperCase();
  const status = String(order.status ?? '').toUpperCase();
  const hasRefundedPayment = order.payments.some((payment) => String(payment.status ?? '').toUpperCase() === 'REFUNDED');

  return (
    paymentStatus === 'REFUNDED' ||
    status === 'REFUNDED' ||
    Boolean(order.refundedAt) ||
    hasRefundedPayment ||
    order.returns.some((returnRequest) => returnRequest.status === 'COMPLETED' && decimalToNumber(returnRequest.refundAmount) > 0)
  );
}

function getGa4RefundEventDate(order: NonNullable<OrderForGa4Refund>) {
  return order.refundedAt ?? order.returns[0]?.updatedAt ?? new Date();
}

function buildRefundItems(order: NonNullable<OrderForGa4Refund>) {
  const returnItems = order.returns.flatMap((returnRequest) => returnRequest.items);
  const catalogItems = order.items.map((item) => ({
    ...item,
    price: decimalToNumber(item.price),
  }));
  const catalogContents = buildGa4CatalogContents(catalogItems);

  if (returnItems.length > 0) {
    const usedOrderItemIndexes = new Set<number>();

    const findMatchingOrderItemIndex = (returnItem: (typeof returnItems)[number]) => {
      const normalizedReturnName = returnItem.name.trim().toLowerCase();
      const returnUnitPrice = decimalToNumber(returnItem.price);

      const matchBy = (predicate: (orderItem: (typeof order.items)[number]) => boolean) => {
        const unusedIdx = order.items.findIndex(
          (orderItem, idx) => !usedOrderItemIndexes.has(idx) && predicate(orderItem)
        );
        if (unusedIdx !== -1) return unusedIdx;
        return order.items.findIndex(predicate);
      };

      if (returnItem.productId) {
        const exactNameIdx = matchBy(
          (o) => o.productId === returnItem.productId && o.name.trim().toLowerCase() === normalizedReturnName
        );
        if (exactNameIdx !== -1) return exactNameIdx;

        const samePriceIdx = matchBy(
          (o) =>
            o.productId === returnItem.productId &&
            Math.abs(decimalToNumber(o.price) - returnUnitPrice) < 0.01
        );
        if (samePriceIdx !== -1) return samePriceIdx;

        const productOnlyIdx = matchBy((o) => o.productId === returnItem.productId);
        if (productOnlyIdx !== -1) return productOnlyIdx;
      }

      return matchBy((o) => o.name.trim().toLowerCase() === normalizedReturnName);
    };

    return returnItems.map((item) => {
      const matchedIndex = findMatchingOrderItemIndex(item);
      if (matchedIndex !== -1) {
        usedOrderItemIndexes.add(matchedIndex);
        const matchedOrderItem = order.items[matchedIndex];
        const catalogContent = catalogContents[matchedIndex];
        const canonicalRefundSku =
          matchedOrderItem.variant?.sku?.trim() ||
          matchedOrderItem.sku?.trim() ||
          matchedOrderItem.product?.sku?.trim() ||
          undefined;
        return {
          item_id: capGa4Param(canonicalRefundSku ?? getItemId(matchedOrderItem)) ?? matchedOrderItem.id.slice(0, 100),
          ...(capGa4Param(matchedOrderItem.productId) && { product_id: capGa4Param(matchedOrderItem.productId) }),
          item_name: cleanGa4ItemName(item.name) ?? cleanGa4ItemName(matchedOrderItem.name) ?? "Product",
          price: decimalToNumber(item.price),
          quantity: item.quantity,
          ...(capGa4Param(catalogContent?.item_group_id) && { item_group_id: capGa4Param(catalogContent?.item_group_id) }),
          ...(capGa4Param(catalogContent?.variant_id) && { variant_id: capGa4Param(catalogContent?.variant_id) }),
          ...(capGa4Param(catalogContent?.item_variant) && { item_variant: capGa4Param(catalogContent?.item_variant) }),
          ...(capGa4Param(catalogContent?.shade) && { shade: capGa4Param(catalogContent?.shade) }),
          ...(capGa4Param(catalogContent?.size) && { size: capGa4Param(catalogContent?.size) }),
        };
      }

      return {
        item_id: item.productId
          ? capGa4Param(getGa4ItemId({ productId: item.productId, variantId: null, sku: null, id: item.id })) ?? item.id.slice(0, 100)
          : item.id.slice(0, 100),
        item_name: cleanGa4ItemName(item.name) ?? "Product",
        price: decimalToNumber(item.price),
        quantity: item.quantity,
      };
    });
  }

  return order.items.map((item, index) => {
    const catalogContent = catalogContents[index];
    const canonicalFullRefundSku =
      item.variant?.sku?.trim() ||
      item.sku?.trim() ||
      item.product?.sku?.trim() ||
      undefined;

    return {
      item_id: capGa4Param(canonicalFullRefundSku ?? getItemId(item)) ?? item.id.slice(0, 100),
      ...(capGa4Param(item.productId) && { product_id: capGa4Param(item.productId) }),
      item_name: cleanGa4ItemName(item.name) ?? "Product",
      price: decimalToNumber(item.price),
      quantity: item.quantity,
      ...(capGa4Param(catalogContent?.item_group_id) && { item_group_id: capGa4Param(catalogContent?.item_group_id) }),
      ...(capGa4Param(catalogContent?.variant_id) && { variant_id: capGa4Param(catalogContent?.variant_id) }),
      ...(capGa4Param(catalogContent?.item_variant) && { item_variant: capGa4Param(catalogContent?.item_variant) }),
      ...(capGa4Param(catalogContent?.shade) && { shade: capGa4Param(catalogContent?.shade) }),
      ...(capGa4Param(catalogContent?.size) && { size: capGa4Param(catalogContent?.size) }),
    };
  });
}

async function markGa4RefundSent(orderId: string) {
  await prisma.order.update({
    where: { id: orderId },
    data: {
      gaRefundSent: true,
      gaRefundSentAt: new Date(),
    },
  });
}

export async function sendGa4Refund(params: {
  orderId: string;
  source: Ga4RefundSource;
  retryCount?: number;
  finalAttempt?: boolean;
}) {
  const { orderId, source, retryCount = 0, finalAttempt = false } = params;
  const eventId = `GA4-Refund-${orderId}`;
  const GA4_MEASUREMENT_ID = getGa4MeasurementId();
  const GA4_API_SECRET = getGa4ApiSecret();

  if (!GA4_MEASUREMENT_ID || !GA4_API_SECRET) {
    await logGa4Failure({
      orderId,
      eventName: 'refund',
      eventId,
      errorCode: 'GA4_ENV_MISSING',
      errorMessage: 'GA4_MEASUREMENT_ID or GA4_API_SECRET is missing.',
      retryCount,
      finalFailed: true,
      safePayload: { event_name: 'refund', order_id: orderId, has_ga_client_id: false },
    });
    return { ok: true, skipped: true, reason: 'GA4_ENV_MISSING' };
  }

  const order = await loadOrderForGa4Refund(orderId);
  if (!order) {
    await logGa4Failure({
      orderId,
      eventName: 'refund',
      eventId,
      errorCode: 'ORDER_NOT_FOUND',
      errorMessage: 'Order not found for GA4 Refund.',
      retryCount,
      finalFailed: true,
      safePayload: { event_name: 'refund', order_id: orderId, has_ga_client_id: false },
    });
    return { ok: false, retry: false, reason: 'ORDER_NOT_FOUND' };
  }

  const traffic = classifyStoredOrderTraffic(order);
  if (!traffic.allowed) return { ok: true, skipped: true, reason: traffic.reason };
  if (order.gaRefundSent) return { ok: true, skipped: true, reason: 'GA4_REFUND_ALREADY_SENT' };
  if (!order.gaPurchaseSent) return { ok: true, skipped: true, reason: 'GA4_PURCHASE_NOT_SENT' };
  if (!order.gaClientId) {
    await logGa4Failure({
      orderId,
      eventName: 'refund',
      eventId,
      errorCode: 'GA_CLIENT_ID_MISSING',
      errorMessage: 'gaClientId missing on order; GA4 Measurement Protocol refund skipped.',
      retryCount,
      finalFailed: true,
      safePayload: buildGa4RefundSafePayload(order, source, 0, 0),
    });
    return { ok: true, skipped: true, reason: 'GA_CLIENT_ID_MISSING' };
  }
  if (!hasActualRefundSignal(order)) return { ok: true, skipped: true, reason: 'NO_ACTUAL_REFUND_SIGNAL' };

  const completedReturnRefundAmount = getCompletedReturnRefundAmount(order);
  const orderValue = decimalToNumber(order.total);
  const orderShipping = decimalToNumber(order.shippingCost);
  const orderTax = decimalToNumber(order.taxAmount);
  // Match GA4 purchase.value basis (merchandise net excluding shipping/tax) on full refunds to prevent negative revenue drift
  const netMerchandiseOrderValue = computeGa4PurchaseValue(orderValue, orderShipping, orderTax);
  const isPartialReturnRefund = completedReturnRefundAmount > 0 && completedReturnRefundAmount < orderValue;
  const refundAmount = isPartialReturnRefund
    ? Number(Math.min(completedReturnRefundAmount, netMerchandiseOrderValue).toFixed(2))
    : netMerchandiseOrderValue;

  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    await logGa4Failure({
      orderId,
      eventName: 'refund',
      eventId,
      errorCode: 'INVALID_REFUND_VALUE',
      errorMessage: 'Refund value must be greater than 0 for GA4 Refund.',
      retryCount,
      finalFailed: true,
      safePayload: buildGa4RefundSafePayload(order, source, refundAmount, 0),
    });
    return { ok: false, retry: false, reason: 'INVALID_REFUND_VALUE' };
  }

  const eventDate = getGa4RefundEventDate(order);
  const eventTimeSeconds = Math.floor(eventDate.getTime() / 1000);
  const items = buildRefundItems(order);
  const safePayload = buildGa4RefundSafePayload(order, source, refundAmount, items.reduce((sum, item) => sum + item.quantity, 0), eventTimeSeconds);

  if (isFutureEventTime(eventTimeSeconds)) {
    await logGa4Failure({
      orderId,
      eventName: 'refund',
      eventId,
      errorCode: 'EVENT_TIME_IN_FUTURE',
      errorMessage: 'GA4 Refund event time is in the future.',
      retryCount,
      finalFailed: true,
      safePayload,
    });
    return { ok: false, retry: false, reason: 'EVENT_TIME_IN_FUTURE' };
  }

  const isRefundWithin24hSession =
    Math.abs(eventDate.getTime() - order.createdAt.getTime()) <= 24 * 60 * 60 * 1000;
  const sessionId = isRefundWithin24hSession ? getGaSessionId(order.gaSessionId) : undefined;
  const authenticatedRefundUserId = resolveAuthenticatedGa4UserId(order);
  const payload = {
    client_id: order.gaClientId,
    ...(authenticatedRefundUserId ? { user_id: authenticatedRefundUserId } : {}),
    timestamp_micros: Math.max(eventDate.getTime(), Date.now() - 71 * 60 * 60 * 1000) * 1000,
    consent: resolveGa4MpConsent(order.trackingConsent),
    ...(order.customerIp?.trim() ? { ip_override: order.customerIp.trim() } : {}),
    ...(order.customerUa?.trim() ? { user_agent: order.customerUa.trim() } : {}),
    events: [
      {
        name: 'refund',
        params: {
          transaction_id: order.id,
          event_id: capGa4Param(eventId),
          affiliation: 'Minsah Beauty',
          currency: 'BDT',
          value: refundAmount,
          ...(!isPartialReturnRefund && orderShipping > 0 ? { shipping: orderShipping } : {}),
          ...(!isPartialReturnRefund && orderTax > 0 ? { tax: orderTax } : {}),
          items,
          engagement_time_msec: 1,
          page_location: `${SITE_URL.replace(/\/$/, '')}/checkout/order-refunded`,
          order_number: capGa4Param(order.orderNumber),
          refund_source: source,
          ...(sessionId ? { session_id: sessionId } : {}),
        },
      },
    ],
  };

  const url = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(GA4_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(GA4_API_SECRET)}`;

  try {
    const res = await postGa4MeasurementProtocol(url, payload);
    const responseText = await res.text().catch(() => '');
    const responsePayload = responseText ? { body: responseText.slice(0, 500) } : undefined;

    if (res.ok || res.status === 204) {
      await markGa4RefundSent(orderId);
      console.log(`[GA4][Refund] Sent successfully: order ${orderId} (${source})`);
      return { ok: true, retry: false };
    }

    const retry = shouldRetryGa4(res.status);
    await logGa4Failure({
      orderId,
      eventName: 'refund',
      eventId,
      statusCode: res.status,
      errorCode: `GA4_HTTP_${res.status}`,
      errorMessage: `GA4 Measurement Protocol refund failed with status ${res.status}`,
      retryCount,
      finalFailed: !retry || finalAttempt,
      safePayload,
      responsePayload,
    });

    if (retry) throw new Error(`Retryable GA4 refund Measurement Protocol error: ${res.status}`);
    return { ok: false, retry: false, reason: 'GA4_REFUND_PERMANENT_FAILURE' };
  } catch (error) {
    await logGa4Failure({
      orderId,
      eventName: 'refund',
      eventId,
      errorCode: 'NETWORK_OR_RETRYABLE_ERROR',
      errorMessage: error instanceof Error ? error.message : 'Unknown GA4 refund network/retryable error',
      retryCount,
      finalFailed: finalAttempt,
      safePayload,
    });

    throw error;
  }
}
