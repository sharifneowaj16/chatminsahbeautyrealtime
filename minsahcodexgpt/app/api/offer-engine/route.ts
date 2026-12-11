import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { DELIVERY_CONFIG, DEFAULT_PUBLIC_BUNDLE_CONFIG } from '@/lib/commerce/offer-engine';
import type { BundleConfig } from '@/lib/commerce/offer-engine/types';
import { UNIVERSAL_OFFER_CONFIG_KEY } from '@/app/api/admin/offer-engine/route';
import { getDeliveryMessageConfig } from '@/lib/delivery-message/config';

export const dynamic = 'force-dynamic';

type PublicBundleConfig = Omit<BundleConfig, 'estimatedCostRatio'>;

/**
 * Explicit public allowlist for bundle settings.
 * Security: NEVER expose internal margin/cost fields such as estimatedCostRatio publicly.
 */
function toPublicBundleConfig(raw?: Partial<BundleConfig> | null): PublicBundleConfig {
  const twoStep = Number(raw?.twoStepDiscountPercent);
  const threeStep = Number(raw?.threeStepDiscountPercent);
  const fourStep = Number(raw?.fourStepDiscountPercent);

  return {
    enabled: raw?.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_PUBLIC_BUNDLE_CONFIG.enabled,
    twoStepDiscountPercent:
      Number.isFinite(twoStep) && twoStep >= 0
        ? twoStep
        : DEFAULT_PUBLIC_BUNDLE_CONFIG.twoStepDiscountPercent,
    threeStepDiscountPercent:
      Number.isFinite(threeStep) && threeStep >= 0
        ? threeStep
        : DEFAULT_PUBLIC_BUNDLE_CONFIG.threeStepDiscountPercent,
    fourStepDiscountPercent:
      Number.isFinite(fourStep) && fourStep >= 0
        ? fourStep
        : DEFAULT_PUBLIC_BUNDLE_CONFIG.fourStepDiscountPercent,
    inheritFreeDelivery:
      raw?.inheritFreeDelivery !== undefined
        ? Boolean(raw.inheritFreeDelivery)
        : (DEFAULT_PUBLIC_BUNDLE_CONFIG.inheritFreeDelivery ?? true),
  };
}

// GET /api/offer-engine - Public runtime configuration for Storefront
// Security:
// - Never expose active coupon lists publicly (validated one-by-one via POST /api/offer-engine/validate-coupon).
// - Never expose internal cost/margin config (estimatedCostRatio).
export async function GET() {
  try {
    const record = await prisma.siteConfig.findUnique({
      where: { key: UNIVERSAL_OFFER_CONFIG_KEY },
    });

    const defaultDelivery = {
      nationwideThreshold: DELIVERY_CONFIG.NATIONWIDE_THRESHOLD,
      dhakaThreshold: DELIVERY_CONFIG.DHAKA_METRO_THRESHOLD,
      outsideDhakaSubsidizedThreshold: DELIVERY_CONFIG.OUTSIDE_DHAKA_SUBSIDIZED_THRESHOLD,
      outsideDhakaSubsidizedFee: DELIVERY_CONFIG.OUTSIDE_DHAKA_SUBSIDIZED_FEE,
      fallbackDhakaFee: DELIVERY_CONFIG.FALLBACK_DHAKA_FEE,
      fallbackOutsideDhakaFee: DELIVERY_CONFIG.FALLBACK_OUTSIDE_DHAKA_FEE,
    };

    let topBarConfig = null;
    try {
      topBarConfig = await getDeliveryMessageConfig();
    } catch {
      // Non-fatal
    }

    if (record?.value && typeof record.value === 'object') {
      const config = record.value as Record<string, any>;
      return NextResponse.json({
        success: true,
        couponsEnabled: config.couponsEnabled !== false,
        freeDelivery: {
          ...defaultDelivery,
          ...(config.freeDelivery || {}),
        },
        bundles: toPublicBundleConfig(config.bundles),
        antiConflict: config.antiConflict || {
          strictAntiStacking: true,
          maxCartDiscountCap: 0,
        },
        topBar: topBarConfig,
      });
    }

    // Default fallback
    return NextResponse.json({
      success: true,
      couponsEnabled: true,
      freeDelivery: defaultDelivery,
      bundles: toPublicBundleConfig(null),
      antiConflict: {
        strictAntiStacking: true,
        maxCartDiscountCap: 0,
      },
      topBar: topBarConfig,
    });
  } catch (error) {
    console.error('Error fetching public offer engine rules:', error);
    return NextResponse.json({
      success: true,
      couponsEnabled: true,
      freeDelivery: {
        nationwideThreshold: DELIVERY_CONFIG.NATIONWIDE_THRESHOLD,
        dhakaThreshold: DELIVERY_CONFIG.DHAKA_METRO_THRESHOLD,
        outsideDhakaSubsidizedThreshold: DELIVERY_CONFIG.OUTSIDE_DHAKA_SUBSIDIZED_THRESHOLD,
        outsideDhakaSubsidizedFee: DELIVERY_CONFIG.OUTSIDE_DHAKA_SUBSIDIZED_FEE,
        fallbackDhakaFee: DELIVERY_CONFIG.FALLBACK_DHAKA_FEE,
        fallbackOutsideDhakaFee: DELIVERY_CONFIG.FALLBACK_OUTSIDE_DHAKA_FEE,
      },
      bundles: toPublicBundleConfig(null),
      antiConflict: {
        strictAntiStacking: true,
      },
    });
  }
}
