"use client";

import { useCart } from "@/contexts/CartContext";
import { useAuth } from "@/contexts/AuthContext";
import { useDeliveryLocation } from "@/contexts/DeliveryLocationContext";
import { useOfferEngine } from "@/contexts/OfferEngineContext";
import { useState, useRef, Suspense, useMemo, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowLeft,
  MapPin,
  CreditCard,
  ShoppingBag,
  Check,
  ShieldCheck,
  Truck,
  Sparkles,
  ChevronRight,
  ChevronDown,
  AlertCircle,
  Plus,
  Minus,
  Trash2,
  Lock,
  Search,
  X,
} from "lucide-react";
import { formatPrice } from "@/utils/currency";
import { Button } from "@/components/ui/Button";
import { OfferSlot } from "@/components/offer/OfferSlot";
import {
  trackAddPaymentInfo,
  trackAddShippingInfo,
  trackInitiateCheckout,
} from "@/lib/tracking/ecommerce";
import {
  getPostHogBrowserIdentity,
  getPostHogFeatureFlag,
  normalizeCheckoutFunnelMode,
} from "@/lib/tracking/posthog-client";
import {
  CHECKOUT_FUNNEL_FLAG_KEY,
  readPersistedCheckoutFunnel,
} from "@/components/checkout/express/useCheckoutFunnelMode";
import { isAnyCommerceDebugEnabled, updateCommerceDebugSnapshot } from "@/lib/tracking/commerce-debug-store";
import type { DeliveryQuoteResponse } from "@/types/delivery-quote";
import {
  PriceRevisionConsentModal,
  type PriceChangeItem,
  type PriceRevisionQuote,
} from "@/components/checkout/PriceRevisionConsentModal";

type DeliveryOption = {
  id: number;
  name: string;
};

type DeliveryAreaOption = DeliveryOption & {
  homeDeliveryAvailable?: boolean;
  pickupAvailable?: boolean;
};

type ShippingFormState = {
  fullName: string;
  phoneNumber: string;
  city: string;
  zone: string;
  area: string;
  streetAddress: string;
  pathao_city_id: number | null;
  pathao_zone_id: number | null;
  pathao_area_id: number | null;
};

function formatCustomerDeliveryCharge(amount: number) {
  return amount <= 0 ? "Free Delivery" : formatPrice(amount);
}

function getDeliveryOfferMessage(quote: DeliveryQuoteResponse | null) {
  if (!quote) return null;
  const discountAmount = Number(quote.deliveryDiscountAmount ?? 0);
  const badgeText =
    quote.deliveryOfferBadgeText || quote.appliedDeliveryOffer?.badgeText;

  if (discountAmount > 0) {
    return `${badgeText || "Delivery offer applied"} · Saved ${formatPrice(discountAmount)}`;
  }

  if (quote.deliveryPricingSource === "PRODUCT_OFFER" && badgeText) {
    return badgeText;
  }

  return null;
}

function persistLastOrderDebug(meta: {
  orderId: string | null;
  orderNumber: string | null;
  paymentMethod: string;
  total: number;
}) {
  try {
    const orderMeta = JSON.stringify({
      ...meta,
      ts: Date.now(),
    });
    sessionStorage.setItem("mb_last_order_debug", orderMeta);
    localStorage.setItem("mb_last_order_debug", orderMeta);
  } catch {}
}

