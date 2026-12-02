import 'server-only';
import prisma from '@/lib/prisma';
import { resolveProductOffer, type ResolvableProductSource, type ResolvableVariantSource } from '@/lib/commerce/product-offer';
import {
  getUniversalOfferEngineServerConfig,
  type UniversalOfferServerConfig,
} from '@/lib/commerce/offer-engine/server';
import { isDeliveryOfferActive } from '@/lib/delivery-pricing';
import { estimateDeliveryCharge, extractVariantWeightKg, parseWeightToKg } from '@/lib/buy-now';

export interface BundleQuoteItemInput {
  productId: string;
  variantId?: string | null;
  quantity?: number;
}

export interface BundlePricingProductRecord extends ResolvableProductSource {
  name: string;
  costPrice?: unknown;
  weight?: unknown;
  shippingWeight?: string | null;
  deliveryOfferEnabled?: boolean | null;
  deliveryOfferType?: string | null;
  deliveryOfferAmount?: unknown;
  deliveryChargeInsideDhaka?: unknown;
  deliveryChargeOutsideDhaka?: unknown;
  deliveryOfferStartDate?: Date | string | null;
  deliveryOfferEndDate?: Date | string | null;
  deliveryOfferBadgeText?: string | null;
}

export interface BundlePricingVariantRecord extends ResolvableVariantSource {
  productId?: string;
  name?: string;
  attributes?: unknown;
}

export interface PublicBundleQuoteItem {
  productId: string;
  variantId: string | null;
  quantity: number;
  regularUnitPrice: number;
  bundleUnitPrice: number;
  lineTotal: number;
  savingsAmount: number;
  hasFreeDelivery: boolean;
}

export interface PublicBundleQuote {
  enabled: boolean;
  distinctItemCount: number;
  totalSellingPrice: number;
  customerSavings: number;
  finalPayable: number;
  discountRatio: number;
  discountPercentOfBenefit: number;
  discountRateText: string;
  hasFreeDelivery: boolean;
  remainingForFreeDelivery: number;
  items: PublicBundleQuoteItem[];
}

function toNum(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const p = Number(value.trim());
    return Number.isFinite(p) ? p : 0;
  }
  if (value && typeof value === 'object' && 'toNumber' in value && typeof (value as { toNumber?: unknown }).toNumber === 'function') {
    const p = (value as { toNumber: () => number }).toNumber();
    return Number.isFinite(p) ? p : 0;
  }
  if (value && typeof value === 'object' && 'toString' in value) {
    const p = Number(value.toString());
    return Number.isFinite(p) ? p : 0;
  }
  return 0;
}

