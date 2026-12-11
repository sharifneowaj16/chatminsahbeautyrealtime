'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef, ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import { trackAddToCart, trackAddToCartBundle } from '@/lib/tracking/ecommerce';
import { calculateCartOffers, DELIVERY_CONFIG, type PromoRule } from '@/lib/commerce/offer-engine';
import { useOfferEngine } from './OfferEngineContext';
import { extractVariantAttributes, generateCartItemId, generateCanonicalLineKey } from '@/utils/cartItemHelper';

export interface ProductVariantItem {
  id: string;
  sku?: string;
  name: string;
  price: number;
  stock?: number;
  attributes?: Record<string, any> | null;
  image?: string | null;
}

// ── Types ──────────────────────────────────────────────────────────────────
export interface CartItem {
  id: string;          // lineKey ?? (variantId ?? productId) (used as React key & local lookup)
  lineKey?: string;    // Canonical JSON array line key
  cartItemId?: string; // DB CartItem.id (used for PATCH/DELETE /api/cart/:id)
  productId?: string;  // DB Product.id (MUST be sent to /api/orders)
  variantId?: string | null;
  pricingSource?: 'REGULAR' | 'FLASH_DEAL' | 'BUNDLE' | 'LEGACY_UNATTRIBUTED' | string;
  campaignRef?: string | null;
  bundleId?: string | null;
  bundleGroupId?: string | null;
  bundleInstanceId?: string | null;
  limitType?: 'LIMITED' | 'UNLIMITED' | 'LEGACY_UNCONFIGURED' | null;
  maxUnitsPerCustomer?: number | null;
  name: string;
  price: number;
  quantity: number;
  image: string;
  sku?: string;
  productSku?: string;
  variantSku?: string | null;
  variantName?: string | null;
  size?: string | null;
  color?: string | null;
  shade?: string | null;
  bundleSource?: 'hero-card' | 'custom-drawer' | null;
  bundleName?: string | null;
  bundleDiscountRatio?: number | null;
  isBundle?: boolean | null;
  hasFreeDelivery?: boolean | null;
  variantImage?: string | null;
  weight?: number | null;
  shippingWeight?: number | null;
  /** Available stock for display only. Null means unknown/unlimited. */
  stock?: number | null;
  /** Maximum purchasable quantity when inventory is enforced. Null means no client cap. */
  maxQuantity?: number | null;
  /** Available variants of this product for in-cart switching */
  availableVariants?: ProductVariantItem[];
}


export interface AddItemOptions {
  /** Set to false when a caller will emit one combined tracking event itself. */
  track?: boolean;
}

export interface Address {
  id: string;
  fullName: string;
  phoneNumber: string;
  landmark?: string;
  provinceRegion: string;
  city: string;
  zone: string;
  address: string;
  type: 'home' | 'office';
  isDefault: boolean;
  coordinates?: { lat: number; lng: number };
  pathao_city_id?: number | null;
  pathao_zone_id?: number | null;
  pathao_area_id?: number | null;
}

export interface PaymentMethod {
  id: string;
  type: 'cod' | 'bkash' | 'nagad';
  name: string;
  icon?: string;
  details?: string;
}

