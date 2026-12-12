'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Check,
  Lock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Truck,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCart } from '@/contexts/CartContext';
import { useOfferEngine } from '@/contexts/OfferEngineContext';
import { calculateCartOffers } from '@/lib/commerce/offer-engine';
import type { PromoRule } from '@/lib/commerce/offer-engine/types';
import { normalizeBangladeshPhoneNumber, toAsciiDigits } from '@/lib/phone';
import { formatPrice } from '@/utils/currency';
import {
  trackAddPaymentInfo,
  trackAddShippingInfo,
  trackInitiateCheckout,
} from '@/lib/tracking/ecommerce';
import { directionalPillHandlers } from '@/lib/ui/directional-pill';
import {
  capturePostHogException,
  getPostHogBrowserIdentity,
  getPostHogFeatureFlag,
  normalizeCheckoutFunnelMode,
} from '@/lib/tracking/posthog-client';
import {
  CHECKOUT_FUNNEL_FLAG_KEY,
  readPersistedCheckoutFunnel,
} from '@/components/checkout/express/useCheckoutFunnelMode';
import { isAnyCommerceDebugEnabled, updateCommerceDebugSnapshot } from '@/lib/tracking/commerce-debug-store';
import { getCachedProductDetail } from '@/components/cart/productDetailCache';
import CatalogProductImage from '@/components/catalog/CatalogProductImage';
import {
  PriceRevisionConsentModal,
  type PriceChangeItem,
  type PriceRevisionQuote,
} from '@/components/checkout/PriceRevisionConsentModal';

export interface ExpressVariantOption {
  id: string;
  name: string;
  price: number;
  stock: number;
  image?: string | null;
  attributes: Record<string, string>;
  weight?: number | null;
  sku?: string | null;
  allowBackorder?: boolean;
}

export interface ExpressProductDeliveryOffer {
  type?: string | null;
  amount?: number | null;
  insideDhakaAmount?: number | null;
  outsideDhakaAmount?: number | null;
  badgeText?: string | null;
}

export interface ExpressCheckoutEngineProps {
  mode: 'modal' | 'inline';
  checkoutFlow: 'buy_now_modal' | 'inline_checkout';
  productId: string;
  productName: string;
  productImage: string;
  basePrice: number;
  sku?: string | null;
  baseWeightKg?: number | null;
  baseStock?: number | null;
  allowBackorder?: boolean;
  trackInventory?: boolean;
  variants?: ExpressVariantOption[];
  variantCount?: number;
  variantsFullyLoaded?: boolean;
  initialVariantId?: string | null;
  initialQuantity?: number;
  onQuantityChange?: (qty: number) => void;
  onVariantChange?: (variantId: string | null) => void;
  deliveryOffer?: ExpressProductDeliveryOffer | null;
  isActive?: boolean;
  onOrderSuccess?: (payload: { orderNumber: string; redirectURL: string }) => void;
}

type ExpressLang = 'bn' | 'en';
type ExpressZone = 'inside_dhaka' | 'outside_dhaka';
type ExpressPaymentMethod = 'cod' | 'bkash' | 'nagad';

const COPY = {
  bn: {
    backorderAvailable: '\u09AA\u09CD\u09B0\u09BF-\u0985\u09B0\u09CD\u09A1\u09BE\u09B0 / \u09AC\u09CD\u09AF\u09BE\u0995\u0985\u09B0\u09CD\u09A1\u09BE\u09B0',
    badge: 'এক্সপ্রেস অর্ডার • ২০ সেকেন্ডে কনফার্ম',
    inlineTitle: 'সরাসরি অর্ডার করুন',
    inlineSubtitle: 'লগইন বা OTP ছাড়াই দ্রুত ক্যাশ অন ডেলিভারি অর্ডার',
    variantHeading: 'শেড / ভ্যারিয়েন্ট ও পরিমাণ সিলেক্ট করুন',
    variantSub: 'একই প্রোডাক্টের একাধিক ভ্যারিয়েন্ট একসাথে নিতে পারবেন',
    selectedSummary: 'সিলেক্টেড',
    inStock: 'স্টকে আছে',
    outOfStock: 'স্টক শেষ',
    freeDeliveryUnlocked: 'অভিনন্দন! ফ্রি ডেলিভারি আনলক হয়েছে',
    freeDeliveryRemaining: (amount: string) =>
      `আরও ${amount} যোগ করলেই ফ্রি ডেলিভারি পাবেন`,
    nameLabel: 'আপনার সম্পূর্ণ নাম',
    namePlaceholder: 'যেমন: তাসনিম আক্তার',
    phoneLabel: 'মোবাইল নম্বর (বাংলা বা ইংরেজি সংখ্যায়)',
    phonePlaceholder: '017XXXXXXXX',
    phoneError: 'সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)',
    areaLabel: 'ডেলিভারি এরিয়া সিলেক্ট করুন',
    insideDhaka: 'ঢাকার ভেতরে',
    insideDhakaEta: '১–২ দিন',
    outsideDhaka: 'ঢাকার বাইরে',
    outsideDhakaEta: '২–৪ দিন',
    addressLabel: 'সম্পূর্ণ ঠিকানা',
    addressPlaceholder: 'বাসা নং, রোড, এলাকা, থানা ও জেলা লিখুন',
    addressError: 'অনুগ্রহ করে সম্পূর্ণ ডেলিভারি ঠিকানা লিখুন।',
    nameError: 'অনুগ্রহ করে আপনার নাম লিখুন।',
    selectItemError: 'অন্তত ১টি প্রোডাক্ট বা ভ্যারিয়েন্ট সিলেক্ট করুন।',
    paymentLabel: 'পেমেন্ট মাধ্যম',
    codTitle: 'ক্যাশ অন ডেলিভারি',
    codSub: 'পণ্য হাতে পেয়ে টাকা দিন — অগ্রিম লাগবে না',
    bkashTitle: 'bKash পেমেন্ট',
    nagadTitle: 'Nagad পেমেন্ট',
    promoLabel: 'প্রোমো / কুপন কোড (যদি থাকে)',
    promoPlaceholder: 'কুপন কোড লিখুন',
    promoApply: 'অ্যাপ্লাই',
    promoRemove: 'বাদ দিন',
    couponDiscount: 'কুপন ছাড়',
    subtotal: 'পণ্যের মূল্য',
    deliveryFee: 'ডেলিভারি চার্জ',
    free: 'ফ্রি',
    totalPayable: 'সর্বমোট পরিশোধযোগ্য',
    confirmCod: (total: string) => `অর্ডার কনফার্ম করুন • ${total}`,
    confirmOnline: (method: string, total: string) =>
      `${method} দিয়ে পে করুন • ${total}`,
    submitting: 'অর্ডার প্রসেস হচ্ছে...',
    trustLine: '১০০% অথেনটিক পণ্য • পণ্য দেখে টাকা পরিশোধ',
    loadingOptions: 'ভ্যারিয়েন্ট লোড হচ্ছে...',
    subsidizedBadge: (fee: string) => `ছাড়ে ঢাকার বাইরে ডেলিভারি (${fee})`,
  },
  en: {
    backorderAvailable: 'Available for order',
    badge: 'Express Order • 20-Second Checkout',
    inlineTitle: 'Quick Express Order',
    inlineSubtitle: 'Instant guest checkout — no login or OTP required',
    variantHeading: 'Select Shade / Variant & Quantity',
    variantSub: 'Pick multiple variants of this product in one order',
    selectedSummary: 'Selected',
    inStock: 'In stock',
    outOfStock: 'Out of stock',
    freeDeliveryUnlocked: 'Free Delivery unlocked on this order!',
    freeDeliveryRemaining: (amount: string) =>
      `Add ${amount} more to unlock Free Delivery`,
    nameLabel: 'Full Name',
    namePlaceholder: 'Enter your full name',
    phoneLabel: 'Mobile Number (BD)',
    phonePlaceholder: '017XXXXXXXX',
    phoneError: 'Enter a valid 11-digit BD mobile number (e.g. 017XXXXXXXX)',
    areaLabel: 'Delivery Zone',
    insideDhaka: 'Inside Dhaka',
    insideDhakaEta: '1–2 days',
    outsideDhaka: 'Outside Dhaka',
    outsideDhakaEta: '2–4 days',
    addressLabel: 'Full Delivery Address',
    addressPlaceholder: 'House, road, area, thana & district',
    addressError: 'Please enter your full delivery address.',
    nameError: 'Please enter your full name.',
    selectItemError: 'Please select at least 1 product or variant.',
    paymentLabel: 'Payment Method',
    codTitle: 'Cash on Delivery (COD)',
    codSub: 'Pay when you receive your parcel — no advance needed',
    bkashTitle: 'bKash Payment',
    nagadTitle: 'Nagad Payment',
    promoLabel: 'Promo / Coupon Code (Optional)',
    promoPlaceholder: 'Enter coupon code',
    promoApply: 'Apply',
    promoRemove: 'Remove',
    couponDiscount: 'Coupon Discount',
    subtotal: 'Items Subtotal',
    deliveryFee: 'Delivery Charge',
    free: 'FREE',
    totalPayable: 'Total Payable',
    confirmCod: (total: string) => `Confirm Order • ${total}`,
    confirmOnline: (method: string, total: string) =>
      `Pay with ${method} • ${total}`,
    submitting: 'Placing order...',
    trustLine: '100% Authentic Beauty • Cash on Delivery Available',
    loadingOptions: 'Loading product options...',
    subsidizedBadge: (fee: string) => `Subsidized Outside Dhaka delivery (${fee})`,
  },
} as const;