export function calculateBundleQuoteFromRecords(params: {
  entries: Array<{
    product: BundlePricingProductRecord;
    variant?: BundlePricingVariantRecord | null;
    quantity?: number;
  }>;
  offerConfig: UniversalOfferServerConfig;
  now?: Date;
}): PublicBundleQuote {
  const now = params.now ?? new Date();
  const bundleConfig = params.offerConfig.bundles;
  const enabled = bundleConfig.enabled !== false;
  const nationwideThreshold = params.offerConfig.freeDelivery.nationwideThreshold;

  const rawCostRatio = Number(bundleConfig.estimatedCostRatio ?? 60);
  const costRatio =
    Number.isFinite(rawCostRatio) && rawCostRatio > 0
      ? rawCostRatio > 1
        ? rawCostRatio / 100
        : rawCostRatio
      : 0.6;

  // Count distinct product+variant lines (single product with qty=2 does NOT unlock multi-item bundle)
  const distinctKeys = new Set<string>();
  const resolvedLines = params.entries.map(({ product, variant, quantity }) => {
    const qty = Math.max(1, Math.trunc(Number(quantity) || 1));
    const offer = resolveProductOffer({ product, variant: variant ?? null, now });
    const unitPrice = parseFloat(offer.effectivePrice.toFixed(2));
    const lineSelling = unitPrice * qty;
    const rawCost = toNum(product.costPrice);
    const unitCost = rawCost > 0 ? rawCost : unitPrice * costRatio;
    const lineCost = unitCost * qty;

    const activeDelivery = isDeliveryOfferActive(
      {
        id: product.id,
        name: product.name,
        deliveryOfferEnabled: product.deliveryOfferEnabled,
        deliveryOfferType: product.deliveryOfferType,
        deliveryOfferAmount: product.deliveryOfferAmount as number | null | undefined,
        deliveryChargeInsideDhaka: product.deliveryChargeInsideDhaka as number | null | undefined,
        deliveryChargeOutsideDhaka: product.deliveryChargeOutsideDhaka as number | null | undefined,
        deliveryOfferStartDate: product.deliveryOfferStartDate,
        deliveryOfferEndDate: product.deliveryOfferEndDate,
        deliveryOfferBadgeText: product.deliveryOfferBadgeText,
      },
      now,
    );
    const deliveryType = activeDelivery ? String(product.deliveryOfferType ?? '').toUpperCase() : 'DEFAULT';
    const hasFreeDelivery = deliveryType === 'FREE';
    const unitWeight =
      extractVariantWeightKg(variant?.attributes) ??
      parseWeightToKg(toNum(product.weight) > 0 ? toNum(product.weight) : product.shippingWeight) ??
      0.25;

    distinctKeys.add(`${product.id}:${variant?.id ?? 'base'}`);

    return {
      product,
      variant: variant ?? null,
      quantity: qty,
      unitPrice,
      lineSelling,
      lineCost,
      deliveryType,
      hasFreeDelivery,
      lineWeight: unitWeight * qty,
    };
  });

  const distinctItemCount = distinctKeys.size;
  const totalSellingPrice = parseFloat(
    resolvedLines.reduce((sum, l) => sum + l.lineSelling, 0).toFixed(2),
  );
  const totalCostPrice = resolvedLines.reduce((sum, l) => sum + l.lineCost, 0);
  const hasAnyFreeDelivery = resolvedLines.some((l) => l.hasFreeDelivery);

  // Combined parcel weight + store absorbed courier cost (outside Dhaka conservative margin floor)
  const combinedWeight = resolvedLines.reduce((sum, l) => sum + l.lineWeight, 0) + 0.1;
  const combinedCourier = estimateDeliveryCharge({
    city: 'Outside Dhaka',
    area: 'Outside',
    parcelWeightKg: combinedWeight,
  }).charge;

  let totalStoreAbsorbedDelivery = 0;
  if (hasAnyFreeDelivery) {
    totalStoreAbsorbedDelivery = combinedCourier;
  } else {
    const fixedLine = resolvedLines.find((l) => l.deliveryType === 'FIXED');
    if (fixedLine) {
      const fixedOutside =
        toNum(fixedLine.product.deliveryChargeOutsideDhaka) ||
        toNum(fixedLine.product.deliveryOfferAmount);
      totalStoreAbsorbedDelivery = Math.max(0, combinedCourier - fixedOutside);
    }
  }

  const realBenefit = Math.max(0, totalSellingPrice - totalCostPrice - totalStoreAbsorbedDelivery);

  const tier2Pct = bundleConfig.twoStepDiscountPercent ?? 15;
  const tier3Pct = bundleConfig.threeStepDiscountPercent ?? 25;
  const tier4Pct = bundleConfig.fourStepDiscountPercent ?? 30;

  let discountPercentOfBenefit = 0;
  let discountRateText = 'Regular Single Item';
  if (enabled && distinctItemCount === 2) {
    discountPercentOfBenefit = tier2Pct;
    discountRateText = `${tier2Pct}% of Profit Saved`;
  } else if (enabled && distinctItemCount === 3) {
    discountPercentOfBenefit = tier3Pct;
    discountRateText = `${tier3Pct}% of Profit Saved`;
  } else if (enabled && distinctItemCount >= 4) {
    discountPercentOfBenefit = tier4Pct;
    discountRateText = `${tier4Pct}% of Profit Saved`;
  }

  const rawSavings = Math.round(realBenefit * (discountPercentOfBenefit / 100));
  // Cap savings strictly at 50% of selling price and never below ৳0
  const maxAllowedSavings = Math.floor(totalSellingPrice * 0.5);
  const customerSavings = Math.max(0, Math.min(rawSavings, maxAllowedSavings));
  const finalPayable = Math.max(0, parseFloat((totalSellingPrice - customerSavings).toFixed(2)));
  const discountRatio = totalSellingPrice > 0 ? finalPayable / totalSellingPrice : 1;

  const isFreeDelivery =
    finalPayable >= nationwideThreshold || (bundleConfig.inheritFreeDelivery !== false && hasAnyFreeDelivery);

  const items: PublicBundleQuoteItem[] = resolvedLines.map((line) => {
    const bundleUnitPrice =
      customerSavings > 0
        ? parseFloat(Math.max(line.unitPrice * 0.5, Math.round(line.unitPrice * discountRatio)).toFixed(2))
        : line.unitPrice;
    const lineTotal = parseFloat((bundleUnitPrice * line.quantity).toFixed(2));
    const savingsAmount = parseFloat(Math.max(0, (line.unitPrice - bundleUnitPrice) * line.quantity).toFixed(2));
    return {
      productId: line.product.id,
      variantId: line.variant?.id ?? null,
      quantity: line.quantity,
      regularUnitPrice: line.unitPrice,
      bundleUnitPrice,
      lineTotal,
      savingsAmount,
      hasFreeDelivery: line.hasFreeDelivery,
    };
  });

  // Reconcile rounded sum so UI & server match to the Taka
  const reconciledPayable = parseFloat(items.reduce((s, i) => s + i.lineTotal, 0).toFixed(2));
  const reconciledSavings = parseFloat(Math.max(0, totalSellingPrice - reconciledPayable).toFixed(2));

  return {
    enabled,
    distinctItemCount,
    totalSellingPrice,
    customerSavings: reconciledSavings,
    finalPayable: reconciledPayable,
    discountRatio: totalSellingPrice > 0 ? reconciledPayable / totalSellingPrice : 1,
    discountPercentOfBenefit,
    discountRateText,
    hasFreeDelivery: isFreeDelivery,
    remainingForFreeDelivery: isFreeDelivery ? 0 : Math.max(0, Math.round(nationwideThreshold - reconciledPayable)),
    items,
  };
}