function createCheckoutIdempotencyKey() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }

  return `checkout-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

const BN_DIGITS_MAP: Record<string, string> = {
  "\u09E6": "0",
  "\u09E7": "1",
  "\u09E8": "2",
  "\u09E9": "3",
  "\u09EA": "4",
  "\u09EB": "5",
  "\u09EC": "6",
  "\u09ED": "7",
  "\u09EE": "8",
  "\u09EF": "9",
};

function sanitizePhoneInput(value: string) {
  const ascii = value.replace(/[\u09E6-\u09EF]/g, (ch) => BN_DIGITS_MAP[ch] ?? ch);
  let digits = ascii.replace(/\D/g, "");
  if (digits.startsWith("00880")) digits = digits.slice(2);
  if (digits.startsWith("88001") && digits.length >= 14) return digits.slice(3, 14);
  if (digits.startsWith("8801") && digits.length >= 13) return "0" + digits.slice(3, 13);
  if (digits.startsWith("8801") && digits.length > 4) return "0" + digits.slice(3, 13);
  if (/^1[3-9]\d{8}$/.test(digits)) return "0" + digits;
  if (digits.startsWith("01")) return digits.slice(0, 11);
  return digits.slice(0, 11);
}

function normalizeBdMobileNumber(value: string) {
  const cleaned = sanitizePhoneInput(value);
  if (/^1[3-9]\d{8}$/.test(cleaned)) return "0" + cleaned;
  return cleaned;
}

function isValidBdMobileNumber(value: string) {
  return /^01[3-9]\d{8}$/.test(normalizeBdMobileNumber(value));
}

export type CheckoutFieldKey =
  | "fullName"
  | "phoneNumber"
  | "city"
  | "zone"
  | "area"
  | "streetAddress";

export type CheckoutFieldErrors = Partial<Record<CheckoutFieldKey, string>>;
type CheckoutTouchedFields = Partial<Record<CheckoutFieldKey, boolean>>;

type CartItemWithWeight = {
  weight?: number | string | null;
  weightKg?: number | string | null;
  shippingWeight?: number | string | null;
  shippingWeightKg?: number | string | null;
};

function normalizeWeightKg(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return null;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue <= 0) return null;
  return numericValue > 20 ? numericValue / 1000 : numericValue;
}

function getCartItemWeightKg(item: CartItemWithWeight) {
  return (
    normalizeWeightKg(item.shippingWeightKg) ??
    normalizeWeightKg(item.shippingWeight) ??
    normalizeWeightKg(item.weightKg) ??
    normalizeWeightKg(item.weight) ??
    0.1
  );
}

function getFriendlyCheckoutError(data: unknown) {
  if (!data || typeof data !== "object") {
    return "Something went wrong. Please try again.";
  }

  const payload = data as {
    code?: unknown;
    error?: unknown;
    message?: unknown;
  };
  const code = typeof payload.code === "string" ? payload.code : "";
  const rawMessage =
    typeof payload.error === "string"
      ? payload.error
      : typeof payload.message === "string"
        ? payload.message
        : "";

  if (code === "CAMPAIGN_LIMIT_EXCEEDED" || code === "PHONE_REQUIRED_FOR_CAMPAIGN") {
    return rawMessage;
  }

  if (code === "IDEMPOTENCY_PAYLOAD_MISMATCH") {
    return "Cart or address details changed. Please review and place order again.";
  }

  if (code === "PATHAO_HOME_DELIVERY_UNAVAILABLE") {
    return "Home delivery is not available in the selected area. Please select another area.";
  }

  if (code === "PATHAO_AREA_ZONE_MISMATCH") {
    return "Selected area does not match the selected zone. Please re-select.";
  }

  if (code === "INVALID_ORDER_TOTAL") {
    return "Order total must be greater than ৳0 to place an order.";
  }

  if (rawMessage.toLowerCase().includes("phone")) {
    return "Please enter a valid 11-digit Bangladesh mobile number (01XXXXXXXXX).";
  }

  if (rawMessage.toLowerCase().includes("street")) {
    return "Please enter your street address.";
  }

  return rawMessage || "Something went wrong. Please try again.";
}

function normalizeDeliveryOptions(value: unknown): DeliveryOption[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((option) => {
      if (!option || typeof option !== "object") return null;
      const candidate = option as { id?: unknown; name?: unknown };
      const id = Number(candidate.id);
      const name =
        typeof candidate.name === "string" ? candidate.name.trim() : "";
      return Number.isFinite(id) && name ? { id, name } : null;
    })
    .filter((option): option is DeliveryOption => Boolean(option));
}

function normalizeDeliveryAreas(value: unknown): DeliveryAreaOption[] {
  if (!Array.isArray(value)) return [];

  const areas: DeliveryAreaOption[] = [];
  for (const option of value) {
    if (!option || typeof option !== "object") continue;
    const candidate = option as {
      id?: unknown;
      name?: unknown;
      homeDeliveryAvailable?: unknown;
      pickupAvailable?: unknown;
    };
    const id = Number(candidate.id);
    const name =
      typeof candidate.name === "string" ? candidate.name.trim() : "";
    if (!Number.isFinite(id) || !name) continue;
    areas.push({
      id,
      name,
      homeDeliveryAvailable: Boolean(candidate.homeDeliveryAvailable),
      pickupAvailable: Boolean(candidate.pickupAvailable),
    });
  }
  return areas;
}

function CheckoutContent() {
  const router = useRouter();
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const _searchParams = useSearchParams();
  const { user } = useAuth();
  const {
    items,
    subtotal,
    discount,
    promoCode,
    appliedPromoRule,
    applyPromoCode,
    removePromoCode,
    selectedPaymentMethod,
    setSelectedPaymentMethod,
    paymentMethods,
    updateQuantity,
    removeItem,
    clearCart,
    cartLoading,
    cartHydrated,
  } = useCart();
  const { savedLocation, saveLocation } = useDeliveryLocation();
  const { freeDelivery, couponsEnabled, coupons: activeOfferCoupons } = useOfferEngine();
  const [promoInput, setPromoInput] = useState("");
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);

  const [, setExpandedSection] = useState<
    "address" | "payment" | "summary" | null
  >("address");
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [isRedirectingAfterOrder, setIsRedirectingAfterOrder] = useState(false);
  const [priceRevisionQuote, setPriceRevisionQuote] = useState<PriceRevisionQuote | null>(null);
  const [priceQuoteToken, setPriceQuoteToken] = useState<string | null>(null);
  const [priceChanges, setPriceChanges] = useState<PriceChangeItem[]>([]);
  const [showPriceRevisionModal, setShowPriceRevisionModal] = useState(false);
  const [shippingForm, setShippingForm] = useState<ShippingFormState>({
    fullName: "",
    phoneNumber: "",
    city: "",
    zone: "",
    area: "",
    streetAddress: "",
    pathao_city_id: null,
    pathao_zone_id: null,
    pathao_area_id: null,
  });
  const [cities, setCities] = useState<DeliveryOption[]>([]);
  const [zones, setZones] = useState<DeliveryOption[]>([]);
  const [areas, setAreas] = useState<DeliveryAreaOption[]>([]);
  const [areasLoadedForZoneId, setAreasLoadedForZoneId] = useState<number | null>(null);
  const [locationLoading, setLocationLoading] = useState<
    "cities" | "zones" | "areas" | null
  >(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [deliveryCharge, setDeliveryCharge] = useState<number>(0);
  const [deliveryQuote, setDeliveryQuote] =
    useState<DeliveryQuoteResponse | null>(null);
  const [deliveryState, setDeliveryState] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliveryHardError, setDeliveryHardError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [touchedFields, setTouchedFields] = useState<CheckoutTouchedFields>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Focus states for Floating Labels
  const [focusedField, setFocusedField] = useState<CheckoutFieldKey | null>(null);

  // Searchable Dropdown Open / Query States
  const [openDropdown, setOpenDropdown] = useState<"city" | "zone" | "area" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  const submittingOrderRef = useRef(false);
  const checkoutIdempotencyKeyRef = useRef<string | null>(null);
  const initiateCheckoutTrackedRef = useRef(false);
  const shippingInfoTrackedRef = useRef(false);
  const paymentInfoTrackedRef = useRef(false);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
        setSearchQuery("");
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const shippingQuoteItems = useMemo(
    () =>
      items.map((item) => ({
        productId: item.productId ?? item.id,
        variantId: item.variantId ?? null,
        quantity: item.quantity,
      })),
    [items],
  );

  const estimatedTotalWeightKg = useMemo(
    () =>
      Number(
        items
          .reduce(
            (sum, item) =>
              sum + Math.max(1, item.quantity) * getCartItemWeightKg(item),
            0,
          )
          .toFixed(3),
      ),
    [items],
  );

  const normalizedShippingPhone = normalizeBdMobileNumber(
    shippingForm.phoneNumber,
  );

  const selectedArea = useMemo(
    () => areas.find((area) => area.id === shippingForm.pathao_area_id) ?? null,
    [areas, shippingForm.pathao_area_id],
  );

  const hasLoadedAreasForZone = Boolean(
    shippingForm.pathao_zone_id &&
    areasLoadedForZoneId === shippingForm.pathao_zone_id &&
    locationLoading !== "areas",
  );

  const isZoneWithoutAreas = Boolean(
    hasLoadedAreasForZone && areas.length === 0,
  );

  const isAreaListPending = Boolean(
    shippingForm.pathao_zone_id &&
    (locationLoading === "areas" ||
      (!hasLoadedAreasForZone && !locationError) ||
      (shippingForm.pathao_area_id && !selectedArea && areas.length === 0)),
  );

  const selectedAreaHomeDeliveryAvailable = isZoneWithoutAreas
    ? true
    : Boolean(selectedArea?.homeDeliveryAvailable);

  const hasDeliveryLocation = Boolean(
    shippingForm.pathao_city_id &&
    shippingForm.pathao_zone_id &&
    (isZoneWithoutAreas ||
      (shippingForm.pathao_area_id && selectedAreaHomeDeliveryAvailable)),
  );

  const hasRequiredShippingFields = Boolean(
    shippingForm.fullName.trim() &&
    isValidBdMobileNumber(normalizedShippingPhone) &&
    shippingForm.city.trim() &&
    shippingForm.zone.trim() &&
    (isZoneWithoutAreas || shippingForm.area.trim()) &&
    shippingForm.streetAddress.trim().length >= 3 &&
    hasDeliveryLocation,
  );

  const isCheckoutCityDhaka =
    shippingForm.pathao_city_id === 1 ||
    shippingForm.city.trim().toLowerCase().includes("dhaka");
  const hasSelectedCity = Boolean(shippingForm.pathao_city_id || shippingForm.city.trim());
  const hasProductFreeDelivery =
    deliveryQuote?.deliveryOfferType === "FREE" ||
    items.some((item) => Boolean((item as { hasFreeDelivery?: boolean }).hasFreeDelivery));

  const normalizedAppliedPromo = promoCode.trim().toUpperCase();
  const isRuleFreeShip = (c: {
    code?: string | null;
    isActive?: boolean;
    type?: string;
    value?: number;
    minSubtotal?: number;
  } | null | undefined) =>
    Boolean(
      c &&
        c.code &&
        c.code.trim().toUpperCase() === normalizedAppliedPromo &&
        c.isActive !== false &&
        (c.type === "free_shipping" ||
          (normalizedAppliedPromo === "FREESHIP" && (Number(c.value) || 0) <= 0)) &&
        (!c.minSubtotal || subtotal >= c.minSubtotal),
    );
  const isAdminFreeShipApplied =
    couponsEnabled &&
    Boolean(normalizedAppliedPromo) &&
    (isRuleFreeShip(appliedPromoRule) || activeOfferCoupons.some((c) => isRuleFreeShip(c)));

  const checkoutFreeDeliveryUnlocked =
    hasProductFreeDelivery ||
    subtotal >= freeDelivery.nationwideThreshold ||
    (hasSelectedCity && isCheckoutCityDhaka && subtotal >= freeDelivery.dhakaThreshold) ||
    isAdminFreeShipApplied;

  const subsidizedThreshold = freeDelivery.outsideDhakaSubsidizedThreshold ?? 0;
  const subsidizedFee = freeDelivery.outsideDhakaSubsidizedFee;
  const isOutsideDhakaSubsidized =
    !checkoutFreeDeliveryUnlocked &&
    hasSelectedCity &&
    !isCheckoutCityDhaka &&
    subsidizedThreshold > 0 &&
    typeof subsidizedFee === "number" &&
    subtotal >= subsidizedThreshold;

  const fallbackDeliveryEstimate = isCheckoutCityDhaka
    ? (freeDelivery.fallbackDhakaFee ?? 80)
    : (freeDelivery.fallbackOutsideDhakaFee ?? 130);
  const resolvedBaseDelivery =
    deliveryState === "success"
      ? deliveryCharge
      : deliveryState === "error" && hasDeliveryLocation
        ? fallbackDeliveryEstimate
        : deliveryCharge;

  const effectiveDeliveryCharge = checkoutFreeDeliveryUnlocked
    ? 0
    : isOutsideDhakaSubsidized && typeof subsidizedFee === "number" && hasDeliveryLocation
      ? Math.min(resolvedBaseDelivery || fallbackDeliveryEstimate, subsidizedFee)
      : resolvedBaseDelivery;

  const checkoutItemsValue = Math.max(0, Number((subtotal - discount).toFixed(2)));
  const trackedCheckoutValue = checkoutItemsValue > 0 ? checkoutItemsValue : subtotal;
  const finalTotal = Math.max(0, subtotal - discount) + effectiveDeliveryCharge;
  const deliveryOfferMessage = checkoutFreeDeliveryUnlocked
    ? subtotal >= freeDelivery.nationwideThreshold
      ? `Free Nationwide Delivery unlocked (\u09F3${freeDelivery.nationwideThreshold}+ order)`
      : hasSelectedCity && isCheckoutCityDhaka && subtotal >= freeDelivery.dhakaThreshold
        ? `Free Dhaka Delivery unlocked (\u09F3${freeDelivery.dhakaThreshold}+ order)`
        : isAdminFreeShipApplied
          ? "Free Shipping coupon applied"
          : getDeliveryOfferMessage(deliveryQuote)
    : isOutsideDhakaSubsidized && typeof subsidizedFee === "number"
      ? `Subsidized Outside Dhaka delivery applied (\u09F3${subsidizedFee})`
      : getDeliveryOfferMessage(deliveryQuote);

  const fieldErrors = useMemo<CheckoutFieldErrors>(() => {
    const errors: CheckoutFieldErrors = {};

    if (!shippingForm.fullName.trim()) {
      errors.fullName = "Please enter your full name.";
    }

    if (!isValidBdMobileNumber(normalizedShippingPhone)) {
      errors.phoneNumber = "Please enter a valid 11-digit BD mobile number (e.g. 017XXXXXXXX).";
    }

    if (!shippingForm.pathao_city_id) {
      errors.city = "Please select your city.";
    }

    if (!shippingForm.pathao_zone_id) {
      errors.zone = "Please select your zone / thana.";
    }

    if (!isZoneWithoutAreas) {
      if (!shippingForm.pathao_area_id) {
        errors.area = "Please select your delivery area.";
      } else if (selectedArea && !selectedArea.homeDeliveryAvailable) {
        errors.area = "Home delivery is not available in this area.";
      } else if (!selectedArea && !isAreaListPending && areas.length > 0) {
        errors.area = "Please re-select your delivery area.";
      }
    }

    if (shippingForm.streetAddress.trim().length < 3) {
      errors.streetAddress = "Please enter your house, road & street address.";
    }

    return errors;
  }, [areas.length, isAreaListPending, isZoneWithoutAreas, normalizedShippingPhone, selectedArea, shippingForm]);

  const visibleFieldErrors = useMemo<CheckoutFieldErrors>(() => {
    const visibleErrors: CheckoutFieldErrors = {};
    (
      [
        "fullName",
        "phoneNumber",
        "city",
        "zone",
        "area",
        "streetAddress",
      ] as CheckoutFieldKey[]
    ).forEach((field) => {
      if (fieldErrors[field] && (submitAttempted || touchedFields[field])) {
        visibleErrors[field] = fieldErrors[field];
      }
    });
    return visibleErrors;
  }, [fieldErrors, submitAttempted, touchedFields]);

  const checkoutBlockReason = useMemo(() => {
    if (items.length === 0) return "Your cart is empty";
    const firstFieldError = Object.values(fieldErrors)[0];
    if (firstFieldError) return firstFieldError;
    if (!selectedPaymentMethod) return "Please select a payment method.";
    if (isAreaListPending) return "Verifying delivery area...";
    if (deliveryHardError) return deliveryHardError;
    if (deliveryState === "loading" && !checkoutFreeDeliveryUnlocked) {
      return "Calculating delivery charge...";
    }
    if (deliveryState === "idle" && !checkoutFreeDeliveryUnlocked && !hasDeliveryLocation) {
      return "Please select your delivery city, zone, and area.";
    }
    if (finalTotal <= 0) {
      return "Order total must be greater than ৳0 to place an order.";
    }
    return null;
  }, [checkoutFreeDeliveryUnlocked, deliveryHardError, deliveryState, fieldErrors, finalTotal, hasDeliveryLocation, isAreaListPending, items.length, selectedPaymentMethod]);

  const placeOrderDisabled =
    isPlacingOrder ||
    items.length === 0 ||
    !selectedPaymentMethod ||
    finalTotal <= 0 ||
    (deliveryState === "loading" && !checkoutFreeDeliveryUnlocked);

  const orderButtonLabel = useMemo(() => {
    if (isPlacingOrder) {
      return selectedPaymentMethod?.type === "cod"
        ? "Placing order..."
        : `Preparing ${selectedPaymentMethod?.name || "payment"}...`;
    }
    if (checkoutBlockReason) return "Complete checkout details";
    if (selectedPaymentMethod?.type === "cod") return "Confirm Order";
    return `Pay with ${selectedPaymentMethod?.name || "Payment"}`;
  }, [checkoutBlockReason, isPlacingOrder, selectedPaymentMethod]);

  const markFieldTouched = (field: CheckoutFieldKey) => {
    setTouchedFields((current) => ({ ...current, [field]: true }));
  };

  const markBeginCheckout = () => {
    if (
      initiateCheckoutTrackedRef.current ||
      items.length === 0 ||
      trackedCheckoutValue <= 0
    )
      return;
    initiateCheckoutTrackedRef.current = true;
    trackInitiateCheckout(items, trackedCheckoutValue, {
      coupon: promoCode || undefined,
      discount: discount > 0 ? discount : undefined,
      checkoutFlow: "universal_checkout",
    });
  };

  // Invalidate stale quote token & idempotency key whenever order inputs change
  useEffect(() => {
    checkoutIdempotencyKeyRef.current = null;
    setPriceQuoteToken(null);
    setPriceRevisionQuote(null);
    setPriceChanges([]);
  }, [
    items,
    promoCode,
    selectedPaymentMethod?.type,
    shippingForm.fullName,
    shippingForm.phoneNumber,
    shippingForm.pathao_city_id,
    shippingForm.pathao_zone_id,
    shippingForm.pathao_area_id,
    shippingForm.streetAddress,
    effectiveDeliveryCharge,
  ]);

  useEffect(() => {
    if (!isAnyCommerceDebugEnabled()) return;
    const ph = getPostHogBrowserIdentity();
    updateCommerceDebugSnapshot("checkout", {
      mode: "universal_checkout",
      itemCount: items.reduce((s, i) => s + i.quantity, 0),
      subtotal,
      couponCode: promoCode || null,
      discount,
      shippingCost: effectiveDeliveryCharge,
      finalTotal,
      paymentMethod: selectedPaymentMethod?.type ?? null,
      freeDeliveryUnlocked: checkoutFreeDeliveryUnlocked,
      idempotencyKeyPresent: Boolean(checkoutIdempotencyKeyRef.current),
      posthogHeadersAttached: Boolean(ph.distinctId),
      updatedAt: new Date().toISOString(),
    });
  }, [
    checkoutFreeDeliveryUnlocked,
    discount,
    effectiveDeliveryCharge,
    finalTotal,
    items,
    promoCode,
    selectedPaymentMethod?.type,
    subtotal,
  ]);

  // Fire InitiateCheckout once cart hydration completes on /checkout with items
  useEffect(() => {
    if (!cartHydrated || initiateCheckoutTrackedRef.current || items.length === 0 || trackedCheckoutValue <= 0)
      return;
    initiateCheckoutTrackedRef.current = true;
    trackInitiateCheckout(items, trackedCheckoutValue, {
      coupon: promoCode || undefined,
      discount: discount > 0 ? discount : undefined,
      checkoutFlow: "universal_checkout",
    });
  }, [cartHydrated, discount, items, promoCode, trackedCheckoutValue]);

  const trackShippingInfoOnce = () => {
    if (
      shippingInfoTrackedRef.current ||
      !hasRequiredShippingFields ||
      items.length === 0 ||
      trackedCheckoutValue <= 0
    ) {
      return;
    }
    shippingInfoTrackedRef.current = true;
    trackAddShippingInfo(items, trackedCheckoutValue, "Pathao Home Delivery", {
      shipping: effectiveDeliveryCharge,
      coupon: promoCode || undefined,
      discount: discount > 0 ? discount : undefined,
      checkoutFlow: "universal_checkout",
    });
  };

  useEffect(() => {
    const shippingRateReady =
      deliveryState === "success" ||
      checkoutFreeDeliveryUnlocked ||
      (deliveryState === "error" && !deliveryHardError);
    if (
      shippingInfoTrackedRef.current ||
      !hasRequiredShippingFields ||
      !shippingRateReady ||
      items.length === 0 ||
      trackedCheckoutValue <= 0
    ) {
      return;
    }

    shippingInfoTrackedRef.current = true;
    trackAddShippingInfo(items, trackedCheckoutValue, "Pathao Home Delivery", {
      shipping: effectiveDeliveryCharge,
      coupon: promoCode || undefined,
      discount: discount > 0 ? discount : undefined,
      checkoutFlow: "universal_checkout",
    });
  }, [
    checkoutFreeDeliveryUnlocked,
    deliveryHardError,
    deliveryState,
    discount,
    effectiveDeliveryCharge,
    hasRequiredShippingFields,
    items,
    promoCode,
    trackedCheckoutValue,
  ]);

  const trackPaymentInfoOnce = (paymentMethod = selectedPaymentMethod) => {
    if (
      paymentInfoTrackedRef.current ||
      !paymentMethod ||
      items.length === 0 ||
      trackedCheckoutValue <= 0
    ) {
      return;
    }

    paymentInfoTrackedRef.current = true;
    trackAddPaymentInfo(items, trackedCheckoutValue, paymentMethod.type, {
      shipping: effectiveDeliveryCharge,
      coupon: promoCode || undefined,
      discount: discount > 0 ? discount : undefined,
      checkoutFlow: "universal_checkout",
    });
  };

  useEffect(() => {
    if (!user) return;
    setShippingForm((current) => ({
      ...current,
      fullName:
        current.fullName ||
        [user.firstName, user.lastName].filter(Boolean).join(" "),
      phoneNumber: current.phoneNumber || sanitizePhoneInput(user.phone || ""),
    }));
  }, [user]);

  // Auto-fill from DeliveryLocationContext (saved via "Deliver to" flyout)
  const hasAutoFilledLocationRef = useRef(false);
  useEffect(() => {
    if (!savedLocation || hasAutoFilledLocationRef.current) return;
    hasAutoFilledLocationRef.current = true;

    setShippingForm((current) => ({
      fullName: current.fullName || savedLocation.fullName || "",
      phoneNumber: current.phoneNumber || sanitizePhoneInput(savedLocation.phoneNumber || ""),
      city: current.city || savedLocation.city || "",
      zone: current.zone || savedLocation.zone || "",
      area: current.area || savedLocation.area || "",
      streetAddress: current.streetAddress || savedLocation.streetAddress || "",
      pathao_city_id: current.pathao_city_id ?? savedLocation.pathao_city_id,
      pathao_zone_id: current.pathao_zone_id ?? savedLocation.pathao_zone_id,
      pathao_area_id: current.pathao_area_id ?? savedLocation.pathao_area_id,
    }));
  }, [savedLocation]);

  useEffect(() => {
    let isCancelled = false;
    const controller = new AbortController();

    const loadCities = async () => {
      setLocationLoading("cities");
      setLocationError(null);
      try {
        const response = await fetch("/api/shipping/pathao/cities", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Could not load cities");
        const data = await response.json();
        if (!isCancelled) setCities(normalizeDeliveryOptions(data));
      } catch {
        if (!isCancelled && !controller.signal.aborted) {
          setCities([]);
          setLocationError("Could not load delivery cities. Please retry.");
        }
      } finally {
        if (!isCancelled) setLocationLoading(null);
      }
    };

    void loadCities();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!shippingForm.pathao_city_id) {
      setZones([]);
      setAreas([]);
      return;
    }

    let isCancelled = false;
    const controller = new AbortController();

    const loadZones = async () => {
      setLocationLoading("zones");
      setLocationError(null);
      try {
        const response = await fetch(
          `/api/shipping/pathao/zones?city_id=${shippingForm.pathao_city_id}`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error("Could not load zones");
        const data = await response.json();
        if (!isCancelled) setZones(normalizeDeliveryOptions(data));
      } catch {
        if (!isCancelled && !controller.signal.aborted) {
          setZones([]);
          setLocationError("Could not load zones for this city.");
        }
      } finally {
        if (!isCancelled) setLocationLoading(null);
      }
    };

    void loadZones();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [shippingForm.pathao_city_id]);

  useEffect(() => {
    if (!shippingForm.pathao_zone_id) {
      setAreas([]);
      setAreasLoadedForZoneId(null);
      return;
    }

    const currentZoneId = shippingForm.pathao_zone_id;
    let isCancelled = false;
    const controller = new AbortController();

    const loadAreas = async () => {
      setLocationLoading("areas");
      setAreasLoadedForZoneId(null);
      setLocationError(null);
      try {
        const response = await fetch(
          `/api/shipping/pathao/areas?zone_id=${currentZoneId}`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error("Could not load areas");
        const data = await response.json();
        if (!isCancelled) {
          const nextAreas = normalizeDeliveryAreas(data);
          setAreas(nextAreas);
          setAreasLoadedForZoneId(currentZoneId);
          if (nextAreas.length === 0) {
            setShippingForm((current) =>
              current.pathao_zone_id === currentZoneId
                ? { ...current, area: "", pathao_area_id: null }
                : current,
            );
          }
        }
      } catch {
        if (!isCancelled && !controller.signal.aborted) {
          setAreas([]);
          setLocationError("Could not load areas for this zone.");
        }
      } finally {
        if (!isCancelled) setLocationLoading(null);
      }
    };

    void loadAreas();
    return () => {
      isCancelled = true;
      controller.abort();
    };
  }, [shippingForm.pathao_zone_id]);

  useEffect(() => {
    if (!items.length || !hasDeliveryLocation || estimatedTotalWeightKg <= 0) {
      setDeliveryCharge(0);
      setDeliveryQuote(null);
      setDeliveryState("idle");
      setDeliveryError(null);
      setDeliveryHardError(null);
      return;
    }

    let isCancelled = false;
    const abortController = new AbortController();

    const quoteDeliveryCharge = async () => {
      setDeliveryState("loading");
      setDeliveryQuote(null);
      setDeliveryError(null);
      setDeliveryHardError(null);
      try {
        const response = await fetch("/api/shipping/pathao/price", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: shippingQuoteItems,
            totalWeightKg: estimatedTotalWeightKg,
            address: {
              pathao_city_id: shippingForm.pathao_city_id,
              pathao_zone_id: shippingForm.pathao_zone_id,
              pathao_area_id: shippingForm.pathao_area_id,
            },
          }),
          signal: abortController.signal,
        });

        if (!response.ok) {
          const errPayload = await response.json().catch(() => null);
          if (response.status === 400 && errPayload && typeof errPayload.error === "string") {
            let hardMessage: string | null = null;
            if (errPayload.error === "PATHAO_WEIGHT_OUT_OF_RANGE") {
              hardMessage =
                typeof errPayload.message === "string"
                  ? errPayload.message
                  : "Parcel weight exceeds courier limit (10kg). Please split your order.";
            } else if (
              errPayload.error === "PATHAO_PRICE_PRODUCT_NOT_FOUND" ||
              errPayload.error === "PATHAO_PRICE_VARIANT_INVALID"
            ) {
              hardMessage =
                "One or more items in your cart are unavailable. Please refresh your cart.";
            }
            if (hardMessage && !isCancelled) {
              setDeliveryCharge(0);
              setDeliveryQuote(null);
              setDeliveryHardError(hardMessage);
              setDeliveryError(hardMessage);
              setDeliveryState("error");
              return;
            }
          }
          throw new Error("Failed to quote delivery");
        }

        const data = (await response.json()) as DeliveryQuoteResponse;
        const customerDeliveryCharge =
          data.customerDeliveryCharge ?? data.shippingCharge;
        if (typeof customerDeliveryCharge !== "number") {
          throw new Error("Invalid delivery quote response");
        }

        if (!isCancelled) {
          setDeliveryCharge(customerDeliveryCharge);
          setDeliveryQuote(data);
          setDeliveryState("success");
        }
      } catch {
        if (!isCancelled && !abortController.signal.aborted) {
          setDeliveryCharge(0);
          setDeliveryQuote(null);
          setDeliveryState("error");
          setDeliveryError("Delivery calculation failed. Please re-check address.");
        }
      }
    };

    void quoteDeliveryCharge();
    return () => {
      isCancelled = true;
      abortController.abort();
    };
  }, [
    items.length,
    hasDeliveryLocation,
    shippingQuoteItems,
    estimatedTotalWeightKg,
    shippingForm.pathao_city_id,
    shippingForm.pathao_zone_id,
    shippingForm.pathao_area_id,
  ]);

  const submitOrder = async (
    sessionUserId?: string,
    quoteTokenOverride?: string,
  ) => {
    if (submittingOrderRef.current) return;
    markBeginCheckout();
    setSubmitAttempted(true);
    setCheckoutError(null);

    if (checkoutBlockReason) {
      setCheckoutError(checkoutBlockReason);
      if (finalTotal > 0) {
        setExpandedSection("address");
      }
      const firstErrKey = (
        ["fullName", "phoneNumber", "city", "zone", "area", "streetAddress"] as CheckoutFieldKey[]
      ).find((k) => Boolean(fieldErrors[k]));
      if (firstErrKey && typeof document !== "undefined") {
        const idMap: Record<CheckoutFieldKey, string> = {
          fullName: "checkout-full-name",
          phoneNumber: "checkout-phone",
          city: "checkout-city",
          zone: "checkout-zone",
          area: "checkout-area",
          streetAddress: "checkout-street-address",
        };
        const el = document.getElementById(idMap[firstErrKey]);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          if (typeof el.focus === "function") el.focus({ preventScroll: true });
        }
      }
      return;
    }

    if (
      !hasRequiredShippingFields ||
      !selectedAreaHomeDeliveryAvailable ||
      !selectedPaymentMethod
    ) {
      setCheckoutError("Home delivery is not available in the selected area");
      setExpandedSection("address");
      return;
    }

    trackShippingInfoOnce();
    trackPaymentInfoOnce();

    // Persist verified checkout address back to DeliveryLocationContext
    if (shippingForm.city && shippingForm.pathao_city_id) {
      saveLocation({
        fullName: shippingForm.fullName.trim(),
        phoneNumber: normalizedShippingPhone,
        city: shippingForm.city.trim(),
        zone: shippingForm.zone.trim(),
        area: shippingForm.area.trim(),
        streetAddress: shippingForm.streetAddress.trim(),
        pathao_city_id: shippingForm.pathao_city_id,
        pathao_zone_id: shippingForm.pathao_zone_id,
        pathao_area_id: shippingForm.pathao_area_id,
      });
    }

    submittingOrderRef.current = true;
    setIsPlacingOrder(true);

    const idempotencyKey =
      checkoutIdempotencyKeyRef.current || createCheckoutIdempotencyKey();
    checkoutIdempotencyKeyRef.current = idempotencyKey;

    const phIdentity = getPostHogBrowserIdentity();
    const persistedFunnel = readPersistedCheckoutFunnel();
    const resolvedFunnelVariant =
      persistedFunnel?.mode ??
      normalizeCheckoutFunnelMode(
        getPostHogFeatureFlag(CHECKOUT_FUNNEL_FLAG_KEY, { sendEvent: false })
      );

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
          ...(phIdentity.distinctId ? { "X-POSTHOG-DISTINCT-ID": phIdentity.distinctId } : {}),
          ...(phIdentity.sessionId ? { "X-POSTHOG-SESSION-ID": phIdentity.sessionId } : {}),
        },
        credentials: "include",
        body: JSON.stringify({
          checkoutFlow: "universal_checkout",
          ...(resolvedFunnelVariant ? { funnelVariant: resolvedFunnelVariant } : {}),
          priceQuoteToken: quoteTokenOverride || priceQuoteToken || undefined,
          items: items.map((item) => ({
            productId: item.productId ?? item.id,
            variantId: item.variantId ?? undefined,
            quantity: item.quantity,
            lineKey: item.lineKey ?? undefined,
            pricingSource: item.pricingSource ?? 'REGULAR',
            campaignRef: item.campaignRef ?? undefined,
            bundleId: item.bundleId ?? undefined,
            bundleGroupId: item.bundleGroupId ?? undefined,
            bundleInstanceId: item.bundleInstanceId ?? undefined,
            price: typeof item.price === 'number' ? item.price : undefined,
          })),
          addressData: {
            fullName: shippingForm.fullName.trim(),
            phoneNumber: normalizedShippingPhone,
            address: shippingForm.area.trim() || shippingForm.zone.trim(),
            area: shippingForm.area.trim(),
            streetAddress: shippingForm.streetAddress.trim(),
            street1: shippingForm.streetAddress.trim(),
            zone: shippingForm.zone.trim(),
            city: shippingForm.city.trim(),
            provinceRegion: shippingForm.city.trim(),
            landmark: "",
            pathao_city_id: shippingForm.pathao_city_id,
            pathao_zone_id: shippingForm.pathao_zone_id,
            pathao_area_id: isZoneWithoutAreas ? null : shippingForm.pathao_area_id,
          },
          paymentMethod: selectedPaymentMethod.type,
          couponCode: promoCode || undefined,
          shippingCost: effectiveDeliveryCharge,
          customerDeliveryCharge: effectiveDeliveryCharge,
          courierDeliveryCharge: deliveryQuote?.courierDeliveryCharge ?? (deliveryState === "error" ? fallbackDeliveryEstimate : null),
          deliveryDiscountAmount: Math.max(
            0,
            (deliveryQuote?.courierDeliveryCharge ?? resolvedBaseDelivery) - effectiveDeliveryCharge,
          ),
          deliveryPricingSource:
            deliveryQuote?.deliveryPricingSource ?? (deliveryState === "error" ? "FALLBACK" : "PATHAO"),
          deliveryOfferType: checkoutFreeDeliveryUnlocked
            ? "FREE"
            : isOutsideDhakaSubsidized
              ? "FIXED"
              : (deliveryQuote?.deliveryOfferType ?? "DEFAULT"),
          deliveryOfferProductId: deliveryQuote?.deliveryOfferProductId ?? null,
          deliveryOfferBadgeText: checkoutFreeDeliveryUnlocked
            ? "Free Delivery Offer"
            : isOutsideDhakaSubsidized
              ? `Subsidized Delivery (\u09F3${subsidizedFee})`
              : (deliveryQuote?.deliveryOfferBadgeText ?? null),
          shippingMethod: "pathao",
          customerNote: "",
          sessionUserId,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (res.status === 409 && data.code === "PRICE_CHANGED") {
          setPriceRevisionQuote(data.quote || null);
          setPriceQuoteToken(data.priceQuoteToken || null);
          setPriceChanges(Array.isArray(data.changes) ? data.changes : []);
          setShowPriceRevisionModal(true);
          return;
        }

        checkoutIdempotencyKeyRef.current = null;
        setCheckoutError(getFriendlyCheckoutError(data));
        return;
      }

      const nextURL =
        data.paymentStep?.redirectURL ||
        data.redirectURL ||
        "/checkout/order-confirmed";
      checkoutIdempotencyKeyRef.current = null;
      persistLastOrderDebug({
        orderId: data.order?.id || data.orderId || null,
        orderNumber: data.order?.orderNumber || data.orderNumber || null,
        paymentMethod: selectedPaymentMethod.type,
        total: finalTotal,
      });
      setIsRedirectingAfterOrder(true);
      if (selectedPaymentMethod.type === "cod") {
        await clearCart();
      }
      router.replace(nextURL);
    } catch {
      setCheckoutError(
        "Network connection failed. Please check your internet and try again.",
      );
    } finally {
      submittingOrderRef.current = false;
      setIsPlacingOrder(false);
    }
  };

  const handlePlaceOrder = async () => {
    await submitOrder();
  };

  const handleAcceptPriceRevision = async (token: string) => {
    setShowPriceRevisionModal(false);
    setPriceQuoteToken(token);
    await submitOrder(user?.id, token);
  };

  const handleCityChange = (cityId: string) => {
    markBeginCheckout();
    const selectedCity = cities.find((city) => String(city.id) === cityId);
    setShippingForm((current) => ({
      ...current,
      city: selectedCity ? selectedCity.name : "",
      zone: "",
      area: "",
      pathao_city_id: selectedCity ? selectedCity.id : null,
      pathao_zone_id: null,
      pathao_area_id: null,
    }));
  };

  const handleZoneChange = (zoneId: string) => {
    const selectedZone = zones.find((zone) => String(zone.id) === zoneId);
    setShippingForm((current) => ({
      ...current,
      zone: selectedZone ? selectedZone.name : "",
      area: "",
      pathao_zone_id: selectedZone ? selectedZone.id : null,
      pathao_area_id: null,
    }));
  };

  const handleAreaChange = (areaId: string) => {
    const selectedAreaCandidate = areas.find((area) => String(area.id) === areaId);
    setShippingForm((current) => ({
      ...current,
      area: selectedAreaCandidate ? selectedAreaCandidate.name : "",
      pathao_area_id: selectedAreaCandidate ? selectedAreaCandidate.id : null,
    }));
  };

  const handleQuantityChange = (itemId: string, nextQuantity: number) => {
    if (nextQuantity <= 0) {
      void removeItem(itemId);
    } else {
      void updateQuantity(itemId, nextQuantity);
    }
  };

  // Filtered dropdown options based on search query
  const filteredCities = useMemo(() => {
    if (!searchQuery.trim()) return cities;
    return cities.filter((c) =>
      c.name.toLowerCase().includes(searchQuery.toLowerCase()),
    );
  }, [cities, searchQuery]);

  const filteredZones = useMemo(() => {
    if (!searchQuery.trim()) return zones;
    return zones.filter((z) =>
      z.name.toLowerCase().includes(searchQuery.toLowerCase()),
    );
  }, [zones, searchQuery]);

  const filteredAreas = useMemo(() => {
    if (!searchQuery.trim()) return areas;
    return areas.filter((a) =>
      a.name.toLowerCase().includes(searchQuery.toLowerCase()),
    );
  }, [areas, searchQuery]);

  if (isRedirectingAfterOrder) {
    return (
      <div className="min-h-screen bg-[#FAF6F2] flex flex-col items-center justify-center gap-3 px-4 text-[#2D1F18]">
        <div className="h-9 w-9 border-4 border-[#984B29] border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-semibold">Order confirmed! Redirecting...</p>
      </div>
    );
  }

  if (!cartHydrated || (cartLoading && items.length === 0)) {
    return (
      <div className="min-h-screen bg-[#FAF6F2] flex flex-col items-center justify-center gap-3 px-4 text-[#2D1F18]">
        <div className="h-9 w-9 border-4 border-[#984B29] border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-medium text-[#7A6E65]">Loading your checkout...</p>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-[#FAF6F2] px-4 py-12 text-[#2D1F18]">
        <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center rounded-3xl bg-white p-8 text-center shadow-sm border border-[#EFE7DE]">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#EEF4EA] text-[#1C3A13]">
            <ShoppingBag size={36} aria-hidden="true" />
          </div>
          <h1 className="mt-6 text-2xl font-bold text-[#2D1F18]">Your Cart is Empty</h1>
          <p className="mt-2 text-sm text-[#7A6E65]">
            Looks like you haven&apos;t added any luxury Korean beauty products to your bag yet.
          </p>
          <Link
            href="/shop"
            className="mt-6 inline-flex h-12 min-h-[48px] w-full items-center justify-center rounded-[8px] border border-[#D4D4D4] bg-white px-6 text-base font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-[border-color,color,background-color,transform] duration-150 [@media(hover:hover)]:hover:border-[#1C3A13] [@media(hover:hover)]:hover:text-[#1C3A13] active:scale-[0.98] touch-manipulation"
          >
            Continue Shopping
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF6F2] pb-28 lg:pb-16 text-[#2D1F18]">


      {/* Top Clean Header */}
      <header className="sticky top-0 z-40 border-b border-[#EFE7DE] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <Link
            href="/shop"
            className="inline-flex min-h-11 items-center gap-2 rounded-[6px] px-2 text-sm font-medium text-[#5A615D] [@media(hover:hover)]:hover:text-[#1C3A13] transition-colors duration-150 touch-manipulation"
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span className="hidden sm:inline">Continue Shopping</span>
          </Link>

          <div className="text-center">
            <h1 className="text-lg font-bold tracking-tight text-[#2D1F18] sm:text-xl">
              Checkout
            </h1>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
            <ShieldCheck size={16} aria-hidden="true" />
            <span className="hidden sm:inline">100% Secure</span>
          </div>
        </div>
      </header>

      {/* Main 2-Column Responsive Layout */}
      <main id="main-content" className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-8 xl:gap-12">
          
          {/* Left Column: Delivery Details & Payment Method */}
          <div className="space-y-6">
            
            {/* Step 1: Delivery Information with Smooth Floating Labels & Searchable Selects */}
            <section
              aria-labelledby="delivery-heading"
              data-ph-mask="true"
              className="rounded-3xl border border-[#EFE7DE] bg-white p-6 shadow-sm sm:p-8"
              ref={dropdownRef}
            >
              <div className="flex items-center gap-3 border-b border-[#F4EFEA] pb-4">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FAF6F2] text-[#984B29] font-bold text-sm">
                  1
                </div>
                <div>
                  <h2 id="delivery-heading" className="text-lg font-bold text-[#2D1F18]">
                    Delivery Information
                  </h2>
                  <p className="text-xs text-[#7A6E65]">
                    Where should we send your authentic beauty order?
                  </p>
                </div>
              </div>

              {/* Scoped CSS override to completely kill browser focus-visible outline on checkout inputs */}
              <style dangerouslySetInnerHTML={{__html: `
                #checkout-full-name,
                #checkout-phone,
                #checkout-street-address {
                  outline: none !important;
                  outline-offset: 0 !important;
                  box-shadow: none !important;
                  border: none !important;
                }
                #checkout-full-name:focus-visible,
                #checkout-phone:focus-visible,
                #checkout-street-address:focus-visible,
                #checkout-full-name:focus,
                #checkout-phone:focus,
                #checkout-street-address:focus {
                  outline: none !important;
                  outline-offset: 0 !important;
                  box-shadow: none !important;
                  border: none !important;
                }
              `}} />

              <div className="mt-6 space-y-5">
                
                {/* 1. Full Name (Floating Label) */}
                <div className="relative">
                  <div
                    className={`relative rounded-2xl border transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] bg-white ${
                      visibleFieldErrors.fullName
                        ? "border-[#8B261D]"
                        : focusedField === "fullName"
                          ? "border-[#984B29]"
                          : "border-[#E2D9CF] hover:border-[#984B29]/60"
                    }`}
                  >
                    <input
                      id="checkout-full-name"
                      type="text"
                      style={{ outline: "none", boxShadow: "none" }}
                      value={shippingForm.fullName}
                      onFocus={() => {
                        setFocusedField("fullName");
                        markBeginCheckout();
                      }}
                      onBlur={() => {
                        setFocusedField(null);
                        markFieldTouched("fullName");
                      }}
                      onChange={(event) =>
                        setShippingForm((current) => ({
                          ...current,
                          fullName: event.target.value,
                        }))
                      }
                      placeholder={focusedField === "fullName" ? "Enter your full name" : ""}
                      aria-invalid={Boolean(fieldErrors.fullName)}
                      className="w-full rounded-2xl border-0 border-none bg-transparent px-4 py-3.5 text-sm text-[#2D1F18] outline-none shadow-none focus:outline-none focus:ring-0 focus-visible:outline-none placeholder:text-transparent focus:placeholder:text-[#B5AAA0]"
                    />
                    <label
                      htmlFor="checkout-full-name"
                      className={`pointer-events-none absolute transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] select-none ${
                        focusedField === "fullName" || shippingForm.fullName.trim()
                          ? "top-0 -translate-y-1/2 left-3.5 z-20 bg-white px-2 py-0.5 text-xs font-semibold leading-none " +
                            (visibleFieldErrors.fullName
                              ? "text-[#8B261D]"
                              : focusedField === "fullName"
                                ? "text-[#984B29]"
                                : "text-[#7A6E65]")
                          : "left-4 top-1/2 -translate-y-1/2 text-sm text-[#8C7E74]"
                      }`}
                    >
                      Full name
                    </label>
                  </div>
                  {visibleFieldErrors.fullName && (
                    <p className="mt-1 text-xs text-[#8B261D] flex items-center gap-1">
                      <AlertCircle size={13} /> {visibleFieldErrors.fullName}
                    </p>
                  )}
                </div>

                {/* 2. Phone Number with +880 (Floating Label) */}
                <div className="relative">
                  <div
                    className={`relative flex items-center rounded-2xl border transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] bg-white ${
                      visibleFieldErrors.phoneNumber
                        ? "border-[#8B261D]"
                        : focusedField === "phoneNumber"
                          ? "border-[#984B29]"
                          : "border-[#E2D9CF] hover:border-[#984B29]/60"
                    }`}
                  >
                    <div className="flex items-center pl-4 pr-2.5 text-xs font-bold text-[#7A6E65] border-r border-[#E2D9CF] select-none">
                      +88
                    </div>
                    <input
                      id="checkout-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      maxLength={20}
                      style={{ outline: "none", boxShadow: "none" }}
                      value={shippingForm.phoneNumber}
                      onFocus={() => {
                        setFocusedField("phoneNumber");
                        markBeginCheckout();
                      }}
                      onBlur={() => {
                        setFocusedField(null);
                        setShippingForm((current) => ({
                          ...current,
                          phoneNumber: normalizeBdMobileNumber(current.phoneNumber),
                        }));
                        markFieldTouched("phoneNumber");
                      }}
                      onChange={(event) =>
                        setShippingForm((current) => ({
                          ...current,
                          phoneNumber: sanitizePhoneInput(event.target.value),
                        }))
                      }
                      placeholder={focusedField === "phoneNumber" ? "017XXXXXXXX" : ""}
                      aria-invalid={Boolean(fieldErrors.phoneNumber)}
                      className="w-full rounded-2xl border-0 border-none bg-transparent px-3.5 py-3.5 text-sm text-[#2D1F18] outline-none shadow-none focus:outline-none focus:ring-0 focus-visible:outline-none placeholder:text-transparent focus:placeholder:text-[#B5AAA0]"
                    />
                    <label
                      htmlFor="checkout-phone"
                      className={`pointer-events-none absolute transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] select-none ${
                        focusedField === "phoneNumber" || shippingForm.phoneNumber.trim()
                          ? "top-0 -translate-y-1/2 left-3.5 z-20 bg-white px-2 py-0.5 text-xs font-semibold leading-none " +
                            (visibleFieldErrors.phoneNumber
                              ? "text-[#8B261D]"
                              : focusedField === "phoneNumber"
                                ? "text-[#984B29]"
                                : "text-[#7A6E65]")
                          : "left-[4.5rem] top-1/2 -translate-y-1/2 text-sm text-[#8C7E74]"
                      }`}
                    >
                      Phone number
                    </label>
                  </div>
                  {visibleFieldErrors.phoneNumber && (
                    <p className="mt-1 text-xs text-[#8B261D] flex items-center gap-1">
                      <AlertCircle size={13} /> {visibleFieldErrors.phoneNumber}
                    </p>
                  )}
                </div>

                {/* 3. Searchable Cascading Selects: City, Zone, Area (Floating Labels) */}
                <div className="grid gap-4 sm:grid-cols-3">
                  
                  {/* City Searchable Select */}
                  <div className="relative">
                    <div
                      onClick={() => {
                        setOpenDropdown(openDropdown === "city" ? null : "city");
                        setSearchQuery("");
                        markBeginCheckout();
                      }}
                      className={`relative flex items-center justify-between cursor-pointer rounded-2xl border px-3.5 py-3.5 transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] bg-white ${
                        visibleFieldErrors.city
                          ? "border-[#8B261D]"
                          : openDropdown === "city"
                            ? "border-[#984B29]"
                            : "border-[#E2D9CF] hover:border-[#984B29]/60"
                      }`}
                    >
                      <span className={`text-xs sm:text-sm truncate ${shippingForm.city ? "font-semibold text-[#2D1F18]" : "text-transparent"}`}>
                        {shippingForm.city || "City"}
                      </span>
                      <ChevronDown
                        size={16}
                        className={`text-[#7A6E65] transition-transform duration-200 ${openDropdown === "city" ? "rotate-180 text-[#984B29]" : ""}`}
                      />
                      <label
                        className={`pointer-events-none absolute transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] select-none ${
                          openDropdown === "city" || shippingForm.city
                            ? "top-0 -translate-y-1/2 left-3.5 z-20 bg-white px-2 py-0.5 text-xs font-semibold leading-none " +
                              (visibleFieldErrors.city
                                ? "text-[#8B261D]"
                                : openDropdown === "city"
                                  ? "text-[#984B29]"
                                  : "text-[#7A6E65]")
                            : "left-3.5 top-1/2 -translate-y-1/2 text-xs sm:text-sm text-[#8C7E74]"
                        }`}
                      >
                        {locationLoading === "cities" ? "Loading cities..." : "Select City"}
                      </label>
                    </div>

                    {/* Searchable Dropdown Popup */}
                    {openDropdown === "city" && (
                      <div className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-60 overflow-hidden rounded-2xl border border-[#E2D9CF] bg-white shadow-xl animate-in fade-in zoom-in-95 duration-150">
                        <div className="sticky top-0 z-10 border-b border-[#F4EFEA] bg-white p-2">
                          <div className="relative flex items-center">
                            <Search size={14} className="absolute left-2.5 text-[#7A6E65]" />
                            <input
                              type="text"
                              autoFocus
                              style={{ outline: "none", boxShadow: "none" }}
                              placeholder="Search city / district..."
                              value={searchQuery}
                              onChange={(e) => setSearchQuery(e.target.value)}
                              className="w-full rounded-xl border border-[#E2D9CF] bg-[#FDFBF9] py-2 pl-8 pr-3 text-base sm:text-xs text-[#2D1F18] outline-none focus:border-[#984B29]"
                            />
                            {searchQuery && (
                              <button
                                type="button"
                                onClick={() => setSearchQuery("")}
                                className="absolute right-2 text-gray-400 hover:text-gray-600"
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="max-h-48 overflow-y-auto p-1 text-xs">
                          {filteredCities.length === 0 ? (
                            <p className="py-4 text-center text-[#7A6E65]">No city found</p>
                          ) : (
                            filteredCities.map((city) => (
                              <div
                                key={city.id}
                                onClick={() => {
                                  handleCityChange(String(city.id));
                                  setOpenDropdown(null);
                                  setSearchQuery("");
                                }}
                                className={`flex items-center justify-between rounded-xl px-3 py-2 cursor-pointer transition ${
                                  shippingForm.pathao_city_id === city.id
                                    ? "bg-[#FAF6F2] font-bold text-[#984B29]"
                                    : "hover:bg-gray-50 text-[#2D1F18]"
                                }`}
                              >
                                <span>{city.name}</span>
                                {shippingForm.pathao_city_id === city.id && <Check size={14} />}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                    {visibleFieldErrors.city && (
                      <p className="mt-1 text-xs text-[#8B261D]">{visibleFieldErrors.city}</p>
                    )}
                    <select
                      id="checkout-city"
                      value={shippingForm.pathao_city_id ?? ""}
                      onChange={(e) => handleCityChange(e.target.value)}
                      className="sr-only"
                      tabIndex={-1}
                      aria-hidden="true"
                    >
                      <option value="">Loading cities...</option>
                      {cities.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>

                  {/* Zone Searchable Select */}
                  <div className="relative">
                    <div
                      onClick={() => {
                        if (!shippingForm.pathao_city_id || locationLoading === "zones") return;
                        setOpenDropdown(openDropdown === "zone" ? null : "zone");
                        setSearchQuery("");
                      }}
                      className={`relative flex items-center justify-between rounded-2xl border px-3.5 py-3.5 transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] ${
                        !shippingForm.pathao_city_id
                          ? "cursor-not-allowed bg-gray-50 opacity-60 border-[#E2D9CF]"
                          : "cursor-pointer bg-white " +
                            (visibleFieldErrors.zone
                              ? "border-[#8B261D]"
                              : openDropdown === "zone"
                                ? "border-[#984B29]"
                                : "border-[#E2D9CF] hover:border-[#984B29]/60")
                      }`}
                    >
                      <span className={`text-xs sm:text-sm truncate ${shippingForm.zone ? "font-semibold text-[#2D1F18]" : "text-transparent"}`}>
                        {shippingForm.zone || "Zone"}
                      </span>
                      <ChevronDown
                        size={16}
                        className={`text-[#7A6E65] transition-transform duration-200 ${openDropdown === "zone" ? "rotate-180 text-[#984B29]" : ""}`}
                      />
                      <label
                        className={`pointer-events-none absolute transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] select-none ${
                          openDropdown === "zone" || shippingForm.zone
                            ? "top-0 -translate-y-1/2 left-3.5 z-20 bg-white px-2 py-0.5 text-xs font-semibold leading-none " +
                              (visibleFieldErrors.zone
                                ? "text-[#8B261D]"
                                : openDropdown === "zone"
                                  ? "text-[#984B29]"
                                  : "text-[#7A6E65]")
                            : "left-3.5 top-1/2 -translate-y-1/2 text-xs sm:text-sm text-[#8C7E74]"
                        }`}
                      >
                        {locationLoading === "zones" ? "Loading zones..." : "Select Zone"}
                      </label>
                    </div>

                    {/* Searchable Dropdown Popup */}
                    {openDropdown === "zone" && (
                      <div className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-60 overflow-hidden rounded-2xl border border-[#E2D9CF] bg-white shadow-xl animate-in fade-in zoom-in-95 duration-150">
                        <div className="sticky top-0 z-10 border-b border-[#F4EFEA] bg-white p-2">
                          <div className="relative flex items-center">
                            <Search size={14} className="absolute left-2.5 text-[#7A6E65]" />
                            <input
                              type="text"
                              autoFocus
                              style={{ outline: "none", boxShadow: "none" }}
                              placeholder="Search zone / thana..."
                              value={searchQuery}
                              onChange={(e) => setSearchQuery(e.target.value)}
                              className="w-full rounded-xl border border-[#E2D9CF] bg-[#FDFBF9] py-2 pl-8 pr-3 text-base sm:text-xs text-[#2D1F18] outline-none focus:border-[#984B29]"
                            />
                            {searchQuery && (
                              <button
                                type="button"
                                onClick={() => setSearchQuery("")}
                                className="absolute right-2 text-gray-400 hover:text-gray-600"
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="max-h-48 overflow-y-auto p-1 text-xs">
                          {filteredZones.length === 0 ? (
                            <p className="py-4 text-center text-[#7A6E65]">No zone found</p>
                          ) : (
                            filteredZones.map((zone) => (
                              <div
                                key={zone.id}
                                onClick={() => {
                                  handleZoneChange(String(zone.id));
                                  setOpenDropdown(null);
                                  setSearchQuery("");
                                }}
                                className={`flex items-center justify-between rounded-xl px-3 py-2 cursor-pointer transition ${
                                  shippingForm.pathao_zone_id === zone.id
                                    ? "bg-[#FAF6F2] font-bold text-[#984B29]"
                                    : "hover:bg-gray-50 text-[#2D1F18]"
                                }`}
                              >
                                <span>{zone.name}</span>
                                {shippingForm.pathao_zone_id === zone.id && <Check size={14} />}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                    {visibleFieldErrors.zone && (
                      <p className="mt-1 text-xs text-[#8B261D]">{visibleFieldErrors.zone}</p>
                    )}
                    <select
                      id="checkout-zone"
                      value={shippingForm.pathao_zone_id ?? ""}
                      onChange={(e) => handleZoneChange(e.target.value)}
                      className="sr-only"
                      tabIndex={-1}
                      aria-hidden="true"
                    >
                      <option value="">Loading zones...</option>
                      {zones.map((z) => (
                        <option key={z.id} value={z.id}>{z.name}</option>
                      ))}
                    </select>
                  </div>

                  {/* Area Searchable Select */}
                  <div className="relative">
                    <div
                      onClick={() => {
                        if (!shippingForm.pathao_zone_id || locationLoading === "areas" || isZoneWithoutAreas) return;
                        setOpenDropdown(openDropdown === "area" ? null : "area");
                        setSearchQuery("");
                      }}
                      className={`relative flex items-center justify-between rounded-2xl border px-3.5 py-3.5 transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] ${
                        !shippingForm.pathao_zone_id || isZoneWithoutAreas
                          ? "cursor-not-allowed bg-gray-50 opacity-60 border-[#E2D9CF]"
                          : "cursor-pointer bg-white " +
                            (visibleFieldErrors.area
                              ? "border-[#8B261D]"
                              : openDropdown === "area"
                                ? "border-[#984B29]"
                                : "border-[#E2D9CF] hover:border-[#984B29]/60")
                      }`}
                    >
                      <span className={`text-xs sm:text-sm truncate ${shippingForm.area ? "font-semibold text-[#2D1F18]" : "text-transparent"}`}>
                        {shippingForm.area || "Area"}
                      </span>
                      <ChevronDown
                        size={16}
                        className={`text-[#7A6E65] transition-transform duration-200 ${openDropdown === "area" ? "rotate-180 text-[#984B29]" : ""}`}
                      />
                      <label
                        className={`pointer-events-none absolute transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] select-none ${
                          openDropdown === "area" || shippingForm.area
                            ? "top-0 -translate-y-1/2 left-3.5 z-20 bg-white px-2 py-0.5 text-xs font-semibold leading-none " +
                              (visibleFieldErrors.area
                                ? "text-[#8B261D]"
                                : openDropdown === "area"
                                  ? "text-[#984B29]"
                                  : "text-[#7A6E65]")
                            : "left-3.5 top-1/2 -translate-y-1/2 text-xs sm:text-sm text-[#8C7E74]"
                        }`}
                      >
                        {locationLoading === "areas" ? "Loading areas..." : isZoneWithoutAreas ? "No area required" : "Select Area"}
                      </label>
                    </div>

                    {/* Searchable Dropdown Popup */}
                    {openDropdown === "area" && (
                      <div className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-60 overflow-hidden rounded-2xl border border-[#E2D9CF] bg-white shadow-xl animate-in fade-in zoom-in-95 duration-150">
                        <div className="sticky top-0 z-10 border-b border-[#F4EFEA] bg-white p-2">
                          <div className="relative flex items-center">
                            <Search size={14} className="absolute left-2.5 text-[#7A6E65]" />
                            <input
                              type="text"
                              autoFocus
                              style={{ outline: "none", boxShadow: "none" }}
                              placeholder="Search area..."
                              value={searchQuery}
                              onChange={(e) => setSearchQuery(e.target.value)}
                              className="w-full rounded-xl border border-[#E2D9CF] bg-[#FDFBF9] py-2 pl-8 pr-3 text-base sm:text-xs text-[#2D1F18] outline-none focus:border-[#984B29]"
                            />
                            {searchQuery && (
                              <button
                                type="button"
                                onClick={() => setSearchQuery("")}
                                className="absolute right-2 text-gray-400 hover:text-gray-600"
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="max-h-48 overflow-y-auto p-1 text-xs">
                          {filteredAreas.length === 0 ? (
                            <p className="py-4 text-center text-[#7A6E65]">No area found</p>
                          ) : (
                            filteredAreas.map((area) => (
                              <div
                                key={area.id}
                                onClick={() => {
                                  if (!area.homeDeliveryAvailable) return;
                                  handleAreaChange(String(area.id));
                                  setOpenDropdown(null);
                                  setSearchQuery("");
                                }}
                                className={`flex items-center justify-between rounded-xl px-3 py-2 cursor-pointer transition ${
                                  !area.homeDeliveryAvailable
                                    ? "opacity-40 cursor-not-allowed text-gray-400"
                                    : shippingForm.pathao_area_id === area.id
                                      ? "bg-[#FAF6F2] font-bold text-[#984B29]"
                                      : "hover:bg-gray-50 text-[#2D1F18]"
                                }`}
                              >
                                <span>{area.name} {!area.homeDeliveryAvailable ? "(Unavailable)" : ""}</span>
                                {shippingForm.pathao_area_id === area.id && <Check size={14} />}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                    {visibleFieldErrors.area && (
                      <p className="mt-1 text-xs text-[#8B261D]">{visibleFieldErrors.area}</p>
                    )}
                    <select
                      id="checkout-area"
                      value={shippingForm.pathao_area_id ?? ""}
                      onChange={(e) => handleAreaChange(e.target.value)}
                      className="sr-only"
                      tabIndex={-1}
                      aria-hidden="true"
                    >
                      <option value="">Loading areas...</option>
                      {areas.map((area) => (
                        <option
                          key={area.id}
                          value={area.id}
                          disabled={!area.homeDeliveryAvailable}
                        >
                          {area.name} {!area.homeDeliveryAvailable ? "(Unavailable)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 4. Street Address (Floating Label) */}
                <div className="relative">
                  <div
                    className={`relative rounded-2xl border transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] bg-white ${
                      visibleFieldErrors.streetAddress
                        ? "border-[#8B261D]"
                        : focusedField === "streetAddress"
                          ? "border-[#984B29]"
                          : "border-[#E2D9CF] hover:border-[#984B29]/60"
                    }`}
                  >
                    <input
                      id="checkout-street-address"
                      type="text"
                      style={{ outline: "none", boxShadow: "none" }}
                      value={shippingForm.streetAddress}
                      onFocus={() => {
                        setFocusedField("streetAddress");
                        markBeginCheckout();
                      }}
                      onBlur={() => {
                        setFocusedField(null);
                        markFieldTouched("streetAddress");
                      }}
                      onChange={(event) =>
                        setShippingForm((current) => ({
                          ...current,
                          streetAddress: event.target.value,
                        }))
                      }
                      placeholder={focusedField === "streetAddress" ? "House, road, block, landmark" : ""}
                      className="w-full rounded-2xl border-0 border-none bg-transparent px-4 py-3.5 text-sm text-[#2D1F18] outline-none shadow-none focus:outline-none focus:ring-0 focus-visible:outline-none placeholder:text-transparent focus:placeholder:text-[#B5AAA0]"
                    />
                    <label
                      htmlFor="checkout-street-address"
                      className={`pointer-events-none absolute transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] select-none ${
                        focusedField === "streetAddress" || shippingForm.streetAddress.trim()
                          ? "top-0 -translate-y-1/2 left-3.5 z-20 bg-white px-2 py-0.5 text-xs font-semibold leading-none " +
                            (visibleFieldErrors.streetAddress
                              ? "text-[#8B261D]"
                              : focusedField === "streetAddress"
                                ? "text-[#984B29]"
                                : "text-[#7A6E65]")
                          : "left-4 top-1/2 -translate-y-1/2 text-sm text-[#8C7E74]"
                      }`}
                    >
                      Street address *
                    </label>
                  </div>
                  {visibleFieldErrors.streetAddress && (
                    <p className="mt-1 text-xs text-[#8B261D] flex items-center gap-1">
                      <AlertCircle size={13} /> {visibleFieldErrors.streetAddress}
                    </p>
                  )}
                </div>

                {locationError && (
                  <p className="text-xs text-[#8B261D] bg-[#FDF6F5] p-2.5 rounded-xl border border-[#F0D5D1]">
                    {locationError}
                  </p>
                )}
              </div>
            </section>

            {/* Step 2: Payment Method */}
            <section
              aria-labelledby="payment-heading"
              className="rounded-3xl border border-[#EFE7DE] bg-white p-6 shadow-sm sm:p-8"
            >
              <div className="flex items-center gap-3 border-b border-[#F4EFEA] pb-4">
                <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#EEF4EA] text-[#1C3A13] font-bold text-sm">
                  2
                </div>
                <div>
                  <h2 id="payment-heading" className="text-lg font-bold text-[#2D1F18]">
                    Payment Method
                  </h2>
                  <p className="text-xs text-[#7A6E65]">
                    Order will be created first, and payment pages open only after a valid order is created.
                  </p>
                </div>
              </div>

              <div
                className="mt-6 grid gap-3 sm:grid-cols-2"
                role="radiogroup"
                aria-labelledby="payment-heading"
              >
                {paymentMethods.map((method) => {
                  const isSelected = selectedPaymentMethod?.id === method.id;
                  return (
                    <button
                      type="button"
                      key={method.id}
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => {
                        markBeginCheckout();
                        setSelectedPaymentMethod(method);
                        trackPaymentInfoOnce(method);
                      }}
                      className={`w-full min-h-[52px] text-left cursor-pointer rounded-[8px] border-[1.5px] p-4 transition-[border-color,background-color,box-shadow,transform] duration-150 active:scale-[0.99] touch-manipulation ${
                        isSelected
                          ? "border-[#1C3A13] bg-[#EEF4EA]"
                          : "border-[#D4D4D4] bg-white [@media(hover:hover)]:hover:border-[#1C3A13]/60 [@media(hover:hover)]:hover:bg-[#FAF9F6]"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border transition-[border-color,background-color] duration-150 ${
                            isSelected
                              ? "border-[#1C3A13] bg-[#1C3A13] text-white"
                              : "border-[#B0A59A] bg-white"
                          }`}
                        >
                          {isSelected && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                        </div>

                        <div className="flex-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-sm text-[#181C1A]">
                              {method.name}
                            </span>
                            {method.icon?.startsWith("/") ? (
                              <Image
                                src={method.icon}
                                alt={method.name}
                                width={24}
                                height={24}
                                className="h-6 w-6 object-contain"
                              />
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs text-[#5A615D]">
                            {method.type === "cod"
                              ? "Cash on Delivery (Pay when you receive)"
                              : `Instant online payment with ${method.name}`}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Right Column: Sticky Order Summary */}
          <div className="mt-8 lg:mt-0">
            <aside
              aria-label="Order Summary"
              className="sticky top-24 rounded-3xl border border-[#EFE7DE] bg-white p-6 shadow-sm"
            >
              <div className="flex items-center justify-between border-b border-[#F4EFEA] pb-4">
                <div className="flex items-center gap-2">
                  <ShoppingBag size={18} className="text-[#984B29]" />
                  <h2 className="text-base font-bold text-[#2D1F18]">
                    Order Summary
                  </h2>
                </div>
                <span className="text-xs font-semibold text-[#7A6E65]">
                  {totalQuantity} {totalQuantity === 1 ? "item" : "items"} (Cart Items)
                </span>
              </div>

              {/* Product list with inline quantity controls */}
              <div className="mt-4 max-h-64 divide-y divide-[#F4EFEA] overflow-y-auto pr-1">
                {items.map((item) => (
                  <div key={item.id} className="flex gap-3 py-3 text-xs">
                    <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-xl bg-[#FAF6F2] p-1">
                      {item.variantImage || item.image ? (
                        <Image
                          src={(item.variantImage || item.image) as string}
                          alt={item.name}
                          width={56}
                          height={56}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-gray-400">
                          <ShoppingBag size={16} />
                        </div>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between">
                      <div>
                        <h3 className="font-bold text-[#2D1F18] line-clamp-1">
                          {item.name}
                        </h3>
                        {(item.size || item.color || item.variantName) && (
                          <p className="text-[11px] text-[#7A6E65]">
                            {[item.size, item.color].filter(Boolean).join(" / ") || item.variantName}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-1.5">
                        {/* Quantity adjuster (44x44px Vercel touch target) */}
                        <div className="flex items-center overflow-hidden rounded-[8px] border border-[#D4D4D4] bg-white">
                          <button
                            type="button"
                            onClick={() => handleQuantityChange(item.id, item.quantity - 1)}
                            className="flex h-11 w-11 items-center justify-center text-[#181C1A] [@media(hover:hover)]:hover:bg-[#1C3A13]/[0.06] active:scale-95 transition-[background-color,transform] duration-150 cursor-pointer touch-manipulation"
                            aria-label={`Decrease quantity for ${item.name}`}
                          >
                            <Minus size={14} aria-hidden="true" />
                          </button>
                          <span className="min-w-[32px] text-center font-semibold text-sm tabular-nums text-[#181C1A]">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleQuantityChange(item.id, item.quantity + 1)}
                            className="flex h-11 w-11 items-center justify-center text-[#181C1A] [@media(hover:hover)]:hover:bg-[#1C3A13]/[0.06] active:scale-95 transition-[background-color,transform] duration-150 cursor-pointer touch-manipulation"
                            aria-label={`Increase quantity for ${item.name}`}
                          >
                            <Plus size={14} aria-hidden="true" />
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="font-bold text-xs tabular-nums text-[#1C3A13] font-price">
                            {formatPrice(item.price * item.quantity)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            className="flex h-11 w-11 items-center justify-center rounded-[8px] border border-[#D4D4D4] bg-white text-[#5A615D] [@media(hover:hover)]:hover:border-[#C81E1E] [@media(hover:hover)]:hover:bg-[#FDF0F0] [@media(hover:hover)]:hover:text-[#C81E1E] active:scale-95 transition-[border-color,background-color,color,transform] duration-150 cursor-pointer touch-manipulation"
                            aria-label={`Remove ${item.name} from cart`}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Universal Offer Engine Placement: Checkout Page */}
              <OfferSlot
                placement="checkout_page"
                className="my-3"
                onApplyCoupon={(code) => {
                  setPromoInput(code);
                  applyPromoCode(code);
                }}
              />

              {/* Promo Code Input */}
              {couponsEnabled && (
                <div className="mt-3">
                  {promoCode ? (
                    <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs">
                      <span className="font-semibold text-emerald-800 flex items-center gap-1.5">
                        <Sparkles size={13} className="text-emerald-600" />
                        Promo <span className="font-mono font-bold">{promoCode}</span> applied
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          removePromoCode();
                          setPromoInput("");
                        }}
                        className="inline-flex min-h-11 sm:min-h-8 items-center rounded-[6px] px-2 text-xs font-semibold text-[#C81E1E] [@media(hover:hover)]:hover:bg-[#FDF0F0] transition-colors duration-150 touch-manipulation"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                        placeholder="Promo / coupon code"
                        className="h-11 flex-1 rounded-[6px] border border-[#D4D4D4] bg-white px-3 text-base sm:text-sm font-medium uppercase tracking-wide text-[#181C1A] outline-none focus:border-[#1C3A13]"
                      />
                      <button
                        type="button"
                        disabled={!promoInput.trim()}
                        onClick={() => {
                          if (promoInput.trim()) applyPromoCode(promoInput.trim());
                        }}
                        className="inline-flex h-11 min-h-11 shrink-0 items-center justify-center rounded-[6px] border border-[#D4D4D4] bg-white px-4 text-sm font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-[border-color,color,background-color,transform] duration-150 [@media(hover:hover)]:hover:border-[#1C3A13] [@media(hover:hover)]:hover:text-[#1C3A13] active:scale-[0.98] disabled:bg-[#F2F2F2] disabled:text-[#8F8F8F] disabled:border-[#E2DED8] disabled:shadow-none touch-manipulation"
                      >
                        Apply
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Price Breakdown */}
              <div className="mt-4 space-y-2.5 border-t border-[#F4EFEA] pt-4 text-xs">
                <div className="flex justify-between text-[#7A6E65]">
                  <span>Subtotal</span>
                  <span className="font-semibold text-[#2D1F18] font-price">{formatPrice(subtotal)}</span>
                </div>

                {discount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Sparkles size={13} className="text-emerald-600" /> Coupon Discount {promoCode ? `(${promoCode})` : ""}
                    </span>
                    <span className="font-bold font-price">-{formatPrice(discount)}</span>
                  </div>
                )}

                <div className="flex justify-between text-[#7A6E65]">
                  <span className="flex items-center gap-1.5">
                    <Truck size={14} className="text-[#984B29]" /> Delivery Fee
                  </span>
                  <span className="font-semibold text-[#2D1F18] font-price">
                    {checkoutFreeDeliveryUnlocked ? (
                      <span className="font-bold text-emerald-700">FREE</span>
                    ) : deliveryState === "loading"
                      ? "Calculating..."
                      : deliveryState === "success" || (deliveryState === "error" && hasDeliveryLocation)
                        ? formatCustomerDeliveryCharge(effectiveDeliveryCharge)
                        : "Select Address"}
                  </span>
                </div>

                {deliveryOfferMessage && (
                  <p className="rounded-lg bg-emerald-50 p-2 text-[11px] font-semibold text-emerald-800 flex items-center gap-1">
                    <Sparkles size={12} /> {deliveryOfferMessage}
                  </p>
                )}

                {deliveryHardError ? (
                  <p className="rounded-lg bg-[#FDF6F5] border border-[#F0D5D1] p-2 text-[11px] font-medium text-[#8B261D]">
                    {deliveryHardError}
                  </p>
                ) : deliveryError && !checkoutFreeDeliveryUnlocked ? (
                  <p className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-[11px] text-amber-800">
                    Live courier rate unavailable; estimated delivery charge applied.
                  </p>
                ) : null}

                <div className="flex justify-between border-t border-[#F4EFEA] pt-3 text-sm font-bold text-[#181C1A]">
                  <span>Total</span>
                  <span className="text-base text-[#1C3A13] font-price font-bold tabular-nums">{formatPrice(finalTotal)}</span>
                </div>
              </div>

              {/* Error Message Box */}
              {checkoutError && (
                <div className="mt-4 rounded-xl border border-[#F0D5D1] bg-[#FDF6F5] p-3 text-xs font-medium text-[#8B261D]">
                  {checkoutError}
                </div>
              )}

              {/* Desktop Place Order Button (Solid #1C3A13 Pill + 4-Dir 260ms Slide) */}
              <div className="mt-5 hidden lg:block">
                <Button
                  type="button"
                  variant="checkout-pill"
                  size="lg"
                  fullWidth
                  onClick={handlePlaceOrder}
                  disabled={placeOrderDisabled}
                  className="text-base font-medium"
                >
                  {isPlacingOrder ? (
                    <span className="flex items-center justify-center gap-2">
                      <span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      {orderButtonLabel}
                    </span>
                  ) : (
                    <span className="flex items-center justify-center gap-2">
                      <Lock size={15} aria-hidden="true" />
                      {orderButtonLabel}
                    </span>
                  )}
                </Button>

                <p className="mt-3 text-center text-[11px] text-[#5A615D] flex items-center justify-center gap-1.5">
                  <ShieldCheck size={14} className="text-[#1C3A13]" aria-hidden="true" /> 100% Authentic Korean Beauty Products
                </p>
              </div>
            </aside>
          </div>
        </div>
      </main>

      {/* Mobile Slim Sticky Bottom Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-50 border-t border-[#E2DED8] bg-white/95 backdrop-blur-md p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg lg:hidden">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold text-[#5A615D] uppercase tracking-wider">Total</p>
            <p className="text-lg font-black tabular-nums text-[#1C3A13]">{formatPrice(finalTotal)}</p>
          </div>

          <Button
            type="button"
            variant="checkout-pill"
            size="lg"
            onClick={handlePlaceOrder}
            disabled={placeOrderDisabled}
            className="flex-1 min-w-0 px-4 text-sm font-medium leading-tight"
          >
            {isPlacingOrder ? (
              <span className="flex items-center justify-center gap-2">
                <span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {orderButtonLabel}
              </span>
            ) : (
              <span className="flex items-center justify-center gap-1.5">
                {orderButtonLabel} <ChevronRight size={16} aria-hidden="true" />
              </span>
            )}
          </Button>
        </div>

        {checkoutError && (
          <p className="mt-2 text-center text-[11px] font-medium text-[#8B261D]">
            {checkoutError}
          </p>
        )}
      </div>

      {/* Price Revision Consent Modal (Master Spec Section 11.2) */}
      <PriceRevisionConsentModal
        isOpen={showPriceRevisionModal}
        onClose={() => {
          setShowPriceRevisionModal(false);
          setPriceQuoteToken(null);
        }}
        onAccept={handleAcceptPriceRevision}
        priceQuoteToken={priceQuoteToken || ""}
        changes={priceChanges}
        quote={priceRevisionQuote}
        isSubmitting={isPlacingOrder}
      />
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF6F2] flex items-center justify-center">
          <div className="h-8 w-8 border-4 border-[#984B29] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <CheckoutContent />
    </Suspense>
  );
}
