import 'server-only';
import prisma from '@/lib/prisma';
import { classifyStoredOrderTraffic } from '@/lib/tracking/traffic-filter';
import {
  buildDeterministicPostHogUuid,
  captureServerPostHogEvent,
  flushPostHogServer,
  getPostHogServer,
} from '@/lib/tracking/posthog-server';

export type PostHogOrderLifecycleEvent =
  | 'order_created'
  | 'order_confirmed'
  | 'order_delivered'
  | 'order_cancelled'
  | 'order_refunded';

function toNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === 'object' && 'toString' in value) {
    const parsed = Number(value.toString());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isCodPayment(method?: string | null): boolean {
  const normalized = (method ?? '').toLowerCase();
  return normalized.includes('cod') || normalized.includes('cash');
}

function resolvePostHogCheckoutFlow(abVariant?: string | null, source?: string | null): string {
  const candidates = [abVariant, source]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .flatMap((v) => v.split('|').map((part) => part.trim().toLowerCase()));
  for (const token of candidates) {
    if (
      token === 'inline_checkout' ||
      token === 'buy_now_modal' ||
      token === 'add_to_cart' ||
      token === 'universal_checkout' ||
      token === 'buy_now_checkout'
    ) {
      return token;
    }
  }
  return 'unknown';
}

function resolvePostHogFunnelVariant(
  abVariant?: string | null,
  resolvedCheckoutFlow?: string | null
): 'add_to_cart' | 'buy_now_modal' | 'inline_checkout' | undefined {
  const tokens = (abVariant ?? '')
    .split('|')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  for (const token of tokens) {
    if (token.startsWith('ph_funnel:')) {
      const variant = token.slice('ph_funnel:'.length);
      if (
        variant === 'add_to_cart' ||
        variant === 'buy_now_modal' ||
        variant === 'inline_checkout'
      ) {
        return variant;
      }
    }
  }

  if (
    resolvedCheckoutFlow === 'add_to_cart' ||
    resolvedCheckoutFlow === 'buy_now_modal' ||
    resolvedCheckoutFlow === 'inline_checkout'
  ) {
    return resolvedCheckoutFlow;
  }

  return undefined;
}

export async function captureOrderLifecycleToPostHog(params: {
  orderId: string;
  event: PostHogOrderLifecycleEvent;
  source: string;
  customRefundAmount?: number;
  dedupSuffix?: string;
}) {
  if (!getPostHogServer()) return { ok: true, skipped: true, reason: 'POSTHOG_DISABLED' };

  try {
    const order = await prisma.order.findUnique({
      where: { id: params.orderId },
      select: {
        id: true,
        orderNumber: true,
        userId: true,
        status: true,
        paymentStatus: true,
        paymentMethod: true,
        subtotal: true,
        shippingCost: true,
        courierDeliveryCharge: true,
        deliveryDiscountAmount: true,
        discountAmount: true,
        taxAmount: true,
        total: true,
        couponCode: true,
        createdAt: true,
        paidAt: true,
        phoneConfirmedAt: true,
        paymentPaidAt: true,
        deliveredAt: true,
        cancelledAt: true,
        refundedAt: true,
        isTest: true,
        trackingConsent: true,
        trackingConsentVersion: true,
        nonEssentialTrackingAllowed: true,
        trackingFilteredReason: true,
        customerIp: true,
        customerUa: true,
        fbp: true,
        fbc: true,
        externalId: true,
        anonymousVisitorId: true,
        posthogDistinctId: true,
        posthogSessionId: true,
        utmSource: true,
        utmMedium: true,
        utmCampaign: true,
        utmContent: true,
        utmTerm: true,
        campaignId: true,
        adsetId: true,
        adId: true,
        placement: true,
        offerVersion: true,
        abVariant: true,
        firstLandingPath: true,
        user: {
          select: {
            email: true,
            phone: true,
            lastLoginAt: true,
            passwordHash: true,
            emailVerified: true,
            phoneVerified: true,
          },
        },
        paymentRefunds: {
          where: { status: 'COMPLETED' },
          select: { id: true, amount: true, returnId: true },
        },
        returns: {
          where: { status: 'COMPLETED' },
          select: { id: true, refundAmount: true },
        },
        shippingAddress: { select: { phone: true, city: true } },
        items: {
          select: {
            productId: true,
            sku: true,
            name: true,
            quantity: true,
            price: true,
            total: true,
            product: {
              select: {
                costPrice: true,
                lastCostPrice: true,
              },
            },
          },
        },
      },
    });

    if (!order) return { ok: false, skipped: true, reason: 'ORDER_NOT_FOUND' };

    const traffic = classifyStoredOrderTraffic(order);
    if (!traffic.allowed) {
      return { ok: true, skipped: true, reason: traffic.reason };
    }

    const isAuthenticatedUser = Boolean(
      order.user?.lastLoginAt ||
      order.user?.passwordHash ||
      order.user?.emailVerified ||
      order.user?.phoneVerified
    );
    const browserDistinctId = order.posthogDistinctId?.trim();
    const authUserDistinctId = isAuthenticatedUser ? order.userId?.trim() : undefined;
    // Strict identified_only policy: ONLY authenticated users create/update billable Person Profiles.
    // Guest orders still stitch funnels/experiments via browserDistinctId with $process_person_profile: false.
    const shouldProcessPersonProfile = Boolean(authUserDistinctId);
    const hasVerifiedPostHogIdentity = Boolean(browserDistinctId || authUserDistinctId);
    const distinctId =
      browserDistinctId ||
      authUserDistinctId ||
      order.externalId?.trim() ||
      (order.anonymousVisitorId?.trim() ? `visitor:${order.anonymousVisitorId.trim()}` : `order:${order.id}`);

    const completedPaymentRefunds = order.paymentRefunds ?? [];
    const completedReturns = order.returns ?? [];
    const refundedReturnIds = new Set(
      completedPaymentRefunds
        .map((r) => r.returnId)
        .filter((id): id is string => Boolean(id))
    );
    const completedPaymentRefundTotal = roundMoney(
      completedPaymentRefunds.reduce((sum, r) => sum + toNumber(r.amount), 0)
    );
    const unlinkedCompletedReturnTotal = roundMoney(
      completedReturns
        .filter((r) => !refundedReturnIds.has(r.id))
        .reduce((sum, r) => sum + toNumber(r.refundAmount), 0)
    );
    const alreadyAccountedRefundTotal = roundMoney(
      completedPaymentRefundTotal + unlinkedCompletedReturnTotal
    );

    if (params.event === 'order_refunded') {
      if (!params.dedupSuffix && (completedPaymentRefunds.length > 0 || completedReturns.length > 0)) {
        return { ok: true, skipped: true, reason: 'ALREADY_REFUNDED_VIA_RECORD' };
      }
      if (params.dedupSuffix?.startsWith('return-')) {
        const returnId = params.dedupSuffix.slice('return-'.length);
        if (refundedReturnIds.has(returnId)) {
          return { ok: true, skipped: true, reason: 'ALREADY_REFUNDED_VIA_PAYMENT_REFUND' };
        }
      }
      if (params.dedupSuffix?.startsWith('refund-')) {
        const refundId = params.dedupSuffix.slice('refund-'.length);
        const matchingRefund = completedPaymentRefunds.find((r) => r.id === refundId);
        if (
          matchingRefund?.returnId &&
          completedReturns.some((ret) => ret.id === matchingRefund.returnId)
        ) {
          return { ok: true, skipped: true, reason: 'ALREADY_REFUNDED_VIA_RETURN' };
        }
      }
    }

    const grossRevenue = roundMoney(toNumber(order.total));
    const subtotal = roundMoney(toNumber(order.subtotal));
    const shippingCost = roundMoney(toNumber(order.shippingCost));
    const discountAmount = roundMoney(toNumber(order.discountAmount));
    const courierActualCost =
      order.courierDeliveryCharge != null
        ? roundMoney(toNumber(order.courierDeliveryCharge))
        : shippingCost;
    const deliveryDeficit = roundMoney(Math.max(0, courierActualCost - shippingCost));

    let totalCogs = 0;
    let cogsKnownForAllItems = order.items.length > 0;
    for (const item of order.items) {
      const rawCost =
        item.product?.lastCostPrice != null
          ? toNumber(item.product.lastCostPrice)
          : item.product?.costPrice != null
            ? toNumber(item.product.costPrice)
            : null;
      if (rawCost !== null && rawCost > 0) {
        totalCogs += rawCost * item.quantity;
      } else {
        cogsKnownForAllItems = false;
      }
    }
    totalCogs = roundMoney(totalCogs);

    const grossProfit = cogsKnownForAllItems ? roundMoney(grossRevenue - totalCogs) : undefined;
    const netProfit = cogsKnownForAllItems
      ? roundMoney(grossRevenue - totalCogs - deliveryDeficit - discountAmount)
      : undefined;

    const eventValue =
      params.event === 'order_refunded' &&
      typeof params.customRefundAmount === 'number' &&
      params.customRefundAmount > 0
        ? roundMoney(params.customRefundAmount)
        : grossRevenue;

    // Marketing Analytics requires utm_source + utm_campaign on conversion events
    const utmSource = order.utmSource?.trim() || (order.fbc ? 'facebook' : undefined);
    const utmMedium = order.utmMedium?.trim() || (order.fbc ? 'paid_social' : undefined);
    const utmCampaign = order.utmCampaign?.trim() || order.campaignId?.trim() || undefined;
    const utmContent = order.utmContent?.trim() || order.adId?.trim() || undefined;
    const utmTerm = order.utmTerm?.trim() || order.adsetId?.trim() || undefined;

    const eventTimestamp =
      params.event === 'order_confirmed'
        ? order.phoneConfirmedAt ?? order.paymentPaidAt ?? new Date()
        : params.event === 'order_delivered'
          ? order.deliveredAt ?? new Date()
          : params.event === 'order_cancelled'
            ? order.cancelledAt ?? new Date()
            : params.event === 'order_refunded'
              ? order.refundedAt ?? new Date()
              : order.createdAt;

    const dedupSeed = `minsah:${params.event}:${order.id}${params.dedupSuffix ? `:${params.dedupSuffix}` : ''}`;

    const resolvedCheckoutFlow = resolvePostHogCheckoutFlow(order.abVariant, params.source);
    const resolvedFunnelVariant = resolvePostHogFunnelVariant(order.abVariant, resolvedCheckoutFlow);
    const withinSessionWindow =
      Math.abs(eventTimestamp.getTime() - order.createdAt.getTime()) <= 30 * 60 * 1000;
    const attachSessionId =
      Boolean(order.posthogSessionId) &&
      (params.event === 'order_created' || (params.event === 'order_confirmed' && withinSessionWindow));

    const hadRealizedRevenue = Boolean(
      order.phoneConfirmedAt || order.paymentPaidAt || order.paidAt
    );
    let revenueDelta: number | undefined;
    if (params.event === 'order_confirmed') {
      revenueDelta = eventValue;
    } else if (params.event === 'order_refunded') {
      if (hadRealizedRevenue && !order.cancelledAt && eventValue > 0) {
        revenueDelta = -eventValue;
      }
    } else if (params.event === 'order_cancelled') {
      const remainingReversible = roundMoney(
        Math.max(0, grossRevenue - alreadyAccountedRefundTotal)
      );
      if (hadRealizedRevenue && !order.refundedAt && remainingReversible > 0) {
        revenueDelta = -remainingReversible;
      }
    }

    captureServerPostHogEvent({
      distinctId,
      event: params.event,
      uuid: buildDeterministicPostHogUuid(dedupSeed),
      timestamp: eventTimestamp,
      properties: {
        // Strict identified_only: only authenticated accounts promote Person Profiles (prevents 4x guest billing)
        $process_person_profile: shouldProcessPersonProfile,
        ...(!hasVerifiedPostHogIdentity ? { posthog_identity_fallback: true } : {}),
        ...(attachSessionId && order.posthogSessionId
          ? { $session_id: order.posthogSessionId }
          : {}),
        ...(order.posthogSessionId ? { posthog_session_id: order.posthogSessionId } : {}),
        ...(order.firstLandingPath ? { $pathname: order.firstLandingPath } : {}),
        order_id: order.id,
        order_number: order.orderNumber,
        checkout_flow: resolvedCheckoutFlow,
        ...(resolvedFunnelVariant
          ? {
              funnel_variant: resolvedFunnelVariant,
              '$feature/checkout-funnel-mode': resolvedFunnelVariant,
            }
          : {}),
        lifecycle_source: params.source,
        product_ids: order.items.map((i) => i.productId).filter(Boolean).slice(0, 20),
        payment_method: order.paymentMethod || 'cod',
        is_cod: isCodPayment(order.paymentMethod),
        currency: 'BDT',
        value: eventValue,
        ...(revenueDelta !== undefined ? { revenue: revenueDelta } : {}),
        gross_revenue: grossRevenue,
        subtotal,
        shipping_cost: shippingCost,
        courier_actual_cost: courierActualCost,
        delivery_deficit: deliveryDeficit,
        discount_amount: discountAmount,
        ...(cogsKnownForAllItems
          ? {
              cogs: totalCogs,
              gross_profit: grossProfit,
              net_profit: netProfit,
              net_margin_pct: grossRevenue > 0 && netProfit !== undefined ? roundMoney((netProfit / grossRevenue) * 100) : 0,
            }
          : {}),
        cogs_complete: cogsKnownForAllItems,
        item_count: order.items.reduce((sum, i) => sum + i.quantity, 0),
        item_skus: order.items.map((i) => i.sku).filter(Boolean).slice(0, 20),
        ...(order.couponCode ? { coupon_code: order.couponCode } : {}),
        ...(order.shippingAddress?.city ? { delivery_city: order.shippingAddress.city } : {}),
        ...(utmSource ? { utm_source: utmSource } : {}),
        ...(utmMedium ? { utm_medium: utmMedium } : {}),
        ...(utmCampaign ? { utm_campaign: utmCampaign } : {}),
        ...(utmContent ? { utm_content: utmContent } : {}),
        ...(utmTerm ? { utm_term: utmTerm } : {}),
        ...(order.campaignId ? { campaign_id: order.campaignId } : {}),
        ...(order.adsetId ? { adset_id: order.adsetId } : {}),
        ...(order.adId ? { ad_id: order.adId } : {}),
        ...(order.placement ? { placement: order.placement } : {}),
        ...(order.offerVersion ? { offer_version: order.offerVersion } : {}),
        ...(order.abVariant ? { ab_variant: order.abVariant } : {}),
        has_fbp: Boolean(order.fbp),
        has_fbc: Boolean(order.fbc),
      },
    });

    await flushPostHogServer();
    return { ok: true };
  } catch (err) {
    console.warn('[PostHogOrderEvents] Failed:', err instanceof Error ? err.message : err);
    return { ok: false };
  }
}
