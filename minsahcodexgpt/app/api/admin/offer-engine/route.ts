import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import prisma from '@/lib/prisma';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { requireAdminPermission } from '@/app/api/admin/_utils';
import { toPrismaInputJson } from '@/lib/prisma-json';
import {
  DELIVERY_CONFIG,
  DEFAULT_BUNDLE_CONFIG,
} from '@/lib/commerce/offer-engine';
import type { OfferPlacement } from '@/lib/commerce/offer-engine/types';
import {
  DELIVERY_MESSAGE_CONFIG_KEY,
  getDeliveryMessageConfig,
} from '@/lib/delivery-message/config';
import { DEFAULT_DELIVERY_MESSAGE_CONFIG } from '@/lib/delivery-message/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const UNIVERSAL_OFFER_CONFIG_KEY = 'universalOfferEngineConfig';

export interface AdminOfferPayload {
  couponsEnabled?: boolean;
  freeDelivery: {
    nationwideThreshold: number;
    dhakaThreshold: number;
    outsideDhakaSubsidizedThreshold: number;
    outsideDhakaSubsidizedFee: number;
    fallbackDhakaFee?: number;
    fallbackOutsideDhakaFee?: number;
  };
  coupons: Array<{
    code: string;
    type: 'percentage' | 'flat' | 'free_shipping';
    value: number;
    description: string;
    minSubtotal?: number;
    maxDiscount?: number;
    usageLimit?: number | null;
    perUserLimit?: number | null;
    allowOnBundles: boolean;
    isActive: boolean;
    startDate?: string | null;
    endDate?: string | null;
    placements?: OfferPlacement[];
    badgeText?: string;
    bannerText?: string;
  }>;
  bundles: {
    enabled: boolean;
    twoStepDiscountPercent: number;
    threeStepDiscountPercent: number;
    fourStepDiscountPercent: number;
    estimatedCostRatio: number;
    inheritFreeDelivery: boolean;
  };
  topBar: {
    enabled: boolean;
    message1: {
      text: string;
      backgroundColor: string;
      textColor: string;
      active: boolean;
    };
    message2: {
      text: string;
      backgroundColor: string;
      textColor: string;
      active: boolean;
    };
    message3: {
      text: string;
      backgroundColor: string;
      textColor: string;
      active: boolean;
    };
  };
  antiConflict: {
    strictAntiStacking: boolean;
    maxCartDiscountCap?: number;
  };
}

export function getDefaultAdminOfferConfig(): AdminOfferPayload {
  return {
    couponsEnabled: true,
    freeDelivery: {
      nationwideThreshold: DELIVERY_CONFIG.NATIONWIDE_THRESHOLD,
      dhakaThreshold: DELIVERY_CONFIG.DHAKA_METRO_THRESHOLD,
      outsideDhakaSubsidizedThreshold: DELIVERY_CONFIG.OUTSIDE_DHAKA_SUBSIDIZED_THRESHOLD,
      outsideDhakaSubsidizedFee: DELIVERY_CONFIG.OUTSIDE_DHAKA_SUBSIDIZED_FEE,
      fallbackDhakaFee: DELIVERY_CONFIG.FALLBACK_DHAKA_FEE,
      fallbackOutsideDhakaFee: DELIVERY_CONFIG.FALLBACK_OUTSIDE_DHAKA_FEE,
    },
    coupons: [],
    bundles: {
      enabled: DEFAULT_BUNDLE_CONFIG.enabled,
      twoStepDiscountPercent: DEFAULT_BUNDLE_CONFIG.twoStepDiscountPercent,
      threeStepDiscountPercent: DEFAULT_BUNDLE_CONFIG.threeStepDiscountPercent,
      fourStepDiscountPercent: DEFAULT_BUNDLE_CONFIG.fourStepDiscountPercent,
      estimatedCostRatio: DEFAULT_BUNDLE_CONFIG.estimatedCostRatio,
      inheritFreeDelivery: DEFAULT_BUNDLE_CONFIG.inheritFreeDelivery ?? true,
    },
    topBar: {
      enabled: DEFAULT_DELIVERY_MESSAGE_CONFIG.enabled ?? true,
      message1: {
        text: DEFAULT_DELIVERY_MESSAGE_CONFIG.message1.text,
        backgroundColor: DEFAULT_DELIVERY_MESSAGE_CONFIG.message1.backgroundColor,
        textColor: DEFAULT_DELIVERY_MESSAGE_CONFIG.message1.textColor,
        active: DEFAULT_DELIVERY_MESSAGE_CONFIG.message1.active,
      },
      message2: {
        text: DEFAULT_DELIVERY_MESSAGE_CONFIG.message2.text,
        backgroundColor: DEFAULT_DELIVERY_MESSAGE_CONFIG.message2.backgroundColor,
        textColor: DEFAULT_DELIVERY_MESSAGE_CONFIG.message2.textColor,
        active: DEFAULT_DELIVERY_MESSAGE_CONFIG.message2.active,
      },
      message3: {
        text: DEFAULT_DELIVERY_MESSAGE_CONFIG.message3.text,
        backgroundColor: DEFAULT_DELIVERY_MESSAGE_CONFIG.message3.backgroundColor,
        textColor: DEFAULT_DELIVERY_MESSAGE_CONFIG.message3.textColor,
        active: DEFAULT_DELIVERY_MESSAGE_CONFIG.message3.active,
      },
    },
    antiConflict: {
      strictAntiStacking: true,
      maxCartDiscountCap: 0,
    },
  };
}

