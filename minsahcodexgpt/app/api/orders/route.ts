import { NextRequest, NextResponse, after } from "next/server";
import { recordProductOrderCreatedInTransaction } from "@/lib/analytics/product-metrics";
import prisma from "@/lib/prisma";
import { Prisma, OrderStatus } from "@/generated/prisma/client";
import { getAuthenticatedUserId } from "@/app/api/auth/_utils";
import { resolveOrCreateGuestCheckoutUser } from "@/lib/auth/guest-checkout-user";
import {
  buildOrderGuardErrorResponse,
  checkOrderCreationIpRateLimit,
  enforceGuestCodOrderGuard,
} from "@/lib/security/cod-order-guard";
import { generateDailyOrderNumber } from "@/lib/order-number";
import { enqueueOrderTelegramNotification } from "@/lib/queue/orderTelegramQueue";
import { readOrderAttribution } from "@/lib/tracking/order-attribution";
import { captureOrderLifecycleToPostHog } from "@/lib/tracking/posthog-order-events";
import { snapshotOrderAttributionInTransaction, type AttributionDb } from "@/lib/attribution/repository";
import { buildOrderTrackingExclusionData } from "@/lib/tracking/traffic-filter";
import { resolveOrderDeliveryAccounting } from "@/lib/order-delivery-accounting";
import {
  isCanonicalOnlinePaymentMethod,
  isCodPaymentMethod,
} from "@/lib/payments/canonical-payment-contract";
import { getSupportedCheckoutPaymentMethods } from "@/lib/payments/payment-methods";
import {
  ONLINE_PAYMENT_INITIAL_STATUS,
  ONLINE_PAYMENT_PENDING_ORDER_STATUS,
} from "@/lib/orders/payment-lifecycle";
import {
  OrderValidationError,
  validateAndNormalizeOrderRequest,
} from "@/lib/order-validation";
import {
  CouponValidationError,
  validateCouponForOrder,
} from "@/lib/coupon-validation";
import {
  normalizeBangladeshPhoneNumber,
  getBangladeshPhoneVariations,
} from "@/lib/phone";
import {
  CheckoutIdempotencyError,
  hashCheckoutIdempotencyPayload,
  readCheckoutIdempotencyKey,
} from "@/lib/checkout-idempotency";
import {
  PathaoAreaAvailabilityError,
  verifyPathaoHomeDeliveryArea,
} from "@/lib/pathao-area-availability";
import {
  availableProductStock,
  availableVariantStock,
  decrementCodOrderStockInTransaction,
  getOnlinePaymentExpiresAt,
  reserveOnlineOrderStockInTransaction,
} from "@/lib/online-payment-stock";
import { triggerEventDrivenCatalogSync } from "@/lib/meta-platform/domains/catalog/event-sync";
import { reserveCampaignUsageInTransaction } from "@/lib/campaign-usage";
import { normalizeFlashDealsConfig } from "@/lib/homepageConfig";
import { getUniversalOfferEngineServerConfig } from "@/lib/commerce/offer-engine/server";
import { resolveProductOffer } from "@/lib/commerce/product-offer";
import { calculateBundleQuoteFromRecords } from "@/lib/commerce/bundle-pricing";
import { attachGuestPaymentSessionCookie } from "@/lib/payments/guest-payment-session";
import {
  createPriceQuoteToken,
  verifyPriceQuoteToken,
} from "@/lib/price-quote";

export const dynamic = "force-dynamic";

function readVariantAttribute(attributes: unknown, keys: string[]) {
  if (
    !attributes ||
    typeof attributes !== "object" ||
    Array.isArray(attributes)
  ) {
    return null;
  }

  const record = attributes as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }

  const loweredKeys = keys.map((key) => key.toLowerCase());
  for (const [key, value] of Object.entries(record)) {
    if (!loweredKeys.includes(key.toLowerCase())) continue;
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }

  return null;
}

function formatVariantForNotification(
  variant: { name: string; attributes?: unknown } | null | undefined,
) {
  if (!variant) return null;

  const sizeOrVolume = readVariantAttribute(variant.attributes, [
    "size",
    "Size",
    "volume",
    "Volume",
  ]);
  const colorOrShade = readVariantAttribute(variant.attributes, [
    "color",
    "Color",
    "shade",
    "Shade",
  ]);
  const details = [
    sizeOrVolume ? `Size/Volume: ${sizeOrVolume}` : null,
    colorOrShade ? `Color/Shade: ${colorOrShade}` : null,
  ].filter(Boolean);

  return details.length ? details.join(" / ") : variant.name || null;
}

type CheckoutOrderForResponse = {
  id: string;
  orderNumber: string;
  total: unknown;
  paymentMethod: string | null;
  shippingCost: unknown;
  courierDeliveryCharge: unknown | null;
  deliveryDiscountAmount: unknown;
  deliveryPricingSource: unknown;
  deliveryOfferType: unknown;
  deliveryOfferProductId: string | null;
  deliveryOfferBadgeText: string | null;
};

function decimalToNumber(value: unknown) {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (value && typeof value === "object" && "toString" in value) {
    return Number(value.toString());
  }
  return 0;
}

function buildCheckoutOrderResponse(
  order: CheckoutOrderForResponse,
  options: { idempotentReplay?: boolean } = {},
) {
  const normalizedPaymentMethod = (order.paymentMethod || "")
    .trim()
    .toLowerCase();
  const orderTotal = decimalToNumber(order.total);
  const paymentStep = ["bkash", "nagad"].includes(normalizedPaymentMethod)
    ? {
        orderId: order.id,
        orderNumber: order.orderNumber,
        paymentMethod: normalizedPaymentMethod,
        amount: orderTotal,
        redirectURL: `/checkout/payment/${normalizedPaymentMethod}?orderId=${encodeURIComponent(order.id)}&orderNumber=${encodeURIComponent(order.orderNumber)}`,
      }
    : null;
  const redirectURL =
    paymentStep?.redirectURL ||
    `/checkout/order-confirmed?orderNumber=${encodeURIComponent(order.orderNumber)}`;

  return {
    success: true,
    idempotentReplay: Boolean(options.idempotentReplay),
    orderId: order.id,
    orderNumber: order.orderNumber,
    total: orderTotal,
    paymentStep,
    deliveryAccounting: {
      shippingCost: decimalToNumber(order.shippingCost),
      courierDeliveryCharge:
        order.courierDeliveryCharge === null
          ? null
          : decimalToNumber(order.courierDeliveryCharge),
      deliveryDiscountAmount: decimalToNumber(order.deliveryDiscountAmount),
      deliveryPricingSource: order.deliveryPricingSource,
      deliveryOfferType: order.deliveryOfferType,
      deliveryOfferProductId: order.deliveryOfferProductId,
      quoteVerified: true,
    },
    redirectURL,
  };
}

