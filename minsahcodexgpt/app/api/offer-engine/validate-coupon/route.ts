import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { checkRateLimit } from '@/lib/cache/redis';
import { getTrustedClientIp } from '@/lib/security/client-ip';
import { getUniversalOfferEngineServerConfig } from '@/lib/commerce/offer-engine/server';
import {
  CouponValidationError,
  validateCouponForOrder,
} from '@/lib/coupon-validation';
import type { PromoDiscountType, PromoRule } from '@/lib/commerce/offer-engine/types';

export const dynamic = 'force-dynamic';

interface ValidateCouponItemInput {
  id?: string;
  price?: number;
  quantity?: number;
  pricingSource?: string | null;
  isBundle?: boolean | null;
  bundleId?: string | null;
}

interface ValidateCouponRequestBody {
  code?: unknown;
  items?: ValidateCouponItemInput[];
  subtotal?: unknown;
  destinationCity?: unknown;
  phoneNumber?: unknown;
}

function normalizeRuleType(rawType: string | null | undefined, code: string, value: number): PromoDiscountType {
  const upper = String(rawType ?? '').trim().toUpperCase();
  if (upper === 'FREE_SHIPPING' || (code === 'FREESHIP' && value <= 0)) {
    return 'free_shipping';
  }
  if (upper === 'PERCENTAGE') {
    return 'percentage';
  }
  return 'flat';
}

function toSafeNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, value) : 0;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
  if (value && typeof value === 'object' && 'toString' in value) {
    const parsed = Number.parseFloat(String(value));
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
  return 0;
}

// POST /api/offer-engine/validate-coupon
// Rate-limited single-code server validation — never enumerates or leaks other coupons.
export async function POST(request: NextRequest) {
  try {
    const ip = getTrustedClientIp(request);
    const rateLimit = await checkRateLimit(`offer-coupon-validate:ip:${ip}`, 20, 60);
    if (!rateLimit.allowed) {
      const retryAfter = Math.max(1, Math.ceil(rateLimit.resetIn));
      return NextResponse.json(
        {
          valid: false,
          code: 'COUPON_RATE_LIMITED',
          error: 'Too many coupon attempts. Please wait a minute and try again.',
          retryAfter,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(retryAfter) },
        },
      );
    }

    const body = (await request.json().catch(() => null)) as ValidateCouponRequestBody | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { valid: false, code: 'INVALID_REQUEST', error: 'Invalid request body' },
        { status: 400 },
      );
    }

    const rawCode = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (!rawCode || rawCode.length < 2 || rawCode.length > 64) {
      return NextResponse.json(
        { valid: false, code: 'COUPON_INVALID', error: 'Please enter a valid promo code' },
        { status: 400 },
      );
    }

    const items = Array.isArray(body.items) ? body.items : [];
    let regularSubtotal = 0;
    let bundleSubtotal = 0;
    let flashDealSubtotal = 0;

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const unitPrice = toSafeNumber(item.price);
      const qty = Math.max(1, Math.trunc(toSafeNumber(item.quantity) || 1));
      const lineTotal = unitPrice * qty;
      const isFlashDeal = item.pricingSource === 'FLASH_DEAL';
      const isBundle =
        !isFlashDeal &&
        Boolean(
          item.isBundle ||
            item.pricingSource === 'BUNDLE' ||
            (typeof item.bundleId === 'string' && item.bundleId.length > 0) ||
            (typeof item.id === 'string' && item.id.startsWith('bundle-')),
        );

      if (isFlashDeal) {
        flashDealSubtotal += lineTotal;
      } else if (isBundle) {
        bundleSubtotal += lineTotal;
      } else {
        regularSubtotal += lineTotal;
      }
    }

    const itemsSubtotal = Number((regularSubtotal + bundleSubtotal + flashDealSubtotal).toFixed(2));
    const bodySubtotal = toSafeNumber(body.subtotal);
    const resolvedSubtotal = items.length > 0 ? itemsSubtotal : bodySubtotal;
    const eligibleSubtotal = items.length > 0 ? regularSubtotal : resolvedSubtotal;

    const authenticatedUserId = await getAuthenticatedUserId(request);
    const phoneNumber =
      typeof body.phoneNumber === 'string' && body.phoneNumber.trim()
        ? body.phoneNumber.trim()
        : null;

    const validated = await validateCouponForOrder({
      prisma,
      userId: authenticatedUserId ?? '',
      couponCode: rawCode,
      subtotal: resolvedSubtotal,
      eligibleSubtotal,
      bundleSubtotal,
      shippingCost: 0,
      phoneNumber,
    });

    const [offerConfig, dbCoupon] = await Promise.all([
      getUniversalOfferEngineServerConfig(),
      prisma.coupon.findUnique({
        where: { code: rawCode },
        select: {
          code: true,
          type: true,
          value: true,
          description: true,
          minPurchase: true,
          maxDiscount: true,
          startDate: true,
          endDate: true,
          isActive: true,
        },
      }),
    ]);

    const matchedRule = offerConfig.coupons.find(
      (c) => c && c.code && String(c.code).trim().toUpperCase() === rawCode,
    );

    const ruleValue = matchedRule
      ? toSafeNumber(matchedRule.value)
      : toSafeNumber(dbCoupon?.value);
    const normalizedType = normalizeRuleType(
      matchedRule?.type ?? validated.type ?? dbCoupon?.type,
      rawCode,
      ruleValue,
    );

    const safeCouponRule: PromoRule = {
      code: rawCode,
      type: normalizedType,
      value: ruleValue,
      description:
        matchedRule?.description ||
        dbCoupon?.description ||
        (normalizedType === 'free_shipping'
          ? 'Free shipping on eligible orders'
          : normalizedType === 'percentage'
            ? `${ruleValue}% off eligible items`
            : `\u09F3${ruleValue} off eligible items`),
      minSubtotal:
        matchedRule?.minSubtotal ??
        (dbCoupon?.minPurchase ? toSafeNumber(dbCoupon.minPurchase) : undefined),
      maxDiscount:
        matchedRule?.maxDiscount ??
        (dbCoupon?.maxDiscount ? toSafeNumber(dbCoupon.maxDiscount) : undefined),
      allowOnBundles: Boolean(matchedRule?.allowOnBundles),
      isActive: true,
      startDate: matchedRule?.startDate ?? dbCoupon?.startDate?.toISOString() ?? null,
      endDate: matchedRule?.endDate ?? dbCoupon?.endDate?.toISOString() ?? null,
      badgeText: matchedRule?.badgeText,
      bannerText: matchedRule?.bannerText,
    };

    const isFreeShipping = normalizedType === 'free_shipping' || validated.type === 'FREE_SHIPPING';

    return NextResponse.json({
      valid: true,
      coupon: safeCouponRule,
      discountAmount: validated.discountAmount,
      isFreeShipping,
    });
  } catch (error) {
    if (error instanceof CouponValidationError) {
      return NextResponse.json(
        {
          valid: false,
          code: error.code,
          error: error.message,
        },
        { status: error.status },
      );
    }

    console.error('[POST /api/offer-engine/validate-coupon] Error:', error);
    return NextResponse.json(
      {
        valid: false,
        code: 'COUPON_VALIDATION_FAILED',
        error: 'Unable to validate promo code right now. Please try again.',
      },
      { status: 500 },
    );
  }
}