// GET /api/admin/offer-engine
export async function GET(request: NextRequest) {
  const { response } = await requireAdminPermission(
    request,
    ADMIN_PERMISSIONS.SETTINGS_VIEW
  );
  if (response) return response;

  try {
    const defaults = getDefaultAdminOfferConfig();

    // Fetch Universal Offer Engine config
    const offerRecord = await prisma.siteConfig.findUnique({
      where: { key: UNIVERSAL_OFFER_CONFIG_KEY },
    });

    // Fetch Top Bar Delivery config
    const topBarConfig = await getDeliveryMessageConfig();

    const savedOffer = (offerRecord?.value && typeof offerRecord.value === 'object'
      ? offerRecord.value
      : {}) as Partial<AdminOfferPayload>;

    const merged: AdminOfferPayload = {
      couponsEnabled: savedOffer.couponsEnabled !== false,
      freeDelivery: {
        ...defaults.freeDelivery,
        ...(savedOffer.freeDelivery || {}),
      },
      coupons: Array.isArray(savedOffer.coupons)
        ? savedOffer.coupons
        : defaults.coupons,
      bundles: {
        ...defaults.bundles,
        ...(savedOffer.bundles || {}),
      },
      topBar: {
        enabled: topBarConfig.enabled ?? true,
        message1: {
          text: topBarConfig.message1.text,
          backgroundColor: topBarConfig.message1.backgroundColor,
          textColor: topBarConfig.message1.textColor,
          active: topBarConfig.message1.active,
        },
        message2: {
          text: topBarConfig.message2.text,
          backgroundColor: topBarConfig.message2.backgroundColor,
          textColor: topBarConfig.message2.textColor,
          active: topBarConfig.message2.active,
        },
        message3: {
          text: topBarConfig.message3.text,
          backgroundColor: topBarConfig.message3.backgroundColor,
          textColor: topBarConfig.message3.textColor,
          active: topBarConfig.message3.active,
        },
      },
      antiConflict: {
        ...defaults.antiConflict,
        ...(savedOffer.antiConflict || {}),
      },
    };

    return NextResponse.json({ success: true, data: merged });
  } catch (error) {
    console.error('Error fetching Universal Offer Engine config:', error);
    return NextResponse.json(
      { error: 'Failed to fetch offer engine configuration' },
      { status: 500 }
    );
  }
}

