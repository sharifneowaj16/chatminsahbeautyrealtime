import type { DeliveryTierConfig, PromoRule, BundleConfig } from './types';

/**
 * Universal Delivery Rules Configuration
 * - Canonical nationwide free delivery threshold: ৳1,100
 * - Tiered Dhaka Metro threshold: ৳500
 * - Tiered Outside Dhaka subsidized threshold: ৳500 (৳60 delivery charge)
 */
export const DELIVERY_CONFIG: DeliveryTierConfig = {
  NATIONWIDE_THRESHOLD: 1100,
  DHAKA_METRO_THRESHOLD: 500,
  OUTSIDE_DHAKA_SUBSIDIZED_THRESHOLD: 500,
  OUTSIDE_DHAKA_SUBSIDIZED_FEE: 60,
  FALLBACK_DHAKA_FEE: 80,
  FALLBACK_OUTSIDE_DHAKA_FEE: 130,
};

/**
 * Public-safe Default Bundle Configuration (excludes internal margin/cost ratio)
 */
export const DEFAULT_PUBLIC_BUNDLE_CONFIG: Omit<BundleConfig, 'estimatedCostRatio'> = {
  enabled: true,
  twoStepDiscountPercent: 15,
  threeStepDiscountPercent: 25,
  fourStepDiscountPercent: 30,
  inheritFreeDelivery: true,
};

/**
 * Default Bundle Configuration (server/admin only — includes internal cost ratio fallback)
 */
export const DEFAULT_BUNDLE_CONFIG: BundleConfig & { estimatedCostRatio: number } = {
  ...DEFAULT_PUBLIC_BUNDLE_CONFIG,
  estimatedCostRatio: 60,
};

/**
 * Global Store Promotion Feature Flag
 * Deprecated: Control is now live via Admin Offer Engine (couponsEnabled).
 */
export const ENABLE_PROMO_COUPONS = true;

/**
 * Universal Promo Code Catalog
 * Empty by default - All active coupons are fetched dynamically from Admin's Universal Offer Engine.
 */
export const PROMO_CATALOG: Record<string, PromoRule> = {};