interface CartContextType {
  items: CartItem[];
  addItem: (item: CartItem, options?: AddItemOptions) => Promise<boolean>;
  addBundleItems: (items: CartItem[], options?: AddItemOptions) => Promise<boolean>;
  updateItemVariant: (itemId: string, newVariant: ProductVariantItem) => Promise<boolean>;
  removeItem: (itemId: string) => Promise<boolean>;
  updateQuantity: (itemId: string, quantity: number) => Promise<boolean>;
  clearCart: () => Promise<boolean>;
  subtotal: number;
  shippingCost: number;
  tax: number;
  promoCode: string;
  appliedPromoRule: PromoRule | null;
  setPromoCode: (code: string) => void;
  applyPromoCode: (codeOverride?: string, rulesOverride?: PromoRule[]) => Promise<boolean>;
  removePromoCode: () => void;
  discount: number;
  addresses: Address[];
  selectedAddress: Address | null;
  setSelectedAddress: (address: Address | null) => void;
  addAddress: (address: Omit<Address, 'id'>) => void;
  updateAddress: (id: string, address: Partial<Address>) => void;
  deleteAddress: (id: string) => void;
  paymentMethods: PaymentMethod[];
  selectedPaymentMethod: PaymentMethod | null;
  setSelectedPaymentMethod: (method: PaymentMethod | null) => void;
  cartLoading: boolean;
  cartHydrated: boolean;
  freeDeliveryConfig: {
    nationwideThreshold: number;
    dhakaThreshold: number;
  };
  freeDeliveryThreshold: number;
  isFreeDeliveryUnlocked: boolean;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

const CART_LINE_META_KEY = 'minsah_cart_line_meta';
type StoredCartLineMeta = {
  price: number;
  name?: string;
  bundleName?: string | null;
  bundleDiscountRatio?: number | null;
  bundleSource?: 'hero-card' | 'custom-drawer' | null;
  isBundle?: boolean | null;
  updatedAt: number;
};

function readCartLineMetaMap(): Record<string, StoredCartLineMeta> {
  if (typeof window === 'undefined') return {};
  try {
    const rawMeta = localStorage.getItem(CART_LINE_META_KEY);
    if (!rawMeta) return {};
    const parsed = JSON.parse(rawMeta) as Record<string, StoredCartLineMeta>;
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const cleaned: Record<string, StoredCartLineMeta> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.price === 'number' && v.price > 0 && (!v.updatedAt || v.updatedAt >= cutoff)) {
        cleaned[k] = v;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function saveCartLineMeta(lineKey: string, item: CartItem) {
  if (typeof window === 'undefined') return;
  if (item.pricingSource !== 'BUNDLE' && item.pricingSource !== 'FLASH_DEAL' && !item.isBundle) return;
  if (typeof item.price !== 'number' || item.price <= 0) return;
  try {
    const map = readCartLineMetaMap();
    map[lineKey] = {
      price: item.price,
      name: item.name,
      bundleName: item.bundleName ?? null,
      bundleDiscountRatio: item.bundleDiscountRatio ?? null,
      bundleSource: item.bundleSource ?? null,
      isBundle: Boolean(item.isBundle || item.pricingSource === 'BUNDLE'),
      updatedAt: Date.now(),
    };
    localStorage.setItem(CART_LINE_META_KEY, JSON.stringify(map));
  } catch {}
}

function removeCartLineMeta(lineKey?: string | null) {
  if (typeof window === 'undefined' || !lineKey) return;
  try {
    const map = readCartLineMetaMap();
    if (lineKey in map) {
      delete map[lineKey];
      localStorage.setItem(CART_LINE_META_KEY, JSON.stringify(map));
    }
  } catch {}
}

function clearCartLineMeta() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(CART_LINE_META_KEY);
  } catch {}
}

const PAYMENT_METHODS: PaymentMethod[] = [
  { id: '1', type: 'cod', name: 'Cash on Delivery', icon: '💵' },
  { id: '2', type: 'bkash', name: 'bKash', icon: '💳' },
  { id: '3', type: 'nagad', name: 'Nagad', icon: '💰' },
];

function getAttributeValue(attributes: Record<string, string>, keys: string[]): string | null {
  for (const key of keys) {
    const exact = attributes[key];
    if (exact) return exact;
  }

  const normalizedKeys = new Set(keys.map((key) => key.toLowerCase()));
  for (const [key, value] of Object.entries(attributes)) {
    if (normalizedKeys.has(key.toLowerCase()) && value) return value;
  }

  return null;
}

// ── Map API response item → CartItem ──────────────────────────────────────
// IMPORTANT:
//   item.id        = variantId ?? productId  (local key only)
//   item.productId = always the real Product.id  ← order API needs this
function mapApiItem(apiItem: {
  id: string;           // DB CartItem.id
  productId: string;    // DB Product.id
  variantId: string | null;
  quantity: number;
  lineKey?: string | null;
  pricingSource?: string | null;
  campaignRef?: string | null;
  bundleId?: string | null;
  bundleGroupId?: string | null;
  bundleInstanceId?: string | null;
  product: {
    id: string;
    name: string;
    price: number;
    image: string | null;
    brand: string | null;
    sku?: string | null;
    stock: number;
    slug: string;
    weight?: number | null;
    shippingWeight?: number | null;
    trackInventory?: boolean | null;
    allowBackorder?: boolean | null;
    hasFreeDelivery?: boolean | null;
    variants?: ProductVariantItem[];
  };
  variant: {
    id: string;
    name: string;
    price: number;
    stock: number;
    sku?: string | null;
    attributes: Record<string, string> | null;
  } | null;
}): CartItem {
  const price  = apiItem.variant?.price ?? apiItem.product.price;
  const attrs  = apiItem.variant?.attributes ?? {};
  const size   = getAttributeValue(attrs, ['size', 'Size']);
  const color  = getAttributeValue(attrs, ['color', 'Color', 'shade', 'Shade']);

  const variantParts = [size, color].filter(Boolean);
  const variantName  = apiItem.variant
    ? (variantParts.length > 0 ? variantParts.join(' / ') : apiItem.variant.name)
    : null;
  const availableStock = apiItem.variant?.stock ?? apiItem.product.stock ?? null;
  const maxQuantity = apiItem.product.trackInventory && !apiItem.product.allowBackorder
    ? availableStock
    : null;

  const canonicalLineKey = apiItem.lineKey || generateCanonicalLineKey({
    pricingSource: apiItem.pricingSource || 'REGULAR',
    campaignRef: apiItem.campaignRef || null,
    bundleId: apiItem.bundleId || null,
    bundleGroupId: apiItem.bundleGroupId || null,
    bundleInstanceId: apiItem.bundleInstanceId || null,
    productId: apiItem.productId,
    variantId: apiItem.variantId,
    id: apiItem.id,
  });

  const isBundleLine = Boolean(apiItem.pricingSource === 'BUNDLE' || apiItem.bundleId);
  const metaMap = readCartLineMetaMap();
  const savedMeta = metaMap[canonicalLineKey];
  const resolvedPrice =
    savedMeta &&
    (isBundleLine || apiItem.pricingSource === 'FLASH_DEAL') &&
    savedMeta.price > 0 &&
    savedMeta.price <= price
      ? savedMeta.price
      : price;
  const resolvedName =
    savedMeta?.name && isBundleLine ? savedMeta.name : apiItem.product.name;

  return {
    id: canonicalLineKey,
    lineKey: canonicalLineKey,
    pricingSource: apiItem.pricingSource || 'REGULAR',
    campaignRef: apiItem.campaignRef || null,
    bundleId: apiItem.bundleId || null,
    bundleGroupId: apiItem.bundleGroupId || null,
    bundleInstanceId: apiItem.bundleInstanceId || null,
    isBundle: isBundleLine,
    bundleName: savedMeta?.bundleName ?? null,
    bundleDiscountRatio: savedMeta?.bundleDiscountRatio ?? null,
    bundleSource: savedMeta?.bundleSource ?? null,
    hasFreeDelivery: Boolean(apiItem.product.hasFreeDelivery),

    // DB IDs — kept separate so order placement always has the right value
    cartItemId: apiItem.id,
    productId:  apiItem.productId,   // ← never null/undefined
    variantId:  apiItem.variantId,   // ← null when no variant

    name:     resolvedName,
    price:    resolvedPrice,
    quantity: apiItem.quantity,
    image:    apiItem.product.image ?? '',
    sku:      apiItem.variant?.sku ?? apiItem.product.sku ?? undefined,
    productSku: apiItem.product.sku ?? undefined,
    variantSku: apiItem.variant?.sku ?? null,
    variantName,
    size,
    color,
    weight: apiItem.product.weight ?? null,
    shippingWeight: apiItem.product.shippingWeight ?? null,
    stock: availableStock,
    maxQuantity,
    availableVariants: apiItem.product.variants ?? undefined,
  };
}


function normalizeQuantity(quantity: number): number {
  const next = Math.trunc(Number(quantity));
  return Number.isFinite(next) ? next : 0;
}

function clampCartQuantity(quantity: number, maxQuantity?: number | null): number {
  const normalized = normalizeQuantity(quantity);
  if (normalized <= 0) return 0;
  if (typeof maxQuantity === 'number' && Number.isFinite(maxQuantity)) {
    return Math.max(0, Math.min(normalized, Math.max(0, maxQuantity)));
  }
  return normalized;
}

function mergeCartItem(existing: CartItem, incoming: CartItem): CartItem {
  const maxQuantity = incoming.maxQuantity ?? existing.maxQuantity ?? null;
  const quantity = clampCartQuantity(existing.quantity + incoming.quantity, maxQuantity);
  return {
    ...existing,
    ...incoming,
    cartItemId: incoming.cartItemId ?? existing.cartItemId,
    quantity,
    maxQuantity,
    stock: incoming.stock ?? existing.stock ?? null,
  };
}

// ── Provider ───────────────────────────────────────────────────────────────
export function CartProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, refreshToken } = useAuth();
  const { pushToast } = useToast();
  const {
    config: offerConfig,
    coupons: activeCoupons,
    isLoading: isOfferLoading,
    freeDelivery: offerFreeDelivery,
  } = useOfferEngine();

  const [items, setItems]               = useState<CartItem[]>([]);
  const [cartLoading, setCartLoading]   = useState(true);
  const [cartHydrated, setCartHydrated] = useState(false);
  const hasLoadedGuestCartRef           = useRef(false);
  const [promoCode, setPromoCode]     = useState('');

  // Hydrate saved promo code on mount so page refresh preserves applied coupon
  useEffect(() => {
    try {
      const savedCode = localStorage.getItem('minsah_promo_code');
      if (savedCode && savedCode.trim()) {
        setPromoCode(savedCode.trim().toUpperCase());
      }
    } catch {}
  }, []);
  const [discount, setDiscount]       = useState(0);
  const [validatedPromoRule, setValidatedPromoRule] = useState<PromoRule | null>(null);
  const [addresses, setAddresses]     = useState<Address[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<Address | null>(null);
  const cartSyncVersionRef = useRef(0);

  const paymentMethods = PAYMENT_METHODS;
  const [selectedPaymentMethod, setSelectedPaymentMethod] =
    useState<PaymentMethod | null>(PAYMENT_METHODS[0] ?? null);

  const couponsEnabled = offerConfig?.couponsEnabled !== false;

  const freeDeliveryConfig = useMemo(() => ({
    nationwideThreshold: offerFreeDelivery?.nationwideThreshold ?? DELIVERY_CONFIG.NATIONWIDE_THRESHOLD,
    dhakaThreshold: offerFreeDelivery?.dhakaThreshold ?? DELIVERY_CONFIG.DHAKA_METRO_THRESHOLD,
  }), [offerFreeDelivery]);

  const subtotal     = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const shippingCost = 0;
  const tax          = 0;
  const total        = subtotal + shippingCost - discount;

  const effectiveCoupons = useMemo(() => {
    if (!couponsEnabled) return [];
    const merged: PromoRule[] = [];
    const seen = new Set<string>();
    if (validatedPromoRule && validatedPromoRule.code) {
      const key = validatedPromoRule.code.trim().toUpperCase();
      seen.add(key);
      merged.push(validatedPromoRule);
    }
    for (const c of activeCoupons) {
      if (!c || !c.code) continue;
      const key = c.code.trim().toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(c);
      }
    }
    return merged;
  }, [couponsEnabled, validatedPromoRule, activeCoupons]);

  const offerEvaluation = useMemo(() => {
    return calculateCartOffers({
      items,
      subtotal,
      promoCode,
      destinationCity: selectedAddress?.city || null,
      freeDeliveryConfig,
      availableCoupons: effectiveCoupons,
      couponsEnabled,
      antiConflict: offerConfig?.antiConflict ?? { strictAntiStacking: true, maxCartDiscountCap: 0 },
    });
  }, [items, subtotal, promoCode, selectedAddress?.city, freeDeliveryConfig, couponsEnabled, effectiveCoupons, offerConfig?.antiConflict]);

  const isFreeDeliveryUnlocked = offerEvaluation.isFreeDeliveryUnlocked;

  // Keep discount synchronized with offer evaluation when promoCode is active
  useEffect(() => {
    if (couponsEnabled && promoCode && offerEvaluation.appliedPromoRule) {
      setDiscount(offerEvaluation.promoDiscount);
    } else if ((!promoCode || !couponsEnabled || !offerEvaluation.appliedPromoRule) && discount !== 0) {
      setDiscount(0);
    }
  }, [promoCode, couponsEnabled, offerEvaluation.appliedPromoRule, offerEvaluation.promoDiscount, discount]);

  // Step 4: Race-safe server revalidation when promoCode is restored or Offer Engine settings change
  useEffect(() => {
    if (isOfferLoading) return;
    if (!promoCode) return;

    if (!couponsEnabled) {
      setPromoCode('');
      setValidatedPromoRule(null);
      setDiscount(0);
      try {
        localStorage.removeItem('minsah_promo_code');
        sessionStorage.removeItem('minsah_promo_code');
      } catch {}
      pushToast({
        title: 'Promo vouchers are currently disabled',
        tone: 'info',
      });
      return;
    }

    const normalizedCode = promoCode.trim().toUpperCase();
    const alreadyValidated =
      validatedPromoRule &&
      validatedPromoRule.code.trim().toUpperCase() === normalizedCode &&
      validatedPromoRule.isActive !== false;
    const matchedPublic = activeCoupons.find(
      (c) => c && c.code && c.code.trim().toUpperCase() === normalizedCode && c.isActive !== false
    );

    if (alreadyValidated || matchedPublic) {
      if (!alreadyValidated && matchedPublic) {
        setValidatedPromoRule(matchedPublic);
      }
      return;
    }

    // Wait for cart hydration before revalidating a persisted coupon against subtotal/items
    if (!cartHydrated) return;

    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch('/api/offer-engine/validate-coupon', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            code: normalizedCode,
            items: items.map((item) => ({
              id: item.id,
              price: item.price,
              quantity: item.quantity,
              pricingSource: item.pricingSource ?? null,
              isBundle: item.isBundle ?? null,
              bundleId: item.bundleId ?? null,
            })),
            subtotal,
            destinationCity: selectedAddress?.city || null,
            phoneNumber: selectedAddress?.phoneNumber || null,
          }),
        });
        if (controller.signal.aborted) return;
        const data = await res.json().catch(() => null);
        if (res.ok && data?.valid && data?.coupon) {
          setValidatedPromoRule(data.coupon as PromoRule);
          return;
        }
        // Only auto-clear on definitive validation rejection (400/409), not transient 5xx/429
        if (res.status === 400 || res.status === 409) {
          setPromoCode('');
          setValidatedPromoRule(null);
          setDiscount(0);
          try {
            localStorage.removeItem('minsah_promo_code');
            sessionStorage.removeItem('minsah_promo_code');
          } catch {}
          pushToast({
            title: data?.error || `Promo code "${normalizedCode}" is no longer available`,
            tone: 'info',
          });
        }
      } catch {
        // Ignore abort / offline errors during background revalidation
      }
    })();

    return () => controller.abort();
  }, [
    isOfferLoading,
    cartHydrated,
    promoCode,
    couponsEnabled,
    validatedPromoRule,
    activeCoupons,
    items,
    subtotal,
    selectedAddress?.city,
    selectedAddress?.phoneNumber,
    pushToast,
  ]);

  // ── DB helpers ─────────────────────────────────────────────────

  const fetchCartFromDB = useCallback(async () => {
    const requestVersion = cartSyncVersionRef.current;
    setCartLoading(true);
    try {
      let res = await fetch('/api/cart', { credentials: 'include' });
      if (res.status === 401 && await refreshToken()) {
        res = await fetch('/api/cart', { credentials: 'include' });
      }
      if (!res.ok) return;
      const data = await res.json();
      const mapped: CartItem[] = (data.items ?? []).map(mapApiItem);
      if (requestVersion !== cartSyncVersionRef.current) return;
      setItems(mapped);
    } catch {
      try {
        if (requestVersion !== cartSyncVersionRef.current) return;
        const saved = localStorage.getItem('minsah_cart');
        if (saved) setItems(JSON.parse(saved));
      } catch { /* ignore */ }
    } finally {
      if (requestVersion === cartSyncVersionRef.current) {
        setCartLoading(false);
      }
    }
  }, [refreshToken]);

  const mergeGuestCartToDB = useCallback(async (guestItems: CartItem[]) => {
    const failedItems: CartItem[] = [];

    for (const item of guestItems) {
      try {
        const canonicalLineKey = item.lineKey || generateCanonicalLineKey({
          pricingSource: item.pricingSource || 'REGULAR',
          campaignRef: item.campaignRef || null,
          bundleId: item.bundleId || null,
          bundleGroupId: item.bundleGroupId || null,
          bundleInstanceId: item.bundleInstanceId || null,
          productId: item.productId ?? item.id,
          variantId: item.variantId ?? null,
        });
        saveCartLineMeta(canonicalLineKey, item);

        const requestBody = JSON.stringify({
          // Always prefer explicit productId; fall back to id only as last resort
          productId: item.productId ?? item.id,
          variantId: item.variantId ?? null,
          quantity:  clampCartQuantity(item.quantity, item.maxQuantity),
          lineKey: canonicalLineKey,
          pricingSource: item.pricingSource || 'REGULAR',
          campaignRef: item.campaignRef || null,
          bundleId: item.bundleId || null,
          bundleGroupId: item.bundleGroupId || null,
          bundleInstanceId: item.bundleInstanceId || null,
        });
        let res = await fetch('/api/cart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: requestBody,
        });
        if (res.status === 401 && await refreshToken()) {
          res = await fetch('/api/cart', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: requestBody,
          });
        }
        if (!res.ok) throw new Error('Failed to merge cart item');
      } catch {
        failedItems.push(item);
      }
    }

    return failedItems;
  }, [refreshToken]);

  // ── Load cart on auth change ────────────────────────────────────

  useEffect(() => {
    if (authLoading) return;

    if (user) {
      const guestCart = (() => {
        try {
          const saved = localStorage.getItem('minsah_cart');
          const parsed = saved ? (JSON.parse(saved) as CartItem[]) : [];
          return Array.isArray(parsed) ? parsed.filter((item) => !item.cartItemId) : [];
        } catch { return []; }
      })();

      const init = async () => {
        setCartLoading(true);
        try {
          const failedGuestItems = guestCart.length > 0
            ? await mergeGuestCartToDB(guestCart)
            : [];
          try {
            if (failedGuestItems.length > 0) {
              localStorage.setItem('minsah_cart', JSON.stringify(failedGuestItems));
            } else {
              localStorage.removeItem('minsah_cart');
            }
          } catch { /* ignore storage restrictions */ }
          await fetchCartFromDB();
          if (failedGuestItems.length > 0) {
            setItems((serverItems) => {
              const merged = [...serverItems];
              for (const failedItem of failedGuestItems) {
                const existing = merged.find((item) => item.id === failedItem.id);
                if (existing) {
                  continue;
                }
                merged.push({ ...failedItem, cartItemId: undefined });
              }
              return merged;
            });
          }
        } finally {
          hasLoadedGuestCartRef.current = true;
          setCartLoading(false);
          setCartHydrated(true);
        }
      };
      void init();
    } else {
      try {
        const saved = localStorage.getItem('minsah_cart');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            setItems(parsed);
          }
        }
      } catch { /* ignore */ }
      hasLoadedGuestCartRef.current = true;
      setCartLoading(false);
      setCartHydrated(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.id]);

  // ── Address helpers ─────────────────────────────────────────────

  const dbToCartAddress = (db: {
    id: string;
    firstName: string;
    phone: string | null;
    street1: string;
    street2: string | null;
    state: string;
    company: string | null;
    city: string;
    isDefault: boolean;
    pathaoCityId?: number | null;
    pathaoZoneId?: number | null;
    pathaoAreaId?: number | null;
  }): Address => ({
    id:             db.id,
    fullName:       db.firstName,
    phoneNumber:    db.phone        ?? '',
    address:        db.street1,
    zone:           db.street2      ?? '',
    provinceRegion: db.state,
    landmark:       db.company      ?? '',
    city:           db.city,
    isDefault:      db.isDefault,
    type:           'home',
    pathao_city_id: db.pathaoCityId ?? null,
    pathao_zone_id: db.pathaoZoneId ?? null,
    pathao_area_id: db.pathaoAreaId ?? null,
  });

  const fetchAddressesFromDB = useCallback(async () => {
    try {
      const res = await fetch('/api/addresses', { credentials: 'include' });
      if (!res.ok) return;
      const data = await res.json();
      const parsed: Address[] = (data.addresses ?? []).map(dbToCartAddress);
      setAddresses(parsed);
      setSelectedAddress(parsed.find((a) => a.isDefault) || parsed[0] || null);
      try {
        localStorage.setItem('minsah_addresses', JSON.stringify(parsed));
      } catch { /* ignore storage restrictions */ }
    } catch {
      try {
        const saved = localStorage.getItem('minsah_addresses');
        if (saved) {
          const parsed: Address[] = JSON.parse(saved);
          setAddresses(parsed);
          setSelectedAddress(parsed.find((a) => a.isDefault) || parsed[0] || null);
        }
      } catch { /* ignore */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (user) {
      fetchAddressesFromDB();
    } else {
      try {
        const saved = localStorage.getItem('minsah_addresses');
        if (saved) {
          const parsed: Address[] = JSON.parse(saved);
          setAddresses(parsed);
          setSelectedAddress(parsed.find((a) => a.isDefault) || parsed[0] || null);
        }
      } catch { /* ignore */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      try {
        localStorage.setItem('minsah_addresses', JSON.stringify(addresses));
      } catch { /* ignore storage restrictions */ }
    }
  }, [addresses, user]);

  // ── Cart CRUD ───────────────────────────────────────────────────

  const addItem = useCallback(
    async (item: CartItem, options: AddItemOptions = {}) => {
      const canonicalLineKey = item.lineKey || generateCanonicalLineKey({
        pricingSource: item.pricingSource || 'REGULAR',
        campaignRef: item.campaignRef || null,
        bundleId: item.bundleId || null,
        bundleGroupId: item.bundleGroupId || null,
        bundleInstanceId: item.bundleInstanceId || null,
        productId: item.productId ?? item.id,
        variantId: item.variantId ?? null,
      });

      const resolvedSku = item.sku || item.productSku || (item as any).product?.sku || undefined;
      const normalizedItem: CartItem = {
        ...item,
        id: canonicalLineKey,
        lineKey: canonicalLineKey,
        pricingSource: item.pricingSource || 'REGULAR',
        campaignRef: item.campaignRef || null,
        bundleId: item.bundleId || null,
        bundleGroupId: item.bundleGroupId || null,
        bundleInstanceId: item.bundleInstanceId || null,
        sku: resolvedSku,
        productSku: item.productSku || resolvedSku,
        quantity: clampCartQuantity(item.quantity, item.maxQuantity),
      };
      if (normalizedItem.quantity <= 0) return false;
      saveCartLineMeta(canonicalLineKey, normalizedItem);

      if (user) {
        cartSyncVersionRef.current += 1;
        // Optimistic update
        setItems((prev) => {
          const existing = prev.find((i) => i.id === canonicalLineKey || (i.lineKey && i.lineKey === canonicalLineKey));
          if (existing) {
            return prev.map((i) =>
              (i.id === canonicalLineKey || (i.lineKey && i.lineKey === canonicalLineKey))
                ? mergeCartItem(i, normalizedItem)
                : i
            );
          }
          return [...prev, normalizedItem];
        });

        try {
          const requestBody = JSON.stringify({
            productId: normalizedItem.productId ?? normalizedItem.id,
            variantId: normalizedItem.variantId ?? null,
            quantity:  normalizedItem.quantity,
            lineKey: canonicalLineKey,
            pricingSource: normalizedItem.pricingSource,
            campaignRef: normalizedItem.campaignRef || null,
            bundleId: normalizedItem.bundleId || null,
            bundleGroupId: normalizedItem.bundleGroupId || null,
            bundleInstanceId: normalizedItem.bundleInstanceId || null,
          });
          let res = await fetch('/api/cart', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: requestBody,
          });
          if (res.status === 401 && await refreshToken()) {
            res = await fetch('/api/cart', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: requestBody,
            });
          }
          if (!res.ok) throw new Error('Failed to add item to cart');
          const data = await res.json();
          let itemForTracking = normalizedItem;
          if (data.item) {
            const mapped = mapApiItem(data.item);
            itemForTracking = {
              ...normalizedItem,
              ...mapped,
              sku: mapped.sku || normalizedItem.sku,
              productSku: mapped.productSku || normalizedItem.productSku || mapped.sku,
              cartItemId: mapped.cartItemId,
              quantity: mapped.quantity,
            };
            setItems((prev) => {
              const existingIndex = prev.findIndex(
                (cartItem) =>
                  cartItem.id === canonicalLineKey ||
                  (cartItem.lineKey && cartItem.lineKey === canonicalLineKey) ||
                  (Boolean(mapped.cartItemId && cartItem.cartItemId === mapped.cartItemId) &&
                    (cartItem.lineKey === canonicalLineKey || cartItem.pricingSource === mapped.pricingSource))
              );
              const existing = existingIndex !== -1 ? prev[existingIndex] : undefined;
              if (existing) {
                const updatedItem: CartItem = {
                  ...mapped,
                  ...existing,
                  cartItemId: mapped.cartItemId,
                  quantity: mapped.quantity,
                  id: existing.id,
                  lineKey: existing.lineKey || canonicalLineKey,
                  price: existing.price,
                  isBundle: existing.isBundle,
                  bundleId: existing.bundleId,
                  bundleGroupId: existing.bundleGroupId,
                  bundleInstanceId: existing.bundleInstanceId,
                  bundleSource: existing.bundleSource,
                  bundleName: existing.bundleName,
                  bundleDiscountRatio: existing.bundleDiscountRatio,
                  limitType: existing.limitType,
                  maxUnitsPerCustomer: existing.maxUnitsPerCustomer,
                };
                const next = [...prev];
                next[existingIndex] = updatedItem;
                return next;
              }
              return [mapped, ...prev];
            });
          } else {
            await fetchCartFromDB();
          }
          if (options.track !== false) {
            const addedQty = Math.max(1, normalizedItem.quantity);
            trackAddToCart({ ...itemForTracking, quantity: addedQty }, addedQty);
          }
          return true;
        } catch {
          await fetchCartFromDB();
          return false;
        } finally {
          setCartLoading(false);
        }
      } else {
        setItems((prev) => {
          const existing = prev.find((i) => i.id === canonicalLineKey || (i.lineKey && i.lineKey === canonicalLineKey));
          if (existing) {
            return prev.map((i) =>
              (i.id === canonicalLineKey || (i.lineKey && i.lineKey === canonicalLineKey))
                ? mergeCartItem(i, normalizedItem)
                : i
            );
          }
          return [...prev, normalizedItem];
        });
        if (options.track !== false) {
          let itemToTrack = normalizedItem;
          const targetProductId = normalizedItem.productId ?? normalizedItem.id;
          if (!itemToTrack.sku && !itemToTrack.productSku && targetProductId) {
            try {
              const res = await fetch(`/api/products/${encodeURIComponent(targetProductId)}`);
              if (res.ok) {
                const detail = await res.json();
                const fetchedProductSku = detail?.product?.sku || detail?.sku;
                const fetchedVariantSku = normalizedItem.variantId
                  ? detail?.product?.variants?.find((v: any) => v.id === normalizedItem.variantId)?.sku ??
                    detail?.variants?.find((v: any) => v.id === normalizedItem.variantId)?.sku
                  : undefined;
                const finalSku = fetchedVariantSku || fetchedProductSku;
                if (finalSku) {
                  itemToTrack = {
                    ...normalizedItem,
                    sku: finalSku,
                    productSku: fetchedProductSku || finalSku,
                    variantSku: fetchedVariantSku ?? normalizedItem.variantSku ?? null,
                  };
                  setItems((prev) =>
                    prev.map((i) => (i.id === canonicalLineKey ? { ...i, sku: finalSku, productSku: fetchedProductSku || finalSku } : i))
                  );
                }
              }
            } catch {
              // Ignore network error; fallback to available item data
            }
          }
          trackAddToCart(itemToTrack, itemToTrack.quantity);
        }
        return true;
      }
    },
    [user, refreshToken, fetchCartFromDB]
  );

  const removeItem = useCallback(
    async (itemId: string): Promise<boolean> => {
      const target = items.find(
        (i) =>
          i.id === itemId ||
          i.lineKey === itemId ||
          i.cartItemId === itemId ||
          ((i.pricingSource === 'REGULAR' || !i.pricingSource) &&
            ((i.variantId && i.variantId === itemId) || (!i.variantId && i.productId === itemId)))
      );
      if (!target) return false;
      removeCartLineMeta(target.lineKey || target.id);

      if (user) {
        cartSyncVersionRef.current += 1;
        setItems((prev) => prev.filter((i) => i.id !== target.id && (!target.cartItemId || i.cartItemId !== target.cartItemId)));

        if (!target.cartItemId) return true;

        try {
          let res = await fetch(`/api/cart/${target.cartItemId}`, {
            method: 'DELETE',
            credentials: 'include',
          });
          if (res.status === 401 && await refreshToken()) {
            res = await fetch(`/api/cart/${target.cartItemId}`, {
              method: 'DELETE',
              credentials: 'include',
            });
          }
          if (!res.ok) throw new Error('Failed to remove cart item');
          return true;
        } catch {
          await fetchCartFromDB();
          return false;
        }
      }

      setItems((prev) => prev.filter((i) => i.id !== target.id));
      return true;
    },
    [user, items, refreshToken, fetchCartFromDB]
  );

  const addBundleItems = useCallback(
    async (bundleItems: CartItem[], options?: AddItemOptions): Promise<boolean> => {
      if (!bundleItems || bundleItems.length === 0) return false;

      // 1. Identify incoming bundle ID and all product IDs in the new bundle
      const incomingBundleGroupId =
        bundleItems[0]?.bundleGroupId || bundleItems[0]?.bundleId || null;
      const newProductIds = new Set(
        bundleItems
          .map((i) => i.productId || i.id)
          .filter(Boolean) as string[]
      );

      // 2. Identify superseded bundle groups (any bundle having a different group ID that shares products)
      const supersededGroupIds = new Set<string>();
      for (const item of items) {
        const isBundle = Boolean(
          item.isBundle ||
          item.bundleId ||
          (typeof item.id === 'string' && item.id.startsWith('bundle-'))
        );
        const prodId = item.productId || item.id;
        if (isBundle && prodId && newProductIds.has(prodId)) {
          const groupId = item.bundleGroupId || item.bundleId;
          if (groupId && groupId !== incomingBundleGroupId) {
            supersededGroupIds.add(groupId);
          }
        }
      }

      // 3. Collect all items to remove:
      // - All items belonging to superseded bundle groups (the entire old bundle group)
      // - Any standalone items for these products (smart auto-upgrade)
      const itemsToRemove = items.filter((item) => {
        const isBundle = Boolean(
          item.isBundle ||
          item.bundleId ||
          (typeof item.id === 'string' && item.id.startsWith('bundle-'))
        );
        if (isBundle) {
          const groupId = item.bundleGroupId || item.bundleId;
          return Boolean(groupId && supersededGroupIds.has(groupId));
        } else {
          const prodId = item.productId || item.id;
          return Boolean(prodId && newProductIds.has(prodId));
        }
      });

      // 4. Remove all superseded items using authoritative removeItem()
      for (const item of itemsToRemove) {
        await removeItem(item.id);
      }

      if (itemsToRemove.length > 0) {
        pushToast({
          title: 'Cart upgraded with bundle savings!',
          tone: 'success',
        });
      }

      // 5. Add all bundle items via addItem() without N duplicate AddToCart events, then fire 1 combined bundle event
      let allSuccess = true;
      const addedItems: CartItem[] = [];
      for (const item of bundleItems) {
        const ok = await addItem(item, { ...options, track: false });
        if (ok) {
          addedItems.push(item);
        } else {
          allSuccess = false;
        }
      }

      if (options?.track !== false && addedItems.length > 0) {
        trackAddToCartBundle(
          addedItems,
          addedItems[0]?.bundleName || 'Product bundle'
        );
      }

      return allSuccess;
    },
    [items, removeItem, addItem, pushToast]
  );

  const updateItemVariant = useCallback(
    async (itemId: string, newVariant: ProductVariantItem): Promise<boolean> => {
      const targetItem = items.find((i) => i.id === itemId);
      if (!targetItem) return false;

      const attrData = extractVariantAttributes(newVariant.attributes, newVariant.name);
      const newSize = attrData.size || attrData.volume;
      const newColor = attrData.color;
      const newShade = attrData.shade || attrData.color;
      const newVariantName = attrData.label || newVariant.name || null;

      const targetProductId = targetItem.productId || targetItem.id;
      const isBundle = Boolean(targetItem.isBundle);
      const newPrice = isBundle
        ? Math.round(newVariant.price * (targetItem.bundleDiscountRatio ?? 1))
        : newVariant.price;

      const newCartItemId = generateCanonicalLineKey({
        pricingSource: targetItem.pricingSource || (isBundle ? 'BUNDLE' : 'REGULAR'),
        campaignRef: targetItem.campaignRef ?? null,
        bundleId: targetItem.bundleId ?? null,
        bundleGroupId: targetItem.bundleGroupId ?? null,
        bundleInstanceId: targetItem.bundleInstanceId ?? null,
        productId: targetProductId,
        variantId: newVariant.id,
      });

      const availableStock = typeof newVariant.stock === 'number' ? newVariant.stock : targetItem.stock;
      const maxQuantity = typeof availableStock === 'number' ? availableStock : targetItem.maxQuantity;

      const updatedItem: CartItem = {
        ...targetItem,
        id: newCartItemId,
        lineKey: newCartItemId,
        variantId: newVariant.id,
        variantName: newVariantName,
        size: newSize,
        color: newColor,
        shade: newShade,
        price: newPrice,
        image: newVariant.image || targetItem.image,
        variantImage: newVariant.image || targetItem.variantImage,
        sku: newVariant.sku || targetItem.sku,
        variantSku: newVariant.sku || targetItem.variantSku,
        stock: availableStock,
        maxQuantity,
      };
      if (targetItem.lineKey && targetItem.lineKey !== newCartItemId) {
        removeCartLineMeta(targetItem.lineKey);
      }
      saveCartLineMeta(newCartItemId, updatedItem);

      if (user) {
        cartSyncVersionRef.current += 1;

        // If another item in cart already has newCartItemId, merge quantities
        const existingMergeTarget = items.find((i) => i.id === newCartItemId && i.id !== itemId);
        if (existingMergeTarget) {
          const mergedQuantity = clampCartQuantity(
            existingMergeTarget.quantity + targetItem.quantity,
            existingMergeTarget.maxQuantity
          );

          if (existingMergeTarget.cartItemId) {
            await fetch(`/api/cart/${existingMergeTarget.cartItemId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ quantity: mergedQuantity }),
            });
          }
          if (targetItem.cartItemId) {
            await fetch(`/api/cart/${targetItem.cartItemId}`, {
              method: 'DELETE',
              credentials: 'include',
            });
          }

          setItems((prev) =>
            prev
              .filter((i) => i.id !== itemId)
              .map((i) => (i.id === newCartItemId ? { ...i, quantity: mergedQuantity } : i))
          );
          return true;
        }

        // Normal switch: update database record
        if (targetItem.cartItemId) {
          try {
            let res = await fetch(`/api/cart/${targetItem.cartItemId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ variantId: newVariant.id }),
            });
            if (res.status === 401 && (await refreshToken())) {
              res = await fetch(`/api/cart/${targetItem.cartItemId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ variantId: newVariant.id }),
              });
            }
            if (!res.ok) throw new Error('Failed to update variant');
          } catch {
            await fetchCartFromDB();
            return false;
          }
        }

        setItems((prev) =>
          prev.map((i) => (i.id === itemId ? updatedItem : i))
        );
        return true;
      }

      // Guest / local cart
      const existingMergeTarget = items.find((i) => i.id === newCartItemId && i.id !== itemId);
      if (existingMergeTarget) {
        const mergedQuantity = clampCartQuantity(
          existingMergeTarget.quantity + targetItem.quantity,
          existingMergeTarget.maxQuantity
        );
        setItems((prev) =>
          prev
            .filter((i) => i.id !== itemId)
            .map((i) => (i.id === newCartItemId ? { ...i, quantity: mergedQuantity } : i))
        );
      } else {
        setItems((prev) => prev.map((i) => (i.id === itemId ? updatedItem : i)));
      }
      return true;
    },
    [items, user, refreshToken, fetchCartFromDB]
  );

  const updateQuantity = useCallback(
    async (itemId: string, quantity: number): Promise<boolean> => {
      const target = items.find(
        (i) =>
          i.id === itemId ||
          i.lineKey === itemId ||
          i.cartItemId === itemId ||
          ((i.pricingSource === 'REGULAR' || !i.pricingSource) &&
            ((i.variantId && i.variantId === itemId) || (!i.variantId && i.productId === itemId)))
      );
      if (!target) return false;

      const nextQuantity = clampCartQuantity(quantity, target.maxQuantity);

      if (nextQuantity <= 0) {
        return removeItem(itemId);
      }

      const quantityDelta = nextQuantity - target.quantity;

      if (user) {
        cartSyncVersionRef.current += 1;
        setItems((prev) =>
          prev.map((i) => (i.id === target.id ? { ...i, quantity: nextQuantity } : i))
        );

        if (!target.cartItemId) {
          if (quantityDelta > 0) {
            trackAddToCart({ ...target, quantity: quantityDelta }, quantityDelta);
          }
          return true;
        }

        try {
          const requestBody = JSON.stringify({ quantity: nextQuantity });
          let res = await fetch(`/api/cart/${target.cartItemId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: requestBody,
          });
          if (res.status === 401 && await refreshToken()) {
            res = await fetch(`/api/cart/${target.cartItemId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: requestBody,
            });
          }
          if (!res.ok) throw new Error('Failed to update cart item');
          if (quantityDelta > 0) {
            trackAddToCart({ ...target, quantity: quantityDelta }, quantityDelta);
          }
          return true;
        } catch {
          await fetchCartFromDB();
          return false;
        }
      }

      setItems((prev) =>
        prev.map((i) => (i.id === target.id ? { ...i, quantity: nextQuantity } : i))
      );
      if (quantityDelta > 0) {
        trackAddToCart({ ...target, quantity: quantityDelta }, quantityDelta);
      }
      return true;
    },
    [user, items, removeItem, refreshToken, fetchCartFromDB]
  );

  const clearCart = useCallback(async () => {
    const previousItems = items;
    const previousPromoCode = promoCode;
    const previousDiscount = discount;

    setItems([]);
    cartSyncVersionRef.current += 1;
    clearCartLineMeta();
    try {
      localStorage.removeItem('minsah_promo_code');
      sessionStorage.removeItem('minsah_promo_code');
    } catch {}
    setPromoCode('');
    setDiscount(0);
    if (user) {
      try {
        let res = await fetch('/api/cart', { method: 'DELETE', credentials: 'include' });
        if (res.status === 401 && await refreshToken()) {
          res = await fetch('/api/cart', { method: 'DELETE', credentials: 'include' });
        }
        if (!res.ok) throw new Error('Failed to clear cart');
        return true;
      } catch {
        setItems(previousItems);
        setPromoCode(previousPromoCode);
        setDiscount(previousDiscount);
        await fetchCartFromDB();
        return false;
      }
    } else {
      try {
        localStorage.setItem('minsah_cart', JSON.stringify([]));
      } catch { /* ignore storage restrictions */ }
      return true;
    }
  }, [discount, fetchCartFromDB, items, promoCode, refreshToken, user]);

  useEffect(() => {
    if (authLoading || !hasLoadedGuestCartRef.current) return;
    if (!user) {
      try {
        localStorage.setItem('minsah_cart', JSON.stringify(items));
      } catch { /* ignore */ }
    }
  }, [items, user, authLoading]);

  // ── Promo code ──────────────────────────────────────────────────

  const applyPromoCode = useCallback(async (codeOverride?: string, rulesOverride?: PromoRule[]): Promise<boolean> => {
    if (!couponsEnabled) {
      pushToast({ title: 'Promo vouchers are currently disabled', tone: 'danger' });
      return false;
    }
    const code = (codeOverride || promoCode).trim().toUpperCase();
    if (!code) {
      pushToast({ title: 'Please enter a coupon code', tone: 'danger' });
      return false;
    }

    const explicitMatch = Array.isArray(rulesOverride)
      ? rulesOverride.find((c) => c && c.code && c.code.trim().toUpperCase() === code)
      : undefined;

    if (explicitMatch) {
      const result = calculateCartOffers({
        items,
        subtotal,
        promoCode: code,
        destinationCity: selectedAddress?.city || null,
        freeDeliveryConfig,
        availableCoupons: rulesOverride,
        couponsEnabled: true,
        antiConflict: offerConfig?.antiConflict ?? { strictAntiStacking: true, maxCartDiscountCap: 0 },
      });

      if (result.appliedPromoRule && !result.promoError) {
        setValidatedPromoRule(result.appliedPromoRule);
        setDiscount(result.promoDiscount);
        setPromoCode(code);
        try {
          localStorage.setItem('minsah_promo_code', code);
        } catch {}
        pushToast({ title: `Coupon "${code}" applied successfully!`, tone: 'success' });
        return true;
      }
      pushToast({ title: result.promoError || 'Invalid or expired promo code', tone: 'danger' });
      return false;
    }

    try {
      const res = await fetch('/api/offer-engine/validate-coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          code,
          items: items.map((item) => ({
            id: item.id,
            price: item.price,
            quantity: item.quantity,
            pricingSource: item.pricingSource ?? null,
            isBundle: item.isBundle ?? null,
            bundleId: item.bundleId ?? null,
          })),
          subtotal,
          destinationCity: selectedAddress?.city || null,
          phoneNumber: selectedAddress?.phoneNumber || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.valid && data?.coupon) {
        const rule = data.coupon as PromoRule;
        const resolvedDiscount = Number(data.discountAmount) || 0;
        setValidatedPromoRule(rule);
        setDiscount(resolvedDiscount);
        setPromoCode(rule.code);
        try {
          localStorage.setItem('minsah_promo_code', rule.code);
        } catch {}
        pushToast({ title: `Coupon "${rule.code}" applied successfully!`, tone: 'success' });
        return true;
      }

      pushToast({ title: data?.error || 'Invalid or expired promo code', tone: 'danger' });
      return false;
    } catch {
      pushToast({ title: 'Unable to validate promo code right now. Please try again.', tone: 'danger' });
      return false;
    }
  }, [couponsEnabled, promoCode, items, subtotal, selectedAddress, freeDeliveryConfig, offerConfig, pushToast]);

  const removePromoCode = useCallback(() => {
    setDiscount(0);
    setValidatedPromoRule(null);
    setPromoCode('');
    try {
      localStorage.removeItem('minsah_promo_code');
      sessionStorage.removeItem('minsah_promo_code');
    } catch {}
    pushToast({ title: 'Coupon removed', tone: 'info' });
  }, [pushToast]);

  // ── Address CRUD ────────────────────────────────────────────────

  const addAddress = useCallback(
    async (address: Omit<Address, 'id'>) => {
      if (user) {
        try {
          const res = await fetch('/api/addresses', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              firstName: address.fullName,
              phone:     address.phoneNumber,
              street1:   address.address,
              street2:   address.zone,
              state:     address.provinceRegion,
              company:   address.landmark,
              city:      address.city,
              isDefault: address.isDefault,
              type:      'SHIPPING',
              pathao_city_id: address.pathao_city_id ?? undefined,
              pathao_zone_id: address.pathao_zone_id ?? undefined,
              pathao_area_id: address.pathao_area_id ?? undefined,
            }),
          });
          if (res.ok) await fetchAddressesFromDB();
        } catch {
          const na: Address = { ...address, id: Date.now().toString() };
          setAddresses((prev) => [...prev, na]);
          if (address.isDefault) setSelectedAddress(na);
        }
      } else {
        const na: Address = { ...address, id: Date.now().toString() };
        setAddresses((prev) => [...prev, na]);
        if (address.isDefault) setSelectedAddress(na);
      }
    },
    [user, fetchAddressesFromDB]
  );

  const updateAddress = useCallback(
    async (id: string, updates: Partial<Address>) => {
      if (user) {
        try {
          const b: Record<string, unknown> = {};
          if (updates.fullName       !== undefined) b.firstName = updates.fullName;
          if (updates.phoneNumber    !== undefined) b.phone     = updates.phoneNumber;
          if (updates.address        !== undefined) b.street1   = updates.address;
          if (updates.zone           !== undefined) b.street2   = updates.zone;
          if (updates.provinceRegion !== undefined) b.state     = updates.provinceRegion;
          if (updates.landmark       !== undefined) b.company   = updates.landmark;
          if (updates.city           !== undefined) b.city      = updates.city;
          if (updates.isDefault      !== undefined) b.isDefault = updates.isDefault;
          if (updates.pathao_city_id !== undefined) b.pathao_city_id = updates.pathao_city_id;
          if (updates.pathao_zone_id !== undefined) b.pathao_zone_id = updates.pathao_zone_id;
          if (updates.pathao_area_id !== undefined) b.pathao_area_id = updates.pathao_area_id;
          await fetch(`/api/addresses/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(b),
          });
          await fetchAddressesFromDB();
        } catch {
          setAddresses((prev) =>
            prev.map((a) => (a.id === id ? { ...a, ...updates } : a))
          );
        }
      } else {
        setAddresses((prev) =>
          prev.map((a) => (a.id === id ? { ...a, ...updates } : a))
        );
      }
    },
    [user, fetchAddressesFromDB]
  );

  const deleteAddress = useCallback(
    async (id: string) => {
      if (user) {
        setAddresses((prev) => prev.filter((a) => a.id !== id));
        if (selectedAddress?.id === id)
          setSelectedAddress(addresses.find((a) => a.id !== id) || null);
        try {
          await fetch(`/api/addresses/${id}`, {
            method: 'DELETE',
            credentials: 'include',
          });
        } catch {
          await fetchAddressesFromDB();
        }
      } else {
        setAddresses((prev) => prev.filter((a) => a.id !== id));
        if (selectedAddress?.id === id)
          setSelectedAddress(addresses.find((a) => a.id !== id) || null);
      }
    },
    [user, addresses, selectedAddress, fetchAddressesFromDB]
  );

  const contextValue = useMemo<CartContextType>(
    () => ({
      items,
      addItem,
      addBundleItems,
      updateItemVariant,
      removeItem,
      updateQuantity,
      clearCart,
      subtotal,
      shippingCost,
      tax,
      total,
      promoCode,
      appliedPromoRule: offerEvaluation.appliedPromoRule ?? validatedPromoRule,
      setPromoCode,
      applyPromoCode,
      removePromoCode,
      discount,
      addresses,
      selectedAddress,
      setSelectedAddress,
      addAddress,
      updateAddress,
      deleteAddress,
      paymentMethods,
      selectedPaymentMethod,
      setSelectedPaymentMethod,
      cartLoading,
      cartHydrated,
      freeDeliveryConfig,
      freeDeliveryThreshold: freeDeliveryConfig.nationwideThreshold,
      isFreeDeliveryUnlocked,
    }),
    [
      addAddress,
      addItem,
      addBundleItems,
      updateItemVariant,
      addresses,
      applyPromoCode,
      removePromoCode,
      cartLoading,
      cartHydrated,
      clearCart,
      deleteAddress,
      discount,
      freeDeliveryConfig,
      isFreeDeliveryUnlocked,
      items,
      offerEvaluation.appliedPromoRule,
      paymentMethods,
      promoCode,
      removeItem,
      selectedAddress,
      selectedPaymentMethod,
      shippingCost,
      subtotal,
      tax,
      total,
      updateAddress,
      updateQuantity,
      validatedPromoRule,
    ],
  );

  // ── Render ──────────────────────────────────────────────────────

  return (
    <CartContext.Provider value={contextValue}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}