function sanitizeBdPhoneInput(value: string) {
  const ascii = toAsciiDigits(value);
  let digits = ascii.replace(/\D/g, '');
  if (digits.startsWith('00880')) digits = digits.slice(2);
  if (digits.startsWith('88001') && digits.length >= 14) return digits.slice(3, 14);
  if (digits.startsWith('8801') && digits.length >= 13) return '0' + digits.slice(3, 13);
  if (digits.startsWith('8801') && digits.length > 4) return '0' + digits.slice(3, 13);
  if (/^1[3-9]\d{8}$/.test(digits)) return '0' + digits;
  if (digits.startsWith('01')) return digits.slice(0, 11);
  return digits.slice(0, 11);
}

function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `express-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function getAttributeValue(attributes: Record<string, string> | null | undefined, keys: string[]) {
  if (!attributes) return null;
  for (const key of keys) {
    const exact = attributes[key];
    if (exact) return exact;
  }
  const lowered = new Set(keys.map((k) => k.toLowerCase()));
  for (const [k, v] of Object.entries(attributes)) {
    if (lowered.has(k.toLowerCase()) && v) return v;
  }
  return null;
}

function toVariantLabel(variant: ExpressVariantOption) {
  const size = getAttributeValue(variant.attributes, ['size', 'Size', 'volume', 'Volume']);
  const color = getAttributeValue(variant.attributes, ['color', 'Color', 'shade', 'Shade']);
  return [size, color].filter(Boolean).join(' / ') || variant.name;
}

function clampQty(nextQty: number, stock?: number | null, unlimited = false) {
  if (unlimited) {
    return Math.max(0, Math.min(99, nextQty));
  }
  const maxStock =
    typeof stock === 'number' && Number.isFinite(stock) ? Math.max(0, stock) : 99;
  return Math.max(0, Math.min(maxStock, nextQty));
}

function readInitialLang(): ExpressLang {
  if (typeof window === 'undefined') return 'bn';
  try {
    const q = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    if (q === 'en' || q === 'bn') return q;
  } catch {}
  return 'bn';
}

export default function ExpressCheckoutEngine({
  mode,
  checkoutFlow,
  productId,
  productName,
  productImage,
  basePrice,
  sku,
  baseWeightKg = null,
  baseStock = null,
  allowBackorder = false,
  trackInventory = true,
  variants,
  variantCount,
  variantsFullyLoaded = true,
  initialVariantId,
  initialQuantity = 1,
  onQuantityChange,
  onVariantChange,
  deliveryOffer = null,
  isActive = true,
  onOrderSuccess,
}: ExpressCheckoutEngineProps) {
  const router = useRouter();
  const { user } = useAuth();
  const { paymentMethods } = useCart();
  const { freeDelivery, couponsEnabled, coupons: activeOfferCoupons, config: offerConfig } = useOfferEngine();

  const [lang, setLang] = useState<ExpressLang>('bn');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const [resolvedProductName, setResolvedProductName] = useState(productName);
  const [resolvedProductImage, setResolvedProductImage] = useState(productImage);
  const [resolvedBasePrice, setResolvedBasePrice] = useState(basePrice);
  const [resolvedBaseWeightKg, setResolvedBaseWeightKg] = useState(baseWeightKg);
  const [resolvedBaseStock, setResolvedBaseStock] = useState<number | null>(baseStock);
  const [resolvedAllowBackorder, setResolvedAllowBackorder] = useState<boolean>(Boolean(allowBackorder));
  const [resolvedTrackInventory, setResolvedTrackInventory] = useState<boolean>(trackInventory !== false);
  const [resolvedBaseSku, setResolvedBaseSku] = useState<string | null>(sku ?? null);
  const [resolvedVariants, setResolvedVariants] = useState<ExpressVariantOption[]>(variants ?? []);
  const [selectedQuantities, setSelectedQuantities] = useState<Record<string, number>>({});

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [zone, setZone] = useState<ExpressZone>('inside_dhaka');
  const [streetAddress, setStreetAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<ExpressPaymentMethod>('cod');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState('');
  const [validatedCouponRule, setValidatedCouponRule] = useState<PromoRule | null>(null);
  const [couponValidating, setCouponValidating] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const lastSyncedExternalQtyRef = useRef<number>(initialQuantity);
  const lastSyncedExternalVariantRef = useRef<string | null | undefined>(initialVariantId);

  const [priceRevisionQuote, setPriceRevisionQuote] = useState<PriceRevisionQuote | null>(null);
  const [priceQuoteToken, setPriceQuoteToken] = useState<string | null>(null);
  const [priceChanges, setPriceChanges] = useState<PriceChangeItem[]>([]);
  const [showPriceRevisionModal, setShowPriceRevisionModal] = useState(false);

  const userEditedQtyRef = useRef(false);
  const idempotencyKeyRef = useRef<string | null>(null);
  const initiateTrackedRef = useRef(false);
  const shippingTrackedRef = useRef(false);
  const paymentTrackedRef = useRef(false);

  const t = COPY[lang];

  useEffect(() => {
    setLang(readInitialLang());
  }, []);

  const enabledOnlineMethods = useMemo(() => {
    const types = new Set(paymentMethods.map((m) => m.type));
    const list: ExpressPaymentMethod[] = ['cod'];
    if (types.has('bkash')) list.push('bkash');
    if (types.has('nagad')) list.push('nagad');
    return list;
  }, [paymentMethods]);

  // Pre-fill logged-in user details without overwriting typed input
  useEffect(() => {
    if (!user) return;
    setFullName((curr) => curr || [user.firstName, user.lastName].filter(Boolean).join(' '));
    setPhone((curr) => curr || sanitizeBdPhoneInput(user.phone ?? ''));
  }, [user]);

  // Initialize / hydrate product & full variant list
  useEffect(() => {
    if (!isActive) return;
    let active = true;

    setError(null);
    setSubmitAttempted(false);
    setResolvedProductName(productName);
    setResolvedProductImage(productImage);
    setResolvedBasePrice(basePrice);
    setResolvedBaseWeightKg(baseWeightKg);
    setResolvedBaseStock(baseStock);
    setResolvedAllowBackorder(Boolean(allowBackorder));
    setResolvedTrackInventory(trackInventory !== false);
    setResolvedBaseSku(sku ?? null);
    userEditedQtyRef.current = false;
    initiateTrackedRef.current = false;
    shippingTrackedRef.current = false;
    paymentTrackedRef.current = false;

    const prefetchedCount = variants?.length ?? 0;
    const needsFullVariants =
      variantsFullyLoaded === false ||
      (typeof variantCount === 'number' && variantCount > prefetchedCount);

    const pickDefaultQuantities = (
      list: ExpressVariantOption[],
      stockFallback: number | null,
      allowBo: boolean,
      trackInv: boolean
    ) => {
      if (list.length > 0) {
        const canOrderVar = (v: ExpressVariantOption) =>
          v.stock > 0 || !trackInv || Boolean(v.allowBackorder ?? allowBo);
        const preferred =
          (initialVariantId && list.find((v) => v.id === initialVariantId && canOrderVar(v))) ||
          list.find((v) => canOrderVar(v)) ||
          list[0];
        if (!preferred || !canOrderVar(preferred)) return {};
        const varUnlimited = !trackInv || Boolean(preferred.allowBackorder ?? allowBo);
        return {
          [preferred.id]: clampQty(Math.max(1, initialQuantity), preferred.stock, varUnlimited),
        };
      }
      const simpleUnl = !trackInv || allowBo;
      return { simple: clampQty(Math.max(1, initialQuantity), stockFallback, simpleUnl) };
    };

    if (!needsFullVariants) {
      const list = variants ?? [];
      setResolvedVariants(list);
      setSelectedQuantities(
        pickDefaultQuantities(list, baseStock, Boolean(allowBackorder), trackInventory !== false)
      );
      setLoading(false);
      return;
    }

    setResolvedVariants([]);
    setSelectedQuantities({});
    setLoading(true);

    const load = async () => {
      try {
        const detail = await getCachedProductDetail(productId);
        if (!active) return;
        setResolvedProductName(detail.name || productName);
        setResolvedProductImage(detail.image || productImage);
        setResolvedBasePrice(detail.price || basePrice);
        setResolvedBaseWeightKg(detail.weight ?? baseWeightKg ?? null);
        const resolvedStock = Number.isFinite(Number(detail.stock))
          ? Math.max(0, Number(detail.stock))
          : baseStock;
        setResolvedBaseStock(resolvedStock);
        const fetchedTrackInv = detail.trackInventory !== false;
        const fetchedAllowBo = Boolean(detail.allowBackorder ?? allowBackorder);
        setResolvedTrackInventory(fetchedTrackInv);
        setResolvedAllowBackorder(fetchedAllowBo);
        setResolvedBaseSku(detail.sku ?? sku ?? null);

        const fetched: ExpressVariantOption[] = detail.variants.map((v) => ({
          id: v.id,
          name: v.name,
          price: v.price,
          stock: v.stock,
          image: v.image ?? null,
          weight: v.weight ?? detail.weight ?? null,
          attributes: v.attributes,
          sku: v.sku ?? null,
          allowBackorder: v.allowBackorder,
        }));
        setResolvedVariants(fetched);
        setSelectedQuantities(
          pickDefaultQuantities(fetched, resolvedStock, fetchedAllowBo, fetchedTrackInv)
        );
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load product details');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, productId, variantCount, variantsFullyLoaded]);

  // Keep product metadata & variant prices/stock fresh without wiping selectedQuantities or tracking refs
  useEffect(() => {
    setResolvedProductName(productName);
    setResolvedProductImage(productImage);
    setResolvedBasePrice(basePrice);
    setResolvedBaseWeightKg(baseWeightKg);
    setResolvedBaseStock(baseStock);
    setResolvedAllowBackorder(Boolean(allowBackorder));
    setResolvedTrackInventory(trackInventory !== false);
    setResolvedBaseSku(sku ?? null);
    if (variantsFullyLoaded && Array.isArray(variants) && variants.length > 0) {
      setResolvedVariants(variants);
    }
  }, [allowBackorder, basePrice, baseStock, baseWeightKg, productImage, productName, sku, trackInventory, variants, variantsFullyLoaded]);

  // Sync PDP top quantity & variant changes smoothly into Inline mode without wiping multi-variant selections
  useEffect(() => {
    if (mode !== 'inline') return;
    const qtyChanged = initialQuantity !== lastSyncedExternalQtyRef.current;
    const variantChanged = initialVariantId !== lastSyncedExternalVariantRef.current;
    if (!qtyChanged && !variantChanged) return;

    lastSyncedExternalQtyRef.current = initialQuantity;
    lastSyncedExternalVariantRef.current = initialVariantId;

    if (resolvedVariants.length > 0) {
      const canOrderVar = (v: ExpressVariantOption) =>
        v.stock > 0 || !resolvedTrackInventory || Boolean(v.allowBackorder ?? resolvedAllowBackorder);
      const targetVar =
        (initialVariantId && resolvedVariants.find((v) => v.id === initialVariantId && canOrderVar(v))) ||
        resolvedVariants.find((v) => canOrderVar(v)) ||
        null;
      if (!targetVar) return;
      const varUnlimited = !resolvedTrackInventory || Boolean(targetVar.allowBackorder ?? resolvedAllowBackorder);
      setSelectedQuantities((curr) => {
        const activeKeys = Object.keys(curr).filter((k) => (curr[k] ?? 0) > 0);
        if (variantChanged && activeKeys.length <= 1) {
          return { [targetVar.id]: clampQty(Math.max(1, initialQuantity), targetVar.stock, varUnlimited) };
        }
        return {
          ...curr,
          [targetVar.id]: clampQty(Math.max(1, initialQuantity), targetVar.stock, varUnlimited),
        };
      });
    } else if (qtyChanged) {
      const maxS = typeof resolvedBaseStock === 'number' && Number.isFinite(resolvedBaseStock) ? resolvedBaseStock : 99;
      const simpleUnl = !resolvedTrackInventory || resolvedAllowBackorder;
      setSelectedQuantities({ simple: clampQty(Math.max(1, initialQuantity), maxS, simpleUnl) });
    }
  }, [initialQuantity, initialVariantId, mode, resolvedAllowBackorder, resolvedBaseStock, resolvedTrackInventory, resolvedVariants]);

  const hasVariants = resolvedVariants.length > 0;
  const simpleStock =
    typeof resolvedBaseStock === 'number' && Number.isFinite(resolvedBaseStock)
      ? Math.max(0, resolvedBaseStock)
      : 99;
  const isSimpleUnlimited = !resolvedTrackInventory || resolvedAllowBackorder;
  const isVariantUnlimited = (v: ExpressVariantOption) =>
    !resolvedTrackInventory || Boolean(v.allowBackorder ?? resolvedAllowBackorder);

  const selectedItems = useMemo(() => {
    if (hasVariants) {
      return resolvedVariants
        .filter((v) => (selectedQuantities[v.id] ?? 0) > 0)
        .map((v) => {
          const quantity = selectedQuantities[v.id] ?? 0;
          const unitWeightKg = v.weight ?? resolvedBaseWeightKg ?? 0.1;
          return {
            key: v.id,
            productId,
            variantId: v.id,
            label: toVariantLabel(v),
            quantity,
            unitPrice: v.price,
            subtotal: Number((v.price * quantity).toFixed(2)),
            totalWeightKg: Number((unitWeightKg * quantity).toFixed(3)),
            image: v.image || resolvedProductImage,
            sku: v.sku ?? null,
            size: getAttributeValue(v.attributes, ['size', 'Size', 'volume', 'Volume']),
            color: getAttributeValue(v.attributes, ['color', 'Color', 'shade', 'Shade']),
          };
        });
    }

    const quantity = selectedQuantities.simple ?? 0;
    if (quantity <= 0) return [];
    const unitWeightKg = resolvedBaseWeightKg ?? 0.1;
    return [
      {
        key: 'simple',
        productId,
        variantId: null,
        label: resolvedProductName,
        quantity,
        unitPrice: resolvedBasePrice,
        subtotal: Number((resolvedBasePrice * quantity).toFixed(2)),
        totalWeightKg: Number((unitWeightKg * quantity).toFixed(3)),
        image: resolvedProductImage,
        sku: resolvedBaseSku,
        size: null,
        color: null,
      },
    ];
  }, [
    hasVariants,
    productId,
    resolvedBasePrice,
    resolvedBaseSku,
    resolvedBaseWeightKg,
    resolvedProductImage,
    resolvedProductName,
    resolvedVariants,
    selectedQuantities,
  ]);

  const totalUnits = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.quantity, 0),
    [selectedItems]
  );

  const subtotal = useMemo(
    () => Number(selectedItems.reduce((sum, item) => sum + item.subtotal, 0).toFixed(2)),
    [selectedItems]
  );

  // Delivery pricing mirrored from Universal Offer Engine & DB product delivery offer
  const isInsideDhaka = zone === 'inside_dhaka';
  const baseDhakaFee =
    deliveryOffer?.type === 'FIXED' && typeof deliveryOffer.insideDhakaAmount === 'number'
      ? deliveryOffer.insideDhakaAmount
      : deliveryOffer?.type === 'FIXED' && typeof deliveryOffer.amount === 'number'
        ? deliveryOffer.amount
        : (freeDelivery.fallbackDhakaFee ?? 80);
  const baseOutsideFee =
    deliveryOffer?.type === 'FIXED' && typeof deliveryOffer.outsideDhakaAmount === 'number'
      ? deliveryOffer.outsideDhakaAmount
      : deliveryOffer?.type === 'FIXED' && typeof deliveryOffer.amount === 'number'
        ? deliveryOffer.amount
        : (freeDelivery.fallbackOutsideDhakaFee ?? 130);

  const hasProductFreeDelivery = deliveryOffer?.type === 'FREE';
  const targetFreeThreshold = isInsideDhaka
    ? freeDelivery.dhakaThreshold
    : freeDelivery.nationwideThreshold;

  const effectiveExpressCoupons = useMemo(() => {
    const merged: PromoRule[] = [];
    const seen = new Set<string>();
    if (validatedCouponRule && validatedCouponRule.code) {
      seen.add(validatedCouponRule.code.trim().toUpperCase());
      merged.push(validatedCouponRule);
    }
    for (const c of activeOfferCoupons) {
      if (!c || !c.code) continue;
      const key = c.code.trim().toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(c);
      }
    }
    return merged;
  }, [validatedCouponRule, activeOfferCoupons]);

  const couponEval = useMemo(() => {
    if (!appliedCouponCode || !couponsEnabled || subtotal <= 0) {
      return { promoDiscount: 0, appliedPromoRule: null, promoError: null, isFreeShipCoupon: false };
    }
    const res = calculateCartOffers({
      items: selectedItems.map((item) => ({
        id: item.key,
        price: item.unitPrice,
        quantity: item.quantity,
        pricingSource: 'REGULAR',
        hasFreeDelivery: hasProductFreeDelivery,
      })),
      subtotal,
      promoCode: appliedCouponCode,
      destinationCity: isInsideDhaka ? 'Dhaka' : 'Outside Dhaka',
      couponsEnabled,
      availableCoupons: effectiveExpressCoupons,
      freeDeliveryConfig: freeDelivery,
      antiConflict: offerConfig?.antiConflict ?? { strictAntiStacking: true, maxCartDiscountCap: 0 },
    });
    const isFreeShipCoupon = Boolean(
      res.appliedPromoRule &&
        (res.appliedPromoRule.type === 'free_shipping' ||
          (res.appliedPromoRule.code.trim().toUpperCase() === 'FREESHIP' && (Number(res.appliedPromoRule.value) || 0) <= 0)),
    );
    return {
      promoDiscount: res.promoDiscount,
      appliedPromoRule: res.appliedPromoRule,
      promoError: res.promoError,
      isFreeShipCoupon,
    };
  }, [appliedCouponCode, couponsEnabled, effectiveExpressCoupons, freeDelivery, hasProductFreeDelivery, isInsideDhaka, offerConfig?.antiConflict, selectedItems, subtotal]);

  const couponDiscount = couponEval.appliedPromoRule ? couponEval.promoDiscount : 0;

  const isFreeDeliveryUnlocked =
    hasProductFreeDelivery ||
    couponEval.isFreeShipCoupon ||
    subtotal >= freeDelivery.nationwideThreshold ||
    (isInsideDhaka && subtotal >= freeDelivery.dhakaThreshold);

  const subsidizedThreshold = freeDelivery.outsideDhakaSubsidizedThreshold ?? 0;
  const subsidizedFee = freeDelivery.outsideDhakaSubsidizedFee;
  const isOutsideSubsidized =
    !isFreeDeliveryUnlocked &&
    !isInsideDhaka &&
    subsidizedThreshold > 0 &&
    typeof subsidizedFee === 'number' &&
    subtotal >= subsidizedThreshold;

  const effectiveDeliveryCharge = isFreeDeliveryUnlocked
    ? 0
    : isOutsideSubsidized && typeof subsidizedFee === 'number'
      ? Math.min(baseOutsideFee, subsidizedFee)
      : isInsideDhaka
        ? baseDhakaFee
        : baseOutsideFee;

  const remainingForFreeDelivery = isFreeDeliveryUnlocked
    ? 0
    : Math.max(0, Number((targetFreeThreshold - subtotal).toFixed(2)));
  const freeDeliveryProgressPct =
    targetFreeThreshold > 0
      ? Math.min(100, Math.round((subtotal / targetFreeThreshold) * 100))
      : 100;

  const trackedCheckoutValue = Math.max(0, Number((subtotal - couponDiscount).toFixed(2)));
  const grandTotal = Number((trackedCheckoutValue + effectiveDeliveryCharge).toFixed(2));

  const handleApplyExpressCoupon = async (codeOverride?: string) => {
    const candidate = (codeOverride ?? couponInput).trim().toUpperCase();
    if (!candidate || couponValidating) return;
    fireInitiateCheckoutOnce();

    if (!couponsEnabled) {
      setCouponError('Promo vouchers are currently disabled');
      return;
    }

    setCouponValidating(true);
    setCouponError(null);
    try {
      const res = await fetch('/api/offer-engine/validate-coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          code: candidate,
          items: selectedItems.map((item) => ({
            id: item.key,
            price: item.unitPrice,
            quantity: item.quantity,
            pricingSource: 'REGULAR',
          })),
          subtotal,
          destinationCity: isInsideDhaka ? 'Dhaka' : 'Outside Dhaka',
          phoneNumber: phone.trim() || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.valid && data?.coupon) {
        const rule = data.coupon as PromoRule;
        setValidatedCouponRule(rule);
        setAppliedCouponCode(rule.code);
        setCouponInput('');
        setCouponError(null);
      } else {
        setCouponError(data?.error || 'Invalid or expired promo code');
      }
    } catch {
      setCouponError('Unable to validate promo code right now. Please try again.');
    } finally {
      setCouponValidating(false);
    }
  };

  useEffect(() => {
    if (!isActive || !isAnyCommerceDebugEnabled()) return;
    const ph = getPostHogBrowserIdentity();
    updateCommerceDebugSnapshot('checkout', {
      mode: checkoutFlow === 'buy_now_modal' ? 'buy_now_modal' : 'inline_checkout',
      itemCount: totalUnits,
      subtotal,
      couponCode: appliedCouponCode || null,
      discount: couponDiscount,
      shippingCost: effectiveDeliveryCharge,
      finalTotal: grandTotal,
      paymentMethod,
      freeDeliveryUnlocked: isFreeDeliveryUnlocked,
      idempotencyKeyPresent: Boolean(idempotencyKeyRef.current),
      posthogHeadersAttached: Boolean(ph.distinctId),
      updatedAt: new Date().toISOString(),
    });
  }, [
    appliedCouponCode,
    checkoutFlow,
    couponDiscount,
    effectiveDeliveryCharge,
    grandTotal,
    isActive,
    isFreeDeliveryUnlocked,
    paymentMethod,
    subtotal,
    totalUnits,
  ]);

  // Invalidate idempotency key & price quote token whenever order inputs change
  useEffect(() => {
    idempotencyKeyRef.current = null;
    setPriceQuoteToken(null);
    setPriceRevisionQuote(null);
    setPriceChanges([]);
  }, [selectedItems, fullName, phone, zone, streetAddress, paymentMethod, appliedCouponCode]);

  const buildTrackableItems = () =>
    selectedItems.map((item) => ({
      id: item.variantId ?? item.productId,
      productId: item.productId,
      variantId: item.variantId,
      name: item.variantId ? `${resolvedProductName} - ${item.label}` : resolvedProductName,
      price: item.unitPrice,
      quantity: item.quantity,
      variantName: item.variantId ? item.label : undefined,
      sku: item.sku ?? resolvedBaseSku ?? undefined,
      productSku: resolvedBaseSku ?? item.sku ?? undefined,
      variantSku: item.variantId ? (item.sku ?? null) : null,
      size: item.size ?? undefined,
      color: item.color ?? undefined,
    }));

  const fireInitiateCheckoutOnce = () => {
    if (initiateTrackedRef.current || selectedItems.length === 0 || subtotal <= 0) return;
    initiateTrackedRef.current = true;
    trackInitiateCheckout(buildTrackableItems(), trackedCheckoutValue > 0 ? trackedCheckoutValue : subtotal, {
      checkoutFlow,
      coupon: appliedCouponCode || undefined,
      discount: couponDiscount > 0 ? couponDiscount : undefined,
    });
  };

  // For modal mode, opening the modal with an active product IS InitiateCheckout.
  // For inline mode, fire InitiateCheckout only upon first user interaction (not passive pageview).
  useEffect(() => {
    if (mode !== 'modal' || !isActive || loading) return;
    if (selectedItems.length > 0 && subtotal > 0) {
      fireInitiateCheckoutOnce();
    }
  }, [isActive, loading, mode, selectedItems.length, subtotal]);

  const normalizedPhone = normalizeBangladeshPhoneNumber(phone);
  const nameInvalid = !fullName.trim();
  const phoneInvalid = !normalizedPhone;
  const addressInvalid = streetAddress.trim().length < 4;
  const itemsInvalid = selectedItems.length === 0 || subtotal <= 0;

  const updateVariantQty = (
    key: string,
    nextQty: number,
    stock: number | null,
    unlimited = false
  ) => {
    userEditedQtyRef.current = true;
    fireInitiateCheckoutOnce();
    const clamped = clampQty(nextQty, stock, unlimited);
    setSelectedQuantities((curr) => ({
      ...curr,
      [key]: clamped,
    }));
    if (mode === 'inline') {
      if (clamped >= 1) {
        lastSyncedExternalQtyRef.current = clamped;
        onQuantityChange?.(clamped);
        if (key !== 'simple') {
          lastSyncedExternalVariantRef.current = key;
          onVariantChange?.(key);
        }
      }
    }
  };

  const submitExpressOrder = async (quoteTokenOverride?: string) => {
    if (submitting) return;
    setSubmitAttempted(true);
    setError(null);

    if (itemsInvalid) {
      setError(t.selectItemError);
      return;
    }
    if (nameInvalid) {
      setError(t.nameError);
      return;
    }
    if (phoneInvalid) {
      setError(t.phoneError);
      return;
    }
    if (addressInvalid) {
      setError(t.addressError);
      return;
    }

    // Strict GA4 / Meta sequence: fire only AFTER validation passes
    const trackable = buildTrackableItems();
    const shippingTier = isInsideDhaka ? 'Inside Dhaka Express' : 'Outside Dhaka Express';
    fireInitiateCheckoutOnce();

    const expressTrackedVal = trackedCheckoutValue > 0 ? trackedCheckoutValue : subtotal;
    if (!shippingTrackedRef.current) {
      shippingTrackedRef.current = true;
      trackAddShippingInfo(trackable, expressTrackedVal, shippingTier, {
        shipping: effectiveDeliveryCharge,
        coupon: appliedCouponCode || undefined,
        discount: couponDiscount > 0 ? couponDiscount : undefined,
        checkoutFlow,
      });
    }

    if (!paymentTrackedRef.current) {
      paymentTrackedRef.current = true;
      trackAddPaymentInfo(trackable, expressTrackedVal, paymentMethod, {
        shipping: effectiveDeliveryCharge,
        coupon: appliedCouponCode || undefined,
        discount: couponDiscount > 0 ? couponDiscount : undefined,
        checkoutFlow,
      });
    }

    setSubmitting(true);
    const idempotencyKey = idempotencyKeyRef.current || createIdempotencyKey();
    idempotencyKeyRef.current = idempotencyKey;

    // IMPORTANT: Never put "dhaka" in city name for outside-Dhaka orders so
    // server resolveOrderDeliveryAccounting accurately classifies outside Dhaka.
    const city = isInsideDhaka ? 'Dhaka' : 'Other District';
    const zoneLabel = isInsideDhaka ? 'Inside Dhaka' : 'Outside Metro';

    const phIdentity = getPostHogBrowserIdentity();
    const resolvedFunnelVariant =
      readPersistedCheckoutFunnel()?.mode ??
      normalizeCheckoutFunnelMode(
        getPostHogFeatureFlag(CHECKOUT_FUNNEL_FLAG_KEY, { sendEvent: false })
      );

    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
          ...(phIdentity.distinctId ? { 'X-POSTHOG-DISTINCT-ID': phIdentity.distinctId } : {}),
          ...(phIdentity.sessionId ? { 'X-POSTHOG-SESSION-ID': phIdentity.sessionId } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          priceQuoteToken: quoteTokenOverride || priceQuoteToken || undefined,
          expressAddressMode: true,
          preserveCart: true,
          checkoutFlow,
          ...(resolvedFunnelVariant ? { funnelVariant: resolvedFunnelVariant } : {}),
          items: selectedItems.map((item) => ({
            productId: item.productId,
            variantId: item.variantId ?? undefined,
            quantity: item.quantity,
            pricingSource: 'REGULAR',
            price: item.unitPrice,
          })),
          addressData: {
            fullName: fullName.trim(),
            phoneNumber: normalizedPhone,
            city,
            zone: zoneLabel,
            area: '',
            streetAddress: streetAddress.trim(),
            street1: streetAddress.trim(),
            provinceRegion: city,
            pathao_city_id: isInsideDhaka ? 1 : null,
            pathao_zone_id: null,
            pathao_area_id: null,
          },
          paymentMethod,
          couponCode: appliedCouponCode || undefined,
          shippingCost: effectiveDeliveryCharge,
          customerDeliveryCharge: effectiveDeliveryCharge,
          courierDeliveryCharge: null,
          deliveryPricingSource: hasProductFreeDelivery ? 'PRODUCT_OFFER' : 'FALLBACK',
          deliveryOfferType: isFreeDeliveryUnlocked
            ? 'FREE'
            : isOutsideSubsidized || deliveryOffer?.type === 'FIXED'
              ? 'FIXED'
              : 'DEFAULT',
          shippingMethod: 'pathao',
          customerNote: `Express funnel: ${checkoutFlow} (${isInsideDhaka ? 'Inside Dhaka' : 'Outside Dhaka'})`,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (response.status === 409 && data?.code === 'PRICE_CHANGED') {
          setPriceRevisionQuote(data.quote || null);
          setPriceQuoteToken(data.priceQuoteToken || null);
          setPriceChanges(Array.isArray(data.changes) ? data.changes : []);
          setShowPriceRevisionModal(true);
          return;
        }

        idempotencyKeyRef.current = null;
        const message =
          typeof data?.error === 'string'
            ? data.error
            : typeof data?.message === 'string'
              ? data.message
              : 'Order could not be placed. Please try again.';
        setError(message);
        if (response.status >= 500) {
          capturePostHogException(new Error(message), {
            checkout_flow: checkoutFlow,
            status_code: response.status,
          });
        }
        return;
      }

      const nextURL =
        data?.paymentStep?.redirectURL ||
        data?.redirectURL ||
        `/checkout/order-confirmed?orderNumber=${encodeURIComponent(String(data?.orderNumber || ''))}`;

      idempotencyKeyRef.current = null;
      try {
        const orderMeta = JSON.stringify({
          orderId: data?.orderId || null,
          orderNumber: data?.orderNumber || null,
          paymentMethod,
          total: typeof data?.total === 'number' ? data.total : grandTotal,
          checkoutFlow,
          ts: Date.now(),
        });
        sessionStorage.setItem('mb_last_order_debug', orderMeta);
        localStorage.setItem('mb_last_order_debug', orderMeta);
      } catch {}

      if (onOrderSuccess && data?.orderNumber) {
        onOrderSuccess({ orderNumber: String(data.orderNumber), redirectURL: nextURL });
      }
      router.push(nextURL);
    } catch (err) {
      capturePostHogException(err, { checkout_flow: checkoutFlow, stage: 'submit_express_order' });
      setError(
        lang === 'bn'
          ? 'ইন্টারনেট সংযোগে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
          : 'Network connection failed. Please check your internet and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#1c3a13] border-t-transparent" />
        <p className="mt-3 text-xs font-medium text-[#5A615D]">{t.loadingOptions}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 font-sans text-[#1c3a13]">
      {/* Header Row (Inline title + Language Toggle) */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF7D8] px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-[#1c3a13]">
            <Sparkles className="h-3 w-3 text-[#4b6723]" aria-hidden="true" />
            {t.badge}
          </span>
          {mode === 'inline' && (
            <div className="mt-1.5">
              <h2 className="text-lg font-bold tracking-tight text-[#062402]">
                {t.inlineTitle}
              </h2>
              <p className="text-xs text-[#5A615D]">{t.inlineSubtitle}</p>
            </div>
          )}
        </div>

        {/* Bangla / English Switch */}
        <div className="inline-flex shrink-0 items-center rounded-xl border border-[#E2DED8] bg-[#F2F6F0] p-1">
          <button
            type="button"
            onClick={() => setLang('bn')}
            className={`h-7 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold leading-none transition-all ${
              lang === 'bn' ? 'bg-[#1c3a13] text-white shadow-2xs' : 'text-[#5A615D] hover:text-[#1c3a13]'
            }`}
          >
            বাংলা
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`h-7 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold leading-none transition-all ${
              lang === 'en' ? 'bg-[#1c3a13] text-white shadow-2xs' : 'text-[#5A615D] hover:text-[#1c3a13]'
            }`}
          >
            EN
          </button>
        </div>
      </div>

      {/* Multi-Variant Quantity Selector */}
      <section className="rounded-2xl border border-[#E2DED8] bg-white p-3.5 shadow-[0_1px_4px_rgba(6,36,2,0.03)]">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-[#062402]">{t.variantHeading}</h3>
            {hasVariants && (
              <p className="text-[11px] text-[#5A615D]">{t.variantSub}</p>
            )}
          </div>
          {totalUnits > 0 && (
            <span className="shrink-0 rounded-full bg-[#EAF7D8] px-2.5 py-0.5 text-[11px] font-bold text-[#1c3a13]">
              {t.selectedSummary}: {totalUnits}
            </span>
          )}
        </div>

        {hasVariants ? (
          <div className="max-h-56 space-y-2 overflow-y-auto pr-0.5">
            {resolvedVariants.map((variant) => {
              const qty = selectedQuantities[variant.id] ?? 0;
              const isSelected = qty > 0;
              const varUnlimited = isVariantUnlimited(variant);
              const outOfStock = !varUnlimited && variant.stock <= 0;
              const label = toVariantLabel(variant);

              return (
                <div
                  key={variant.id}
                  className={`flex items-center gap-2.5 rounded-xl border p-2.5 transition-all ${
                    isSelected
                      ? 'border-[#1c3a13] bg-[#F2F6F0]/80'
                      : 'border-[#E2DED8]/80 bg-[#fcfcf7]'
                  } ${outOfStock ? 'opacity-55' : ''}`}
                >
                  <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-white border border-[#E2DED8]/60">
                    {variant.image || resolvedProductImage ? (
                      <CatalogProductImage
                        src={variant.image || resolvedProductImage}
                        alt={label}
                        sizes="44px"
                        padding="sm"
                      />
                    ) : null}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-bold text-[#062402]">{label}</p>
                    <p className="mt-0.5 text-[11px] font-medium text-[#5A615D] font-price">
                      {formatPrice(variant.price)} ·{' '}
                      <span className={outOfStock ? 'text-[#8B261D]' : 'text-[#4b6723]'}>
                        {outOfStock
                          ? t.outOfStock
                          : variant.stock > 0
                            ? `${variant.stock} ${t.inStock}`
                            : t.backorderAvailable}
                      </span>
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1 rounded-xl border border-[#1c3a13]/20 bg-white p-1">
                    <button
                      type="button"
                      disabled={qty <= 0 || submitting}
                      onClick={() => updateVariantQty(variant.id, qty - 1, variant.stock, varUnlimited)}
                      aria-label={`Decrease ${label}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#1c3a13] hover:bg-[#F2F6F0] disabled:opacity-35 transition"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-6 text-center font-price text-xs font-bold text-[#062402]">
                      {qty}
                    </span>
                    <button
                      type="button"
                      disabled={
                        outOfStock ||
                        (!varUnlimited && qty >= variant.stock) ||
                        (varUnlimited && qty >= 99) ||
                        submitting
                      }
                      onClick={() => updateVariantQty(variant.id, qty + 1, variant.stock, varUnlimited)}
                      aria-label={`Increase ${label}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1c3a13] text-white hover:bg-[#122A16] disabled:bg-stone-200 disabled:text-stone-400 transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-[#1c3a13]/30 bg-[#F2F6F0]/60 p-2.5">
            <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-white border border-[#E2DED8]/60">
              {resolvedProductImage ? (
                <CatalogProductImage
                  src={resolvedProductImage}
                  alt={resolvedProductName}
                  sizes="48px"
                  padding="sm"
                />
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-[#062402]">{resolvedProductName}</p>
              <p className="mt-0.5 text-[11px] font-semibold text-[#4b6723] font-price">
                {formatPrice(resolvedBasePrice)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1 rounded-xl border border-[#1c3a13]/20 bg-white p-1">
              <button
                type="button"
                disabled={(selectedQuantities.simple ?? 0) <= 1 || submitting}
                onClick={() =>
                  updateVariantQty(
                    'simple',
                    (selectedQuantities.simple ?? 1) - 1,
                    simpleStock,
                    isSimpleUnlimited
                  )
                }
                aria-label="Decrease quantity"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#1c3a13] hover:bg-[#F2F6F0] disabled:opacity-35 transition"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-6 text-center font-price text-xs font-bold text-[#062402]">
                {selectedQuantities.simple ?? 0}
              </span>
              <button
                type="button"
                disabled={
                  submitting ||
                  (!isSimpleUnlimited &&
                    (simpleStock <= 0 || (selectedQuantities.simple ?? 0) >= simpleStock)) ||
                  (isSimpleUnlimited && (selectedQuantities.simple ?? 0) >= 99)
                }
                onClick={() =>
                  updateVariantQty(
                    'simple',
                    (selectedQuantities.simple ?? 0) + 1,
                    simpleStock,
                    isSimpleUnlimited
                  )
                }
                aria-label="Increase quantity"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1c3a13] text-white hover:bg-[#122A16] disabled:bg-stone-200 disabled:text-stone-400 transition"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Selected Pills Summary */}
        {hasVariants && selectedItems.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[#E2DED8]/60 pt-2.5">
            {selectedItems.map((item) => (
              <span
                key={item.key}
                className="inline-flex items-center gap-1 rounded-full bg-[#EAF7D8] px-2.5 py-0.5 text-[11px] font-bold text-[#1c3a13]"
              >
                {item.label} × {item.quantity}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Free Delivery Progress Pill */}
      {targetFreeThreshold > 0 && (
        <div className="rounded-2xl border border-[#ccee9b]/70 bg-[#EAF7D8]/60 px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#1c3a13]">
            <span className="flex items-center gap-1.5">
              <Truck className="h-3.5 w-3.5 shrink-0 text-[#4b6723]" aria-hidden="true" />
              {isFreeDeliveryUnlocked
                ? t.freeDeliveryUnlocked
                : t.freeDeliveryRemaining(formatPrice(remainingForFreeDelivery))}
            </span>
          </div>
          {!isFreeDeliveryUnlocked && (
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/80">
              <div
                className="h-full rounded-full bg-[#1c3a13] transition-all duration-300"
                style={{ width: `${freeDeliveryProgressPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Customer Delivery Form (Masked for PostHog Session Replay) */}
      <section
        data-ph-mask="true"
        className="space-y-3 rounded-2xl border border-[#E2DED8] bg-white p-3.5 shadow-[0_1px_4px_rgba(6,36,2,0.03)]"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`express-name-${checkoutFlow}`}
              className="mb-1 block text-xs font-bold text-[#062402]"
            >
              {t.nameLabel} <span className="text-[#8B261D]">*</span>
            </label>
            <input
              id={`express-name-${checkoutFlow}`}
              type="text"
              value={fullName}
              onFocus={fireInitiateCheckoutOnce}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={t.namePlaceholder}
              className={`h-11 w-full min-w-0 rounded-xl border bg-[#fcfcf7] px-3.5 text-base text-[#062402] outline-none transition focus:bg-white ${
                submitAttempted && nameInvalid
                  ? 'border-[#8B261D]'
                  : 'border-[#E2DED8] focus:border-[#1c3a13]'
              }`}
            />
          </div>

          <div>
            <label
              htmlFor={`express-phone-${checkoutFlow}`}
              className="mb-1 block text-xs font-bold text-[#062402]"
            >
              {t.phoneLabel} <span className="text-[#8B261D]">*</span>
            </label>
            <div
              className={`flex h-11 w-full items-center overflow-hidden rounded-xl border bg-[#fcfcf7] transition focus-within:bg-white ${
                (submitAttempted && phoneInvalid) || (phone.length > 0 && phoneInvalid && phone.length >= 11)
                  ? 'border-[#8B261D]'
                  : 'border-[#E2DED8] focus-within:border-[#1c3a13]'
              }`}
            >
              <span className="flex h-full shrink-0 items-center border-r border-[#E2DED8] bg-[#F2F6F0]/60 px-3 text-xs font-bold text-[#5A615D] select-none">
                +88
              </span>
              <input
                id={`express-phone-${checkoutFlow}`}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={20}
                value={phone}
                onFocus={fireInitiateCheckoutOnce}
                onChange={(e) => setPhone(sanitizeBdPhoneInput(e.target.value))}
                onBlur={() =>
                  setPhone((curr) => normalizeBangladeshPhoneNumber(curr) || sanitizeBdPhoneInput(curr))
                }
                placeholder={t.phonePlaceholder}
                className="h-full min-w-0 flex-1 bg-transparent px-3 text-base font-medium text-[#062402] outline-none"
              />
            </div>
            {phone.length > 0 && phoneInvalid && (submitAttempted || phone.length >= 11) && (
              <p className="mt-1 text-[11px] font-medium text-[#8B261D]">{t.phoneError}</p>
            )}
          </div>
        </div>

        {/* Inside Dhaka vs Outside Dhaka Cards */}
        <div>
          <span className="mb-1.5 block text-xs font-bold text-[#062402]">
            {t.areaLabel} <span className="text-[#8B261D]">*</span>
          </span>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                fireInitiateCheckoutOnce();
                setZone('inside_dhaka');
              }}
              className={`flex items-center justify-between gap-1.5 rounded-xl border p-2.5 text-left transition-all touch-manipulation ${
                isInsideDhaka
                  ? 'border-[#1c3a13] bg-[#F2F6F0] ring-1 ring-[#1c3a13]/20'
                  : 'border-[#E2DED8] bg-[#fcfcf7] hover:border-[#1c3a13]/40'
              }`}
            >
              <div>
                <p className="text-xs font-bold text-[#062402]">{t.insideDhaka}</p>
                <p className="text-[11px] text-[#5A615D]">{t.insideDhakaEta}</p>
              </div>
              <span className="text-xs font-bold text-[#1c3a13] font-price">
                {hasProductFreeDelivery || subtotal >= freeDelivery.dhakaThreshold
                  ? t.free
                  : formatPrice(baseDhakaFee)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                fireInitiateCheckoutOnce();
                setZone('outside_dhaka');
              }}
              className={`flex items-center justify-between gap-1.5 rounded-xl border p-2.5 text-left transition-all touch-manipulation ${
                !isInsideDhaka
                  ? 'border-[#1c3a13] bg-[#F2F6F0] ring-1 ring-[#1c3a13]/20'
                  : 'border-[#E2DED8] bg-[#fcfcf7] hover:border-[#1c3a13]/40'
              }`}
            >
              <div>
                <p className="text-xs font-bold text-[#062402]">{t.outsideDhaka}</p>
                <p className="text-[11px] text-[#5A615D]">{t.outsideDhakaEta}</p>
              </div>
              <span className="text-xs font-bold text-[#1c3a13] font-price">
                {hasProductFreeDelivery || subtotal >= freeDelivery.nationwideThreshold
                  ? t.free
                  : isOutsideSubsidized && typeof subsidizedFee === 'number'
                    ? formatPrice(Math.min(baseOutsideFee, subsidizedFee))
                    : formatPrice(baseOutsideFee)}
              </span>
            </button>
          </div>
          {isOutsideSubsidized && typeof subsidizedFee === 'number' && (
            <p className="mt-1.5 text-[11px] font-semibold text-[#4b6723]">
              {t.subsidizedBadge(formatPrice(subsidizedFee))}
            </p>
          )}
        </div>

        {/* Full Address */}
        <div>
          <label
            htmlFor={`express-address-${checkoutFlow}`}
            className="mb-1 block text-xs font-bold text-[#062402]"
          >
            {t.addressLabel} <span className="text-[#8B261D]">*</span>
          </label>
          <textarea
            id={`express-address-${checkoutFlow}`}
            rows={3}
            value={streetAddress}
            onFocus={fireInitiateCheckoutOnce}
            onChange={(e) => setStreetAddress(e.target.value)}
            placeholder={t.addressPlaceholder}
            className={`min-h-[84px] w-full min-w-0 rounded-xl border bg-[#fcfcf7] px-3.5 py-2.5 text-base text-[#062402] outline-none transition focus:bg-white ${
              submitAttempted && addressInvalid
                ? 'border-[#8B261D]'
                : 'border-[#E2DED8] focus:border-[#1c3a13]'
            }`}
          />
        </div>
      </section>

      {/* Payment Method Selector (COD default + enabled bKash/Nagad) */}
      <section className="rounded-2xl border border-[#E2DED8] bg-white p-3.5 shadow-[0_1px_4px_rgba(6,36,2,0.03)]">
        <h3 className="mb-2 text-xs font-bold text-[#062402]">{t.paymentLabel}</h3>
        <div className="space-y-2">
          {enabledOnlineMethods.map((method) => {
            const active = paymentMethod === method;
            const title =
              method === 'cod'
                ? t.codTitle
                : method === 'bkash'
                  ? t.bkashTitle
                  : t.nagadTitle;
            return (
              <button
                key={method}
                type="button"
                onClick={() => {
                  fireInitiateCheckoutOnce();
                  setPaymentMethod(method);
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-all ${
                  active
                    ? 'border-[#1c3a13] bg-[#F2F6F0]'
                    : 'border-[#E2DED8] bg-[#fcfcf7] hover:border-[#1c3a13]/40'
                }`}
              >
                <div>
                  <p className="text-xs font-bold text-[#062402]">{title}</p>
                  {method === 'cod' && (
                    <p className="text-[11px] text-[#5A615D]">{t.codSub}</p>
                  )}
                </div>
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                    active
                      ? 'border-[#1c3a13] bg-[#1c3a13] text-white'
                      : 'border-[#B5C4BB] bg-white'
                  }`}
                >
                  {active && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Offer Engine Promo / Coupon Box */}
      {couponsEnabled && (
        <section className="rounded-2xl border border-[#E2DED8] bg-white p-3.5 text-xs shadow-[0_1px_4px_rgba(6,36,2,0.03)]">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-bold text-[#062402]">{t.promoLabel}</span>
          </div>
          {appliedCouponCode ? (
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2">
              <span className="flex items-center gap-1.5 font-semibold text-emerald-800">
                <Sparkles className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span className="font-mono font-bold">{appliedCouponCode}</span>
                {couponDiscount > 0 ? <span>(-{formatPrice(couponDiscount)})</span> : couponEval.isFreeShipCoupon ? <span>(Free Delivery)</span> : null}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAppliedCouponCode('');
                  setValidatedCouponRule(null);
                  setCouponError(null);
                }}
                className="min-h-11 sm:min-h-8 shrink-0 whitespace-nowrap rounded-[6px] px-2.5 text-xs font-semibold text-[#C81E1E] [@media(hover:hover)]:hover:bg-[#FDF0F0] transition-colors duration-150 touch-manipulation"
              >
                {t.promoRemove}
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex w-full items-center gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => {
                    setCouponInput(e.target.value.toUpperCase());
                    if (couponError) setCouponError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleApplyExpressCoupon();
                    }
                  }}
                  placeholder={t.promoPlaceholder}
                  className="h-11 min-w-0 flex-1 rounded-[6px] border border-[#D4D4D4] bg-white px-3.5 text-base font-medium uppercase tracking-wide text-[#062402] outline-none transition-[border-color] duration-150 focus:border-[#1c3a13]"
                />
                <button
                  type="button"
                  onClick={() => void handleApplyExpressCoupon()}
                  disabled={!couponInput.trim() || couponValidating}
                  className="inline-flex h-11 min-h-11 shrink-0 whitespace-nowrap items-center justify-center rounded-[6px] border border-[#D4D4D4] bg-white px-4 text-sm font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-[border-color,color,transform] duration-150 [@media(hover:hover)]:hover:border-[#1C3A13] [@media(hover:hover)]:hover:text-[#1C3A13] active:scale-[0.98] disabled:bg-[#F2F2F2] disabled:text-[#8F8F8F] disabled:border-[#E2DED8] disabled:shadow-none touch-manipulation"
                >
                  {couponValidating ? '...' : t.promoApply}
                </button>
              </div>
              {activeOfferCoupons.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {activeOfferCoupons.slice(0, 3).map((c) => (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => handleApplyExpressCoupon(c.code)}
                      className="inline-flex min-h-11 sm:min-h-8 shrink-0 whitespace-nowrap items-center rounded-full border border-dashed border-[#1c3a13]/35 bg-[#EEF4EA] px-3.5 text-xs font-semibold text-[#1c3a13] [@media(hover:hover)]:hover:bg-[#1c3a13] [@media(hover:hover)]:hover:text-white active:scale-[0.98] transition-[background-color,color,transform] duration-150 touch-manipulation"
                    >
                      {c.code}
                    </button>
                  ))}
                </div>
              )}
              {(couponError || couponEval.promoError) && (
                <p className="text-[11px] font-medium text-[#8B261D]">
                  {couponError || couponEval.promoError}
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Live Order Summary */}
      <section className="rounded-2xl border border-[#E2DED8] bg-[#F2F6F0]/70 p-3.5 text-xs">
        <div className="flex items-center justify-between text-[#5A615D]">
          <span>
            {t.subtotal} ({totalUnits})
          </span>
          <span className="font-bold text-[#062402] font-price">{formatPrice(subtotal)}</span>
        </div>
        {couponDiscount > 0 && (
          <div className="mt-1.5 flex items-center justify-between text-emerald-700 font-semibold">
            <span>{t.couponDiscount} ({appliedCouponCode})</span>
            <span className="font-price">-{formatPrice(couponDiscount)}</span>
          </div>
        )}
        <div className="mt-1.5 flex items-center justify-between text-[#5A615D]">
          <span>{t.deliveryFee}</span>
          <span
            className={`font-bold font-price ${
              effectiveDeliveryCharge === 0 ? 'text-[#4b6723]' : 'text-[#062402]'
            }`}
          >
            {effectiveDeliveryCharge === 0 ? t.free : formatPrice(effectiveDeliveryCharge)}
          </span>
        </div>
        <div className="mt-2.5 flex items-center justify-between border-t border-[#E2DED8] pt-2.5 text-sm font-bold text-[#062402]">
          <span>{t.totalPayable}</span>
          <span className="text-base font-black text-[#1c3a13] font-price">
            {formatPrice(grandTotal)}
          </span>
        </div>
      </section>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-[#F0D5D1] bg-[#FDF6F5] p-3 text-xs font-semibold text-[#8B261D]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Primary Submit CTA (Solid #1C3A13 Pill + 4-Dir 260ms Slide) */}
      <button
        type="button"
        disabled={submitting || itemsInvalid}
        onClick={() => void submitExpressOrder()}
        data-enter="left"
        {...directionalPillHandlers}
        className="minsah-pill-slide flex min-h-12 w-full items-center justify-center gap-2 px-5 py-2.5 text-[15px] font-medium leading-tight text-center shadow-[0_6px_20px_rgba(28,58,19,0.22)]"
      >
        {submitting ? (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
            <span>{t.submitting}</span>
          </>
        ) : (
          <>
            {paymentMethod === 'cod' ? (
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Lock className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {paymentMethod === 'cod'
                ? t.confirmCod(formatPrice(grandTotal))
                : t.confirmOnline(
                    paymentMethod === 'bkash' ? 'bKash' : 'Nagad',
                    formatPrice(grandTotal)
                  )}
            </span>
          </>
        )}
      </button>

      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] font-medium text-[#5A615D]">
        <ShieldCheck className="h-3.5 w-3.5 text-[#4b6723]" aria-hidden="true" />
        <span>{t.trustLine}</span>
      </p>

      <PriceRevisionConsentModal
        isOpen={showPriceRevisionModal}
        onClose={() => {
          setShowPriceRevisionModal(false);
          setPriceQuoteToken(null);
        }}
        onAccept={(token) => {
          setShowPriceRevisionModal(false);
          setPriceQuoteToken(token);
          void submitExpressOrder(token);
        }}
        priceQuoteToken={priceQuoteToken || ''}
        changes={priceChanges}
        quote={priceRevisionQuote}
        isSubmitting={submitting}
      />
    </div>
  );
}