const checkoutOrderResponseSelect = {
  id: true,
  orderNumber: true,
  total: true,
  paymentMethod: true,
  shippingCost: true,
  courierDeliveryCharge: true,
  deliveryDiscountAmount: true,
  deliveryPricingSource: true,
  deliveryOfferType: true,
  deliveryOfferProductId: true,
  deliveryOfferBadgeText: true,
  checkoutPayloadHash: true,
} as const;

// ─── POST /api/orders ─────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  let idempotencyReplayContext: {
    userId: string;
    checkoutIdempotencyKey: string;
    checkoutPayloadHash: string;
  } | null = null;

  try {
    // 0. Per-IP burst rate limit before any guest user creation or heavy DB work
    const ipGuard = await checkOrderCreationIpRateLimit(request);
    if (!ipGuard.allowed) {
      return buildOrderGuardErrorResponse(ipGuard);
    }

    // 1. Resolve session (optional: guest checkout resolves/creates customer by phone)
    const authenticatedUserId = await getAuthenticatedUserId(request);
    const isAuthenticatedCheckout = Boolean(authenticatedUserId);
    const checkoutIdempotencyKey = readCheckoutIdempotencyKey(request);

    // 2. Parse & validate body. Security note: client couponDiscount is intentionally ignored.
    const body = await request.json();
    const parsedOrder = validateAndNormalizeOrderRequest(body);
    const {
      items,
      addressData,
      paymentMethod,
      couponCode,
      customerNote,
      priceQuoteToken,
      funnelVariant,
    } = parsedOrder;
    const addressId = isAuthenticatedCheckout ? parsedOrder.addressId : undefined;

    if (!authenticatedUserId && !addressData) {
      return NextResponse.json(
        { error: "Shipping address details are required for guest checkout.", code: "SHIPPING_ADDRESS_REQUIRED" },
        { status: 400 },
      );
    }

    const userId =
      authenticatedUserId ??
      (await resolveOrCreateGuestCheckoutUser({
        fullName: addressData!.fullName,
        phone: addressData!.phoneNumber,
      }));

    if (
      !isCodPaymentMethod(paymentMethod) &&
      !isCanonicalOnlinePaymentMethod(paymentMethod)
    ) {
      return NextResponse.json(
        {
          error: "Unsupported payment method for production checkout.",
          code: "UNSUPPORTED_PAYMENT_METHOD",
          allowedPaymentMethods: getSupportedCheckoutPaymentMethods(),
        },
        { status: 400 },
      );
    }

    const isOnlinePaymentOrder = isCanonicalOnlinePaymentMethod(paymentMethod);
    const isCodOrder = isCodPaymentMethod(paymentMethod);
    const orderLifecycleNow = new Date();
    const onlinePaymentExpiresAt = isOnlinePaymentOrder
      ? getOnlinePaymentExpiresAt(orderLifecycleNow)
      : null;

    const clientFields = body as {
      shippingCost?: number;
      customerDeliveryCharge?: number;
      courierDeliveryCharge?: number;
      deliveryDiscountAmount?: number;
      deliveryPricingSource?: string;
      deliveryOfferType?: string;
      deliveryOfferProductId?: string | null;
      deliveryOfferBadgeText?: string | null;
      shippingMethod?: string;
      expressAddressMode?: boolean;
      preserveCart?: boolean;
      checkoutFlow?: string;
      otpProof?: string;
    };
    const {
      shippingCost = 0,
      customerDeliveryCharge,
      courierDeliveryCharge,
      deliveryDiscountAmount: clientDeliveryDiscountAmount,
      deliveryPricingSource: clientDeliveryPricingSource,
      deliveryOfferType: clientDeliveryOfferType,
      deliveryOfferProductId: clientDeliveryOfferProductId,
      deliveryOfferBadgeText: clientDeliveryOfferBadgeText,
      shippingMethod,
      expressAddressMode = false,
      preserveCart = false,
      checkoutFlow: rawCheckoutFlow,
    } = clientFields;

    const sanitizedCheckoutFlow =
      typeof rawCheckoutFlow === "string" && /^[a-z0-9_-]{1,40}$/i.test(rawCheckoutFlow.trim())
        ? rawCheckoutFlow.trim().toLowerCase()
        : undefined;
    const isExpressAddressOrder = Boolean(
      expressAddressMode &&
      addressData?.streetAddress?.trim() &&
      !addressData.pathao_zone_id,
    );

    const checkoutPayloadHash = hashCheckoutIdempotencyPayload({
      items: items
        .map((item) => ({
          productId: item.productId,
          variantId: item.variantId ?? null,
          quantity: item.quantity,
        }))
        .sort((a, b) =>
          `${a.productId}:${a.variantId ?? ""}`.localeCompare(
            `${b.productId}:${b.variantId ?? ""}`,
          ),
        ),
      addressId: addressId ?? null,
      addressData: addressData
        ? {
            fullName: addressData.fullName,
            phoneNumber: addressData.phoneNumber,
            city: addressData.city,
            zone: addressData.zone,
            area: addressData.area,
            streetAddress: addressData.streetAddress,
            pathao_city_id: addressData.pathao_city_id ?? null,
            pathao_zone_id: addressData.pathao_zone_id ?? null,
            pathao_area_id: addressData.pathao_area_id ?? null,
          }
        : null,
      paymentMethod,
      couponCode: couponCode ?? null,
      customerNote: customerNote ?? "",
      shippingCost,
      customerDeliveryCharge: customerDeliveryCharge ?? null,
      courierDeliveryCharge: courierDeliveryCharge ?? null,
      deliveryDiscountAmount: clientDeliveryDiscountAmount ?? 0,
      deliveryPricingSource: clientDeliveryPricingSource ?? null,
      deliveryOfferType: clientDeliveryOfferType ?? null,
      deliveryOfferProductId: clientDeliveryOfferProductId ?? null,
      deliveryOfferBadgeText: clientDeliveryOfferBadgeText ?? null,
      shippingMethod: shippingMethod ?? null,
      expressAddressMode: isExpressAddressOrder,
      checkoutFlow: sanitizedCheckoutFlow ?? null,
    });

    idempotencyReplayContext = {
      userId,
      checkoutIdempotencyKey,
      checkoutPayloadHash,
    };

    const existingOrder = await prisma.order.findFirst({
      where: { userId, checkoutIdempotencyKey },
      select: checkoutOrderResponseSelect,
    });

    if (existingOrder) {
      if (existingOrder.checkoutPayloadHash !== checkoutPayloadHash) {
        return NextResponse.json(
          {
            error:
              "This checkout submission key was already used for a different order payload. Please refresh checkout and try again.",
            code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
          },
          { status: 409 },
        );
      }

      const replayRes = NextResponse.json(
        buildCheckoutOrderResponse(existingOrder, { idempotentReplay: true }),
      );
      if (!isAuthenticatedCheckout && isCanonicalOnlinePaymentMethod(existingOrder.paymentMethod)) {
        attachGuestPaymentSessionCookie(replayRes, { orderId: existingOrder.id, userId });
      }
      return replayRes;
    }

    // 2b. Anti-abuse rate limit & pending COD velocity guard (runs after idempotency replay)
    const codGuard = await enforceGuestCodOrderGuard({
      ip: ipGuard.ip,
      isAuthenticated: isAuthenticatedCheckout,
      isCodOrder,
      phone: addressData?.phoneNumber ?? addressData?.phone ?? null,
      otpProof: typeof clientFields.otpProof === "string" ? clientFields.otpProof : null,
    });
    if (!codGuard.allowed) {
      return buildOrderGuardErrorResponse(codGuard);
    }

    // 3. Fetch products & variants from DB — never trust client prices
    const productIds = Array.from(new Set(items.map((i) => i.productId)));
    const variantIds = Array.from(
      new Set(
        items.filter((i) => i.variantId).map((i) => i.variantId as string),
      ),
    );

    const [products, variants, customerForTracking, flashDealsConfigRaw] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: productIds }, isActive: true },
        select: {
          id: true,
          name: true,
          sku: true,
          slug: true,
          price: true,
          compareAtPrice: true,
          costPrice: true,
          salePrice: true,
          isActive: true,
          deletedAt: true,
          offerStartDate: true,
          offerEndDate: true,
          quantity: true,
          reservedQuantity: true,
          trackInventory: true,
          allowBackorder: true,
          lowStockThreshold: true,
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
            where: { id: { in: variantIds } },
            select: {
              id: true,
              productId: true,
              isActive: true,
              deletedAt: true,
              price: true,
              salePrice: true,
              offerStartDate: true,
              offerEndDate: true,
              quantity: true,
              reservedQuantity: true,
              allowBackorder: true,
              sku: true,
              name: true,
              attributes: true,
            },
          })
        : Promise.resolve([]),
      prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, phone: true },
      }),
      prisma.siteConfig.findUnique({
        where: { key: "flashDeals" },
        select: { value: true },
      }),
    ]);

    const flashDealsConfig = normalizeFlashDealsConfig(flashDealsConfigRaw?.value);
    const dealsByCampaignRef = new Map(
      flashDealsConfig.items.map((deal) => [deal.campaignRef, deal]),
    );
    const dealsByProductId = new Map(
      flashDealsConfig.items.map((deal) => [deal.productId, deal]),
    );

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    // 4. Validate product/variant ownership and stock before entering transaction.
    const requestedStockByKey = new Map<string, number>();
    for (const item of items) {
      const stockKey = item.variantId ? `variant:${item.variantId}` : `product:${item.productId}`;
      requestedStockByKey.set(stockKey, (requestedStockByKey.get(stockKey) ?? 0) + item.quantity);
    }

    for (const item of items) {
      const product = productMap.get(item.productId);
      if (!product) {
        return NextResponse.json(
          {
            error: `Product not found or unavailable: ${item.productId}`,
            code: "PRODUCT_UNAVAILABLE",
          },
          { status: 400 },
        );
      }

      const variant = item.variantId ? variantMap.get(item.variantId) : null;
      if (item.variantId && (!variant || variant.isActive === false || variant.deletedAt)) {
        return NextResponse.json(
          {
            error: `Variant not found or unavailable: ${item.variantId}`,
            code: "VARIANT_UNAVAILABLE",
          },
          { status: 400 },
        );
      }

      if (variant && variant.productId !== item.productId) {
        return NextResponse.json(
          {
            error: "Selected variant does not belong to the selected product.",
            code: "VARIANT_PRODUCT_MISMATCH",
          },
          { status: 400 },
        );
      }

      const itemAllowsBackorder = Boolean(
        variant?.allowBackorder ?? product.allowBackorder,
      );
      if (product.trackInventory && !itemAllowsBackorder) {
        const availableStock = variant
          ? availableVariantStock(variant)
          : availableProductStock(product);
        const stockKey = item.variantId ? `variant:${item.variantId}` : `product:${item.productId}`;
        const totalRequested = requestedStockByKey.get(stockKey) ?? item.quantity;

        if (availableStock < totalRequested) {
          return NextResponse.json(
            {
              error: `Insufficient stock for "${product.name}". Available: ${availableStock}, Requested: ${totalRequested}`,
              code: "INSUFFICIENT_STOCK",
              productId: item.productId,
            },
            { status: 409 },
          );
        }
      }
    }

    // 5. Calculate totals server-side & detect campaign expiry or price changes
    let priceChanged = false;
    const priceChanges: Array<{
      productId: string;
      variantId: string | null;
      lineKey: string | null;
      productName: string;
      oldPrice: number;
      newPrice: number;
      reason: string;
    }> = [];

    const now = new Date();
    const isDealExpired = (deal: { isActive?: boolean } | null | undefined) => {
      if (!deal || deal.isActive === false) return true;
      if (flashDealsConfig.endsAt) {
        const endTime = new Date(flashDealsConfig.endsAt).getTime();
        if (!isNaN(endTime) && endTime <= now.getTime()) {
          return true;
        }
      }
      return false;
    };

    const offerEngineServerConfig = await getUniversalOfferEngineServerConfig();
    const bundlesEnabledByAdmin = offerEngineServerConfig.bundles.enabled !== false;

    const bundleGroups = new Map<string, typeof items>();
    for (const item of items) {
      if (item.pricingSource === "BUNDLE") {
        const gKey = item.bundleInstanceId || item.bundleGroupId || item.bundleId || "bundle";
        const arr = bundleGroups.get(gKey) ?? [];
        arr.push(item);
        bundleGroups.set(gKey, arr);
      }
    }

    const serverBundleUnitPriceByKey = new Map<string, { unitPrice: number; distinctCount: number }>();
    for (const [gKey, groupItems] of bundleGroups.entries()) {
      const entries = groupItems.map((gi) => ({
        product: productMap.get(gi.productId)!,
        variant: gi.variantId ? (variantMap.get(gi.variantId) ?? null) : null,
        quantity: gi.quantity,
      }));
      const quote = calculateBundleQuoteFromRecords({
        entries,
        offerConfig: offerEngineServerConfig,
        now,
      });
      for (const qi of quote.items) {
        serverBundleUnitPriceByKey.set(`${gKey}:${qi.productId}:${qi.variantId ?? ''}`, {
          unitPrice: qi.bundleUnitPrice,
          distinctCount: quote.distinctItemCount,
        });
      }
    }

    const orderItems = items.map((item) => {
      const product = productMap.get(item.productId)!;
      const variant = item.variantId ? variantMap.get(item.variantId) : null;
      const offerSnapshot = resolveProductOffer({
        product,
        variant: variant ?? null,
        now,
      });
      const regularPrice = parseFloat(offerSnapshot.effectivePrice.toFixed(2));
      const sku = variant?.sku ?? product.sku;
      const variantDisplayName = variant?.name?.trim();
      const isDuplicateVariantName =
        Boolean(variantDisplayName) &&
        variantDisplayName!.toLowerCase() === product.name.trim().toLowerCase();
      const name =
        variantDisplayName && !isDuplicateVariantName
          ? `${product.name} - ${variantDisplayName}`
          : product.name;
      const bundleGroupId = item.bundleGroupId || null;
      const bundleInstanceId = item.bundleInstanceId || null;
      const originalPrice = regularPrice;

      let pricingSource = item.pricingSource || "REGULAR";
      let campaignRef = item.campaignRef || null;
      let unitPrice = regularPrice;
      let discountAmount = 0;

      if (pricingSource === "FLASH_DEAL") {
        const deal =
          (campaignRef ? dealsByCampaignRef.get(campaignRef) : null) ||
          dealsByProductId.get(item.productId);
        const expired = isDealExpired(deal);

        if (expired || !deal || deal.salePrice <= 0) {
          // Deal expired or inactive: revert to regular price
          pricingSource = "REGULAR";
          campaignRef = null;
          unitPrice = regularPrice;
          discountAmount = 0;

          priceChanged = true;
          priceChanges.push({
            productId: item.productId,
            variantId: item.variantId || null,
            lineKey: item.lineKey || null,
            productName: name,
            oldPrice: typeof item.price === "number" ? item.price : regularPrice,
            newPrice: regularPrice,
            reason: "ফ্ল্যাশ ডিলের মেয়াদ শেষ হওয়ায় নিয়মিত মূল্য প্রযোজ্য",
          });
        } else {
          campaignRef = deal.campaignRef ?? campaignRef ?? null;
          unitPrice = deal.salePrice;
          discountAmount = parseFloat(
            Math.max(0, (regularPrice - unitPrice) * item.quantity).toFixed(2),
          );

          if (
            typeof item.price === "number" &&
            Math.abs(item.price - unitPrice) >= 0.01
          ) {
            priceChanged = true;
            priceChanges.push({
              productId: item.productId,
              variantId: item.variantId || null,
              lineKey: item.lineKey || null,
              productName: name,
              oldPrice: item.price,
              newPrice: unitPrice,
              reason: "অফারের মূল্য পরিবর্তন হয়েছে",
            });
          }
        }
      } else if (pricingSource === "BUNDLE") {
        const gKey = item.bundleInstanceId || item.bundleGroupId || item.bundleId || "bundle";
        const serverBundle = serverBundleUnitPriceByKey.get(`${gKey}:${item.productId}:${item.variantId ?? ''}`);
        if (bundlesEnabledByAdmin && serverBundle && serverBundle.distinctCount >= 2) {
          unitPrice = parseFloat(Math.min(regularPrice, serverBundle.unitPrice).toFixed(2));
          discountAmount = parseFloat(
            Math.max(0, (regularPrice - unitPrice) * item.quantity).toFixed(2),
          );
          if (typeof item.price === "number" && Math.abs(item.price - unitPrice) >= 1) {
            priceChanged = true;
            priceChanges.push({
              productId: item.productId,
              variantId: item.variantId || null,
              lineKey: item.lineKey || null,
              productName: name,
              oldPrice: item.price,
              newPrice: unitPrice,
              reason: "বান্ডেল ডিসকাউন্টের মূল্য হালনাগাদ হয়েছে",
            });
          }
        } else {
          pricingSource = "REGULAR";
          unitPrice = regularPrice;
          discountAmount = 0;
          if (typeof item.price === "number" && Math.abs(item.price - unitPrice) >= 0.01) {
            priceChanged = true;
            priceChanges.push({
              productId: item.productId,
              variantId: item.variantId || null,
              lineKey: item.lineKey || null,
              productName: name,
              oldPrice: item.price,
              newPrice: unitPrice,
              reason: "বান্ডেল অফারটি বর্তমানে প্রযোজ্য না হওয়ায় নিয়মিত মূল্য প্রযোজ্য",
            });
          }
        }
      } else {
        unitPrice = regularPrice;
        discountAmount = 0;

        if (
          typeof item.price === "number" &&
          Math.abs(item.price - unitPrice) >= 0.01
        ) {
          priceChanged = true;
          priceChanges.push({
            productId: item.productId,
            variantId: item.variantId || null,
            lineKey: item.lineKey || null,
            productName: name,
            oldPrice: item.price,
            newPrice: unitPrice,
            reason: "পণ্যের মূল্য পরিবর্তন হয়েছে",
          });
        }
      }

      const itemTotal = parseFloat((unitPrice * item.quantity).toFixed(2));

      return {
        productId: item.productId,
        variantId: item.variantId || null,
        name,
        sku,
        price: unitPrice,
        quantity: item.quantity,
        total: itemTotal,
        originalPrice,
        discountAmount,
        pricingSource,
        campaignRef,
        bundleGroupId,
        bundleInstanceId,
        lineKey: item.lineKey || null,
      };
    });

    const subtotal = parseFloat(
      orderItems.reduce((s, i) => s + i.total, 0).toFixed(2),
    );
    const savedAccountingAddress =
      !addressData && addressId
        ? await prisma.address.findFirst({
            where: { id: addressId, userId },
            select: {
              pathaoCityId: true,
              pathaoZoneId: true,
              pathaoAreaId: true,
              phone: true,
              street1: true,
              street2: true,
              city: true,
            },
          })
        : null;

    if (!addressData && addressId) {
      if (!savedAccountingAddress) {
        return NextResponse.json(
          {
            error: "Shipping address not found.",
            code: "SHIPPING_ADDRESS_NOT_FOUND",
          },
          { status: 400 },
        );
      }

      if (!normalizeBangladeshPhoneNumber(savedAccountingAddress.phone)) {
        return NextResponse.json(
          {
            error:
              "Saved shipping address has an invalid Bangladesh phone number.",
            code: "INVALID_SAVED_ADDRESS_PHONE",
          },
          { status: 400 },
        );
      }
    }

    if (addressData && !isExpressAddressOrder) {
      await verifyPathaoHomeDeliveryArea({
        pathaoZoneId: addressData.pathao_zone_id,
        pathaoAreaId: addressData.pathao_area_id,
        selectedAreaName: addressData.area,
      });
    } else if (savedAccountingAddress) {
      await verifyPathaoHomeDeliveryArea({
        pathaoZoneId: savedAccountingAddress.pathaoZoneId,
        pathaoAreaId: savedAccountingAddress.pathaoAreaId,
      });
    }

    const deliveryAccounting = await resolveOrderDeliveryAccounting({
      items: items.map((item) => ({
        productId: item.productId,
        variantId: item.variantId ?? null,
        quantity: item.quantity,
      })),
      products,
      variants,
      address: addressData ?? savedAccountingAddress,
      subtotal,
      couponCode,
      client: {
        shippingCost,
        customerDeliveryCharge,
        courierDeliveryCharge,
        deliveryDiscountAmount: clientDeliveryDiscountAmount,
        deliveryPricingSource: clientDeliveryPricingSource,
        deliveryOfferType: clientDeliveryOfferType,
        deliveryOfferProductId: clientDeliveryOfferProductId ?? null,
        deliveryOfferBadgeText: clientDeliveryOfferBadgeText ?? null,
      },
    });
    const shippingCostNum = deliveryAccounting.shippingCost;
    const taxAmount = 0;
    const customerPhone =
      addressData?.phoneNumber ??
      savedAccountingAddress?.phone ??
      customerForTracking?.phone ??
      null;
    const checkoutPhones = [
      customerForTracking?.phone,
      addressData?.phoneNumber,
      addressData?.phone,
      savedAccountingAddress?.phone,
    ];
    const regularSubtotal = parseFloat(
      orderItems
        .filter((item) => item.pricingSource !== "FLASH_DEAL" && item.pricingSource !== "BUNDLE")
        .reduce((s, i) => s + i.total, 0)
        .toFixed(2),
    );
    const bundleSubtotal = parseFloat(
      orderItems
        .filter((item) => item.pricingSource === "BUNDLE")
        .reduce((s, i) => s + i.total, 0)
        .toFixed(2),
    );

    const couponValidation = await validateCouponForOrder({
      prisma,
      userId,
      couponCode,
      subtotal,
      eligibleSubtotal: regularSubtotal,
      bundleSubtotal,
      shippingCost: shippingCostNum,
      phoneNumber: customerPhone,
      phoneNumbers: checkoutPhones,
    });
    const discountAmount = couponValidation.discountAmount;
    const total = parseFloat(
      Math.max(0, subtotal + shippingCostNum - discountAmount).toFixed(2),
    );

    if (total <= 0) {
      throw new OrderValidationError(
        "Order payable total must be greater than zero.",
        "INVALID_ORDER_TOTAL",
        400,
      );
    }

    // Cryptographic Price Quote & Expiry Protection (Master Spec Section 11.1)
    const quoteAddress = {
      pathaoCityId: addressData?.pathao_city_id ?? savedAccountingAddress?.pathaoCityId ?? null,
      pathaoZoneId: addressData?.pathao_zone_id ?? savedAccountingAddress?.pathaoZoneId ?? null,
      pathaoAreaId: addressData?.pathao_area_id ?? savedAccountingAddress?.pathaoAreaId ?? null,
      street1: addressData?.streetAddress ?? savedAccountingAddress?.street1 ?? null,
      phoneNumber: customerPhone,
    };

    if (priceChanged || priceQuoteToken) {
      if (priceQuoteToken) {
        const verifyResult = verifyPriceQuoteToken(priceQuoteToken, {
          userId,
          items: orderItems,
          address: quoteAddress,
          couponCode,
          subtotal,
          discountAmount,
          shippingCost: shippingCostNum,
          total,
        });

        if (!verifyResult.valid) {
          if (verifyResult.reason === "EXPIRED") {
            return NextResponse.json(
              {
                error: "QUOTE_EXPIRED",
                code: "QUOTE_EXPIRED",
                message:
                  "মূল্য নির্ধারণের সময়সীমা (১০ মিনিট) শেষ হয়ে গেছে। অনুগ্রহ করে নতুন করে কনফার্ম করুন।",
              },
              { status: 400 },
            );
          }
          return NextResponse.json(
            {
              error: "QUOTE_INVALID",
              code: "QUOTE_INVALID",
              message: verifyResult.error,
            },
            { status: 400 },
          );
        }
      } else {
        const { token: newQuoteToken, payload: quotePayload } = createPriceQuoteToken({
          userId,
          items: orderItems,
          address: quoteAddress,
          couponCode,
          subtotal,
          discountAmount,
          shippingCost: shippingCostNum,
          total,
        });

        return NextResponse.json(
          {
            error: "PRICE_CHANGED",
            code: "PRICE_CHANGED",
            status: "REVISION_REQUIRED",
            message:
              "ফ্ল্যাশ ডিলের মেয়াদ বা পণ্যের মূল্যে পরিবর্তন হওয়ায় মূল্য আপডেট করা হয়েছে। অনুগ্রহ করে সংশোধিত মূল্য যাচাই করে কনফার্ম করুন।",
            priceQuoteToken: newQuoteToken,
            changes: priceChanges,
            quote: {
              quoteId: quotePayload.quoteId,
              expiresAt: new Date(quotePayload.exp * 1000).toISOString(),
              items: orderItems.map((i) => ({
                lineKey: i.lineKey || null,
                productId: i.productId,
                variantId: i.variantId || null,
                name: i.name,
                quantity: i.quantity,
                unitPrice: i.price,
                lineTotal: i.total,
                pricingSource: i.pricingSource,
              })),
              subtotal,
              couponDiscount: discountAmount,
              shippingCost: shippingCostNum,
              grandTotal: total,
            },
          },
          { status: 409 },
        );
      }
    }
    const notifyItems = orderItems.map((orderItem) => {
      const product = productMap.get(orderItem.productId)!;
      const variant = orderItem.variantId ? variantMap.get(orderItem.variantId) : null;

      return {
        name: product.name,
        variant: formatVariantForNotification(variant),
        quantity: orderItem.quantity,
        unitPrice: orderItem.price,
        total: orderItem.total,
      };
    });
    const orderAttribution = readOrderAttribution(request, { userId });
    const orderTrackingExclusion = buildOrderTrackingExclusionData({
      request,
      email: customerForTracking?.email ?? undefined,
      phones: [
        customerForTracking?.phone,
        addressData?.phoneNumber,
        addressData?.phone,
        savedAccountingAddress?.phone,
      ],
    });

    // 6. Single transaction: resolve address → create order → reserve/finalize stock → clear cart
    const order = await prisma.$transaction(async (tx) => {
      // 6a. Resolve shipping address
      let resolvedAddressId: string | null = null;

      if (addressId) {
        const dbAddr = await tx.address.findFirst({
          where: { id: addressId, userId },
        });
        if (!dbAddr) {
          throw new Error("SHIPPING_ADDRESS_NOT_FOUND");
        }
        resolvedAddressId = dbAddr.id;
      }

      if (!resolvedAddressId && addressData) {
        const rawFullName = (addressData.fullName || addressData.firstName || "").trim();
        let firstName = rawFullName;
        let lastName = (addressData.lastName || "").trim();
        if (!lastName && rawFullName) {
          const parts = rawFullName.split(/\s+/);
          if (parts.length > 1) {
            lastName = parts.pop() || "";
            firstName = parts.join(" ");
          }
        }

        const created = await tx.address.create({
          data: {
            userId,
            firstName,
            lastName,
            phone: addressData.phoneNumber,
            street1: addressData.streetAddress || addressData.area || addressData.zone || addressData.city,
            street2: addressData.area ? `${addressData.zone}, ${addressData.area}` : addressData.zone,
            city: addressData.city,
            state:
              addressData.provinceRegion ||
              addressData.state ||
              addressData.city,
            postalCode: addressData.postalCode || "",
            country: addressData.country || "Bangladesh",
            pathaoCityId: addressData.pathao_city_id ?? null,
            pathaoZoneId: addressData.pathao_zone_id ?? null,
            pathaoAreaId: addressData.pathao_area_id ?? null,
            isDefault: false,
            type: "SHIPPING",
          },
        });
        resolvedAddressId = created.id;
      }

      if (!resolvedAddressId) {
        throw new Error("SHIPPING_ADDRESS_REQUIRED");
      }

      if (couponValidation.code) {
        if (
          couponValidation.perUserLimit !== null &&
          couponValidation.perUserLimit > 0
        ) {
          const rawPhones = [
            customerForTracking?.phone,
            addressData?.phoneNumber,
            addressData?.phone,
            savedAccountingAddress?.phone,
          ].filter((p): p is string => Boolean(p && typeof p === "string" && p.trim()));

          const phoneCandidates = Array.from(
            new Set(rawPhones.flatMap((p) => getBangladeshPhoneVariations(p))),
          );

          const userConditions: Prisma.OrderWhereInput[] = [{ userId }];
          if (phoneCandidates.length > 0) {
            userConditions.push({
              shippingAddress: {
                phone: { in: phoneCandidates },
              },
            });
            userConditions.push({
              user: {
                phone: { in: phoneCandidates },
              },
            });
          }

          const userCouponUseCount = await tx.order.count({
            where: {
              couponCode: couponValidation.code,
              status: { notIn: ["CANCELLED", "PAYMENT_EXPIRED"] },
              OR: userConditions,
            },
          });
          if (userCouponUseCount >= couponValidation.perUserLimit) {
            throw new Error("COUPON_USER_LIMIT_REACHED");
          }
        }

        if (couponValidation.couponId) {
          const couponUpdate = await tx.coupon.updateMany({
            where:
              couponValidation.usageLimit !== null
                ? {
                    id: couponValidation.couponId,
                    usageCount: { lt: couponValidation.usageLimit },
                  }
                : { id: couponValidation.couponId },
            data: { usageCount: { increment: 1 } },
          });

          if (couponUpdate.count !== 1) {
            throw new Error("COUPON_USAGE_LIMIT_REACHED");
          }
        } else if (couponValidation.usageLimit !== null) {
          const totalCouponUseCount = await tx.order.count({
            where: {
              couponCode: couponValidation.code,
              status: { notIn: ["CANCELLED", "PAYMENT_EXPIRED"] },
            },
          });
          if (totalCouponUseCount >= couponValidation.usageLimit) {
            throw new Error("COUPON_USAGE_LIMIT_REACHED");
          }
        }
      }

      // 6b. Unique daily order number
      const orderNumber = await generateDailyOrderNumber(tx);

      // 6c. Create order
      const newOrder = await tx.order.create({
        data: {
          orderNumber,
          userId,
          addressId: resolvedAddressId,
          status: isOnlinePaymentOrder
            ? ONLINE_PAYMENT_PENDING_ORDER_STATUS
            : "PENDING",
          confirmationStatus: "PENDING",
          paymentStatus: ONLINE_PAYMENT_INITIAL_STATUS,
          paymentMethod,
          paymentExpiresAt: onlinePaymentExpiresAt,
          stockReservedAt: isOnlinePaymentOrder ? orderLifecycleNow : null,
          stockFinalizedAt: isOnlinePaymentOrder ? null : orderLifecycleNow,
          subtotal,
          shippingCost: shippingCostNum,
          courierDeliveryCharge: deliveryAccounting.courierDeliveryCharge,
          deliveryDiscountAmount: deliveryAccounting.deliveryDiscountAmount,
          deliveryPricingSource: deliveryAccounting.deliveryPricingSource,
          deliveryOfferType: deliveryAccounting.deliveryOfferType,
          deliveryOfferProductId: deliveryAccounting.deliveryOfferProductId,
          deliveryOfferBadgeText: deliveryAccounting.deliveryOfferBadgeText,
          shippingMethod: shippingMethod || null,
          taxAmount,
          discountAmount,
          total,
          advancePaidAmount: 0,
          codCollectionAmount: isCodOrder ? Math.round(total) : 0,
          pathaoAmountToCollect: null,
          codPolicyApplied: isCodOrder ? "STANDARD_COD" : "FULL_ONLINE",
          codCalculatedAt: orderLifecycleNow,
          pathaoBookingStatus: "READY",
          couponCode: couponValidation.code,
          couponDiscount: discountAmount > 0 ? discountAmount : null,
          checkoutIdempotencyKey,
          checkoutPayloadHash,
          customerNote:
            [
              customerNote,
              isExpressAddressOrder ? "Express checkout (Pathao zone pending admin mapping)" : null,
              deliveryAccounting.pricingNote,
            ]
              .filter(Boolean)
              .join(" | ") || null,
          ...orderAttribution,
          ...(() => {
            const abParts: string[] = [];
            if (sanitizedCheckoutFlow) abParts.push(sanitizedCheckoutFlow);
            if (funnelVariant && funnelVariant !== sanitizedCheckoutFlow) {
              abParts.push(`ph_funnel:${funnelVariant}`);
            }
            const suffix = abParts.join("|");
            if (!suffix) return {};
            const base = orderAttribution.abVariant?.trim();
            if (!base) return { abVariant: suffix.slice(0, 100) };
            const maxBaseLen = Math.max(0, 100 - suffix.length - 1);
            const trimmedBase = maxBaseLen > 0 ? base.slice(0, maxBaseLen) : "";
            return { abVariant: trimmedBase ? `${trimmedBase}|${suffix}` : suffix.slice(0, 100) };
          })(),
          ...orderTrackingExclusion,
          items: {
            create: orderItems.map((i) => ({
              productId: i.productId,
              variantId: i.variantId || null,
              name: i.name,
              sku: i.sku,
              price: i.price,
              quantity: i.quantity,
              total: i.total,
              originalPrice: i.originalPrice,
              discountAmount: i.discountAmount,
              pricingSource: i.pricingSource,
              campaignRef: i.campaignRef,
              bundleGroupId: i.bundleGroupId,
              bundleInstanceId: i.bundleInstanceId,
            })),
          },
        },
      });

      // 6d. Persist one immutable first-party attribution snapshot in the same transaction.
      await snapshotOrderAttributionInTransaction(tx as unknown as AttributionDb, {
        orderId: newOrder.id,
        customerId: userId,
        visitorId: orderAttribution.anonymousVisitorId,
        fbp: orderAttribution.fbp,
        fbc: orderAttribution.fbc,
        utmSource: orderAttribution.utmSource,
        utmMedium: orderAttribution.utmMedium,
        utmCampaign: orderAttribution.utmCampaign,
        utmTerm: orderAttribution.utmTerm,
        utmContent: orderAttribution.utmContent,
        landingPage: orderAttribution.campaignSourceUrl ?? orderAttribution.firstLandingUrl,
        consentState: orderAttribution.trackingConsent,
        total: total.toString(),
        currency: 'BDT',
        createdAt: newOrder.createdAt,
      });

      // 6e. Stock handling
      // COD orders are confirmed immediately, so stock is finalized now.
      // bKash/Nagad orders reserve stock briefly and finalize only after verified payment.
      if (isOnlinePaymentOrder) {
        await reserveOnlineOrderStockInTransaction(
          tx,
          orderItems,
          productMap,
          variantMap,
        );
      } else {
        await decrementCodOrderStockInTransaction(tx, orderItems, productMap, variantMap);
      }

      // 6f. Atomic campaign usage reservation / confirmation (uses server-resolved orderItems)
      await reserveCampaignUsageInTransaction(tx, {
        items: orderItems,
        userId,
        phone: customerPhone,
        orderId: newOrder.id,
        isOnlinePayment: isOnlinePaymentOrder,
        reservedUntil: onlinePaymentExpiresAt,
      });

      // 6f. Product analytics: order counters are updated in the same DB transaction
      // so backend product analytics never shows an order without matching product metrics.
      await recordProductOrderCreatedInTransaction(tx, orderItems, undefined, {
        skip: Boolean(orderTrackingExclusion.isTest),
        reason: orderTrackingExclusion.trackingFilteredReason ?? undefined,
      });

      // 6g. Clear user cart (authenticated accounts only, skipped for express buy-now/inline orders)
      if (isAuthenticatedCheckout && !preserveCart) {
        await tx.cartItem.deleteMany({ where: { userId } });
      }

      return newOrder;
    });

    after(() =>
      captureOrderLifecycleToPostHog({
        orderId: order.id,
        event: "order_created",
        source: sanitizedCheckoutFlow || "storefront_checkout",
      })
    );

    // Trigger event-driven Meta Catalog sync for ordered product IDs (debounced 60s, cache invalidated immediately)
    const affectedProductIds = orderItems.map((item) => item.productId).filter(Boolean);
    if (affectedProductIds.length > 0) {
      void triggerEventDrivenCatalogSync({
        productIds: affectedProductIds,
        reason: 'checkout_order_completed',
      });
    }

    // Pathao delivery is not created here - it triggers after Telegram admin confirmation.
    // Online payment orders notify admin only after verified payment finalizes stock.
    if (!isOnlinePaymentOrder) {
      const resolvedAddress = order.addressId
        ? await prisma.address.findUnique({
            where: { id: order.addressId },
            select: {
              firstName: true,
              lastName: true,
              phone: true,
              city: true,
              street2: true,
              street1: true,
            },
          })
        : null;

      try {
        await enqueueOrderTelegramNotification({
          type: "standard_order",
          sourceRoute: "/api/orders",
          order: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerName: resolvedAddress
            ? `${resolvedAddress.firstName} ${resolvedAddress.lastName}`.trim()
            : "N/A",
          customerPhone: resolvedAddress?.phone || "N/A",
          address: {
            city: resolvedAddress?.city || "N/A",
            zone: resolvedAddress?.street2 || null,
            area: addressData ? (addressData.streetAddress || null) : (resolvedAddress?.street1 || null),
          },
          items: notifyItems,
          subtotal,
          shippingCost: shippingCostNum,
          courierDeliveryCharge: deliveryAccounting.courierDeliveryCharge,
          deliveryDiscountAmount: deliveryAccounting.deliveryDiscountAmount,
          deliveryPricingSource: deliveryAccounting.deliveryPricingSource,
          deliveryOfferType: deliveryAccounting.deliveryOfferType,
          deliveryOfferBadgeText: deliveryAccounting.deliveryOfferBadgeText,
          total,
          paymentMethod,
        },
        });
      } catch (notifyErr) {
        console.error("Telegram notification failed in /api/orders:", notifyErr);
      }
    }

    const orderRes = NextResponse.json(
      buildCheckoutOrderResponse({
        id: order.id,
        orderNumber: order.orderNumber,
        total: order.total,
        paymentMethod: order.paymentMethod,
        shippingCost: order.shippingCost,
        courierDeliveryCharge: order.courierDeliveryCharge,
        deliveryDiscountAmount: order.deliveryDiscountAmount,
        deliveryPricingSource: order.deliveryPricingSource,
        deliveryOfferType: order.deliveryOfferType,
        deliveryOfferProductId: order.deliveryOfferProductId,
        deliveryOfferBadgeText: order.deliveryOfferBadgeText,
      }),
    );
    if (!isAuthenticatedCheckout && isOnlinePaymentOrder) {
      attachGuestPaymentSessionCookie(orderRes, { orderId: order.id, userId });
    }
    return orderRes;
  } catch (error) {
    console.error("POST /api/orders error:", error);

    if (error instanceof CheckoutIdempotencyError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002" &&
      idempotencyReplayContext
    ) {
      const existingOrder = await prisma.order.findFirst({
        where: {
          userId: idempotencyReplayContext.userId,
          checkoutIdempotencyKey:
            idempotencyReplayContext.checkoutIdempotencyKey,
        },
        select: checkoutOrderResponseSelect,
      });

      if (
        existingOrder?.checkoutPayloadHash ===
        idempotencyReplayContext.checkoutPayloadHash
      ) {
        const p2002Res = NextResponse.json(
          buildCheckoutOrderResponse(existingOrder, { idempotentReplay: true }),
        );
        if (isCanonicalOnlinePaymentMethod(existingOrder.paymentMethod)) {
          attachGuestPaymentSessionCookie(p2002Res, {
            orderId: existingOrder.id,
            userId: idempotencyReplayContext.userId,
          });
        }
        return p2002Res;
      }
    }

    if (
      error instanceof OrderValidationError ||
      error instanceof CouponValidationError ||
      error instanceof PathaoAreaAvailabilityError
    ) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }

    if (error instanceof Error) {
      if (error.message === "SHIPPING_ADDRESS_REQUIRED") {
        return NextResponse.json(
          {
            error: "Shipping address not found. Please add an address first.",
            code: "SHIPPING_ADDRESS_REQUIRED",
          },
          { status: 400 },
        );
      }
      if (error.message === "SHIPPING_ADDRESS_NOT_FOUND") {
        return NextResponse.json(
          {
            error: "Shipping address not found.",
            code: "SHIPPING_ADDRESS_NOT_FOUND",
          },
          { status: 400 },
        );
      }
      if (
        error.message === "ONLINE_STOCK_RESERVATION_FAILED" ||
        error.message === "COD_STOCK_DECREMENT_FAILED"
      ) {
        return NextResponse.json(
          {
            error: "Stock is no longer available for one or more selected items.",
            code: error.message,
          },
          { status: 409 },
        );
      }
      if (error.message === "COUPON_USER_LIMIT_REACHED") {
        return NextResponse.json(
          {
            error: "Coupon usage limit reached for this account.",
            code: "COUPON_USER_LIMIT_REACHED",
          },
          { status: 409 },
        );
      }
      if (error.message === "COUPON_USAGE_LIMIT_REACHED") {
        return NextResponse.json(
          {
            error: "Coupon usage limit reached.",
            code: "COUPON_USAGE_LIMIT_REACHED",
          },
          { status: 409 },
        );
      }
      if (error.message.includes("Unique constraint")) {
        return NextResponse.json(
          {
            error: "Duplicate order. Please refresh and try again.",
            code: "DUPLICATE_ORDER",
          },
          { status: 409 },
        );
      }
    }

    return NextResponse.json(
      { error: "Failed to place order. Please try again." },
      { status: 500 },
    );
  }
}

// ─── GET /api/orders ──────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
    const limit = Math.min(50, parseInt(searchParams.get("limit") || "10"));
    const skip = (page - 1) * limit;
    const status = searchParams.get("status")?.toUpperCase();

    // Validate status against enum
    const validStatuses = Object.values(OrderStatus);
    const orderStatus =
      status && validStatuses.includes(status as OrderStatus)
        ? (status as OrderStatus)
        : undefined;

    const where: Prisma.OrderWhereInput = {
      userId,
      ...(orderStatus ? { status: orderStatus } : {}),
    };

    const [orders, totalCount] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          items: {
            include: {
              product: {
                select: {
                  id: true,
                  name: true,
                  images: { take: 1, orderBy: { sortOrder: "asc" } },
                },
              },
            },
          },
          shippingAddress: true,
          payments: true,
        },
      }),
      prisma.order.count({ where }),
    ]);

    return NextResponse.json({
      orders,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (error) {
    console.error("GET /api/orders error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