// PUT /api/admin/offer-engine
export async function PUT(request: NextRequest) {
  const { response } = await requireAdminPermission(
    request,
    ADMIN_PERMISSIONS.SETTINGS_EDIT
  );
  if (response) return response;

  try {
    const payload = (await request.json().catch(() => null)) as AdminOfferPayload | null;
    if (!payload || typeof payload !== 'object') {
      return NextResponse.json(
        { error: 'Valid offer configuration payload is required.' },
        { status: 400 }
      );
    }

    // 1. Save Universal Offer Config
    const couponsEnabled = payload.couponsEnabled !== false;
    const offerData = {
      couponsEnabled,
      freeDelivery: payload.freeDelivery,
      coupons: Array.isArray(payload.coupons) ? payload.coupons : [],
      bundles: payload.bundles,
      antiConflict: payload.antiConflict,
    };

    await prisma.siteConfig.upsert({
      where: { key: UNIVERSAL_OFFER_CONFIG_KEY },
      create: {
        key: UNIVERSAL_OFFER_CONFIG_KEY,
        value: toPrismaInputJson(offerData),
      },
      update: {
        value: toPrismaInputJson(offerData),
      },
    });

    // 2. Synchronize active coupons to relational prisma.coupon table
    if (Array.isArray(payload.coupons)) {
      const submittedCodes: string[] = [];

      for (const c of payload.coupons) {
        if (!c || !c.code) continue;
        const codeUpper = c.code.trim().toUpperCase();
        submittedCodes.push(codeUpper);
        const typeEnum = c.type === 'free_shipping' ? 'FREE_SHIPPING' : c.type === 'percentage' ? 'PERCENTAGE' : 'FIXED';
        const parsedStartDate = c.startDate && !isNaN(new Date(c.startDate).getTime()) ? new Date(c.startDate) : null;
        const parsedEndDate = c.endDate && !isNaN(new Date(c.endDate).getTime()) ? new Date(c.endDate) : null;
        const rawUsageLimit = Number(c.usageLimit);
        const parsedUsageLimit = Number.isFinite(rawUsageLimit) && rawUsageLimit > 0 ? Math.trunc(rawUsageLimit) : null;
        const rawPerUserLimit = Number(c.perUserLimit);
        const parsedPerUserLimit = Number.isFinite(rawPerUserLimit) && rawPerUserLimit > 0 ? Math.trunc(rawPerUserLimit) : 1;
        try {
          await prisma.coupon.upsert({
            where: { code: codeUpper },
            create: {
              code: codeUpper,
              description: c.description || null,
              type: typeEnum as any,
              value: Number(c.value) || 0,
              minPurchase: Number(c.minSubtotal) || 0,
              maxDiscount: Number(c.maxDiscount) || 0,
              usageLimit: parsedUsageLimit,
              perUserLimit: parsedPerUserLimit,
              startDate: parsedStartDate,
              endDate: parsedEndDate,
              isActive: couponsEnabled && (c.isActive !== false),
            },
            update: {
              description: c.description || null,
              type: typeEnum as any,
              value: Number(c.value) || 0,
              minPurchase: Number(c.minSubtotal) || 0,
              maxDiscount: Number(c.maxDiscount) || 0,
              usageLimit: parsedUsageLimit,
              perUserLimit: parsedPerUserLimit,
              startDate: parsedStartDate,
              endDate: parsedEndDate,
              isActive: couponsEnabled && (c.isActive !== false),
            },
          });
        } catch (couponErr) {
          console.warn(`Could not sync coupon ${codeUpper} to database table:`, couponErr);
        }
      }

      // Deactivate any database coupons that were removed by Admin
      if (submittedCodes.length > 0) {
        try {
          await prisma.coupon.updateMany({
            where: {
              code: { notIn: submittedCodes },
              isActive: true,
            },
            data: {
              isActive: false,
            },
          });
        } catch (deactivateErr) {
          console.warn('Could not deactivate removed database coupons:', deactivateErr);
        }
      } else {
        // When Admin deletes all coupons, deactivate all active coupons in database
        try {
          await prisma.coupon.updateMany({
            where: { isActive: true },
            data: {
              isActive: false,
            },
          });
        } catch (deactivateErr) {
          console.warn('Could not deactivate all database coupons:', deactivateErr);
        }
      }
    }

    // 3. Synchronize Top Bar Delivery Config
    if (payload.topBar) {
      const topBarPayload = {
        enabled: payload.topBar.enabled,
        message1: payload.topBar.message1,
        message2: payload.topBar.message2,
        message3: payload.topBar.message3,
      };

      await prisma.siteConfig.upsert({
        where: { key: DELIVERY_MESSAGE_CONFIG_KEY },
        create: {
          key: DELIVERY_MESSAGE_CONFIG_KEY,
          value: toPrismaInputJson(topBarPayload),
        },
        update: {
          value: toPrismaInputJson(topBarPayload),
        },
      });
    }

    // 4. Revalidate affected paths
    try {
      revalidatePath('/');
      revalidatePath('/shop');
      revalidatePath('/cart');
      revalidatePath('/checkout');
      revalidatePath('/offers');
      revalidatePath('/shipping-policy');
    } catch {
      // Revalidation failure shouldn't block response
    }

    return NextResponse.json({
      success: true,
      message: 'Universal Offer Engine configuration updated successfully.',
    });
  } catch (error) {
    console.error('Error saving Universal Offer Engine config:', error);
    return NextResponse.json(
      { error: 'Failed to save offer engine configuration.' },
      { status: 500 }
    );
  }
}