export async function calculateServerBundleQuote(
  items: BundleQuoteItemInput[],
  now = new Date(),
): Promise<PublicBundleQuote> {
  const offerConfig = await getUniversalOfferEngineServerConfig();
  if (!items || items.length === 0) {
    return calculateBundleQuoteFromRecords({ entries: [], offerConfig, now });
  }

  const productIds = Array.from(new Set(items.map((i) => i.productId).filter(Boolean)));
  const variantIds = Array.from(new Set(items.map((i) => i.variantId).filter((v): v is string => Boolean(v))));

  const [products, variants] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: productIds }, isActive: true, deletedAt: null },
      select: {
        id: true,
        name: true,
        sku: true,
        slug: true,
        price: true,
        compareAtPrice: true,
        salePrice: true,
        costPrice: true,
        offerStartDate: true,
        offerEndDate: true,
        isActive: true,
        deletedAt: true,
        trackInventory: true,
        quantity: true,
        reservedQuantity: true,
        allowBackorder: true,
        weight: true,
        shippingWeight: true,
        deliveryOfferEnabled: true,
        deliveryOfferType: true,
        deliveryOfferAmount: true,
        deliveryChargeInsideDhaka: true,
        deliveryChargeOutsideDhaka: true,
        deliveryOfferStartDate: true,
        deliveryOfferEndDate: true,
        deliveryOfferBadgeText: true,
      },
    }),
    variantIds.length
      ? prisma.productVariant.findMany({
          where: { id: { in: variantIds }, isActive: true, deletedAt: null },
          select: {
            id: true,
            productId: true,
            sku: true,
            name: true,
            price: true,
            salePrice: true,
            offerStartDate: true,
            offerEndDate: true,
            isActive: true,
            deletedAt: true,
            quantity: true,
            reservedQuantity: true,
            attributes: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const productMap = new Map(products.map((p) => [p.id, p]));
  const variantMap = new Map(variants.map((v) => [v.id, v]));

  const entries = items
    .map((item) => {
      const product = productMap.get(item.productId);
      if (!product) return null;
      const variant = item.variantId ? variantMap.get(item.variantId) ?? null : null;
      if (variant && variant.productId !== product.id) return null;
      return {
        product,
        variant,
        quantity: item.quantity ?? 1,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  return calculateBundleQuoteFromRecords({ entries, offerConfig, now });
}
