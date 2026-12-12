'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { MessageCircle, Zap } from 'lucide-react';
import { directionalPillHandlers } from '@/lib/ui/directional-pill';
import { buildProductWhatsAppUrl } from '@/lib/whatsapp';
import { trackContactEvent } from '@/lib/tracking/events';
import { isAnyCommerceDebugEnabled, recordCommerceDebugEntry, updateCommerceDebugSnapshot } from '@/lib/tracking/commerce-debug-store';
import { getPostHogBrowserIdentity } from '@/lib/tracking/posthog-client';
import { useCart } from '@/contexts/CartContext';
import { useCartDrawer } from '@/contexts/CartDrawerContext';
import { createStandardCartItem } from '@/utils/cartItemHelper';
import { useProductOffer } from '@/components/offer/useProductOffer';
import { useProductOfferContext } from '@/components/offer/ProductOfferProvider';
import { useSelectedVariant } from '@/components/offer/useSelectedVariant';
import DesktopPriceBlock from '../desktop/DesktopPriceBlock';
import MobilePriceBlock from '../mobile/MobilePriceBlock';
import { cleanProductName } from './cleanProductName';
import { OfferSlot } from '@/components/offer/OfferSlot';
import { useCheckoutFunnelState } from '@/components/checkout/express/useCheckoutFunnelMode';
import type { BuyNowVariantOption } from '@/components/cart/BuyNowModal';

const BuyNowModal = dynamic(() => import('@/components/cart/BuyNowModal'), {
  ssr: false,
  loading: () => null,
});

const InlineExpressCheckout = dynamic(
  () => import('@/components/checkout/express/InlineExpressCheckout'),
  { ssr: false, loading: () => null },
);

export interface SeedHeroBuyBoxProps {
  productId: string;
  sku?: string;
  category?: string;
  name: string;
  price?: number;
  compareAtPrice?: number | null;
  shortDescription?: string;
  keyBenefits?: string[];
  rating?: number;
  reviewCount?: number;
  variants?: any[];
  defaultImage?: string;
  galleryImages?: string[];
  onVariantChange?: (variantId: string | null, currentPrice: number, stock: number) => void;
  onImageChange?: (imageUrl: string | null) => void;
  onQuantityChange?: (quantity: number) => void;
  className?: string;
}

export default function SeedHeroBuyBox({
  productId,
  sku,
  category,
  name,
  shortDescription,
  defaultImage = '/images/categories/Skincare.png',
  onVariantChange,
  onImageChange,
  onQuantityChange,
  className = '',
}: SeedHeroBuyBoxProps) {
  const { addItem } = useCart();
  const { openDrawer: openCartDrawer } = useCartDrawer();
  const { offer } = useProductOffer();
  const {
    product: offerProduct,
    whatsappNumber,
    quantity: pdpQuantity,
    setQuantity: setPdpQuantity,
    setSelectedVariantId,
  } = useProductOfferContext();
  const { selectedVariant, variants } = useSelectedVariant();
  const {
    mode: funnelMode,
    source: funnelSource,
    isReady: isFunnelReady,
    exposureFired: funnelExposureFired,
  } = useCheckoutFunnelState();
  const [isBuyNowOpen, setIsBuyNowOpen] = useState(false);
  const [variantError, setVariantError] = useState<string | null>(null);

  const onVariantChangeRef = useRef(onVariantChange);
  const onImageChangeRef = useRef(onImageChange);
  const onQuantityChangeRef = useRef(onQuantityChange);
  const prevVarRef = useRef<string | null>(selectedVariant?.id ?? null);
  const prevQtyRef = useRef<number>(pdpQuantity);

  useEffect(() => {
    onVariantChangeRef.current = onVariantChange;
    onImageChangeRef.current = onImageChange;
    onQuantityChangeRef.current = onQuantityChange;
  }, [onVariantChange, onImageChange, onQuantityChange]);

  useEffect(() => {
    const nextId = selectedVariant?.id ?? null;
    if (prevVarRef.current === nextId) return;
    prevVarRef.current = nextId;
    onVariantChangeRef.current?.(nextId, offer.effectivePrice, offer.availableQuantity);
    onImageChangeRef.current?.(selectedVariant?.image || null);
  }, [offer.availableQuantity, offer.effectivePrice, selectedVariant]);

  useEffect(() => {
    if (prevQtyRef.current === pdpQuantity) return;
    prevQtyRef.current = pdpQuantity;
    onQuantityChangeRef.current?.(pdpQuantity);
  }, [pdpQuantity]);

  const directWhatsAppUrl = useMemo(
    () =>
      buildProductWhatsAppUrl({
        productName: cleanProductName(name),
        variantName: selectedVariant?.name ?? null,
        price: offer.effectivePrice,
        overrideNumber: whatsappNumber,
      }),
    [name, offer.effectivePrice, selectedVariant?.name, whatsappNumber],
  );

  const fallbackProductPrice = Number(offerProduct?.offer?.effectivePrice ?? offerProduct?.price ?? 0);
  const expressVariants = useMemo<BuyNowVariantOption[]>(
    () =>
      (variants || []).map((v: any) => ({
        id: String(v.id),
        name: String(v.name || ''),
        price: Number(v.offer?.effectivePrice ?? v.price ?? fallbackProductPrice),
        stock: Number(v.offer?.availableQuantity ?? v.stock ?? 0),
        image: v.image || defaultImage,
        attributes:
          v.attributes && typeof v.attributes === 'object' && !Array.isArray(v.attributes)
            ? (v.attributes as Record<string, string>)
            : {},
        weight: typeof v.weight === 'number' ? v.weight : null,
        sku: typeof v.sku === 'string' ? v.sku : null,
        allowBackorder: Boolean(v.offer?.allowBackorder ?? v.allowBackorder ?? offerProduct?.allowBackorder ?? false),
      })),
    [defaultImage, fallbackProductPrice, offerProduct?.allowBackorder, variants],
  );

  const expressDeliveryOffer = useMemo(() => {
    const activeOffer = offerProduct?.activeDeliveryOffer as
      | {
          type?: string | null;
          amount?: number | null;
          insideDhakaAmount?: number | null;
          outsideDhakaAmount?: number | null;
          badgeText?: string | null;
        }
      | null
      | undefined;
    if (!activeOffer) return null;
    return {
      type: activeOffer.type ?? null,
      amount: activeOffer.amount != null ? Number(activeOffer.amount) : null,
      insideDhakaAmount:
        activeOffer.insideDhakaAmount != null ? Number(activeOffer.insideDhakaAmount) : null,
      outsideDhakaAmount:
        activeOffer.outsideDhakaAmount != null ? Number(activeOffer.outsideDhakaAmount) : null,
      badgeText: activeOffer.badgeText ?? null,
    };
  }, [offerProduct?.activeDeliveryOffer]);

  useEffect(() => {
    if (!isFunnelReady || !isAnyCommerceDebugEnabled()) return;
    const ph = getPostHogBrowserIdentity();
    updateCommerceDebugSnapshot('pdp', {
      productId,
      sku: sku ?? null,
      variantId: selectedVariant?.id ?? null,
      variantSku: selectedVariant?.sku ?? null,
      effectivePrice: offer.effectivePrice,
      regularPrice: offer.regularPrice,
      saleState: offer.saleState,
      quantity: pdpQuantity,
      canPurchase: offer.canPurchase,
      hasFreeDelivery: expressDeliveryOffer?.type === 'FREE',
      funnelMode,
      experimentSource: funnelSource,
      updatedAt: new Date().toISOString(),
    });
    updateCommerceDebugSnapshot('funnel', {
      flagKey: 'checkout-funnel-mode',
      activeFlow: funnelMode,
      source: funnelSource,
      distinctId: ph.distinctId ?? null,
      sessionId: ph.sessionId ?? null,
      exposureFired: funnelExposureFired,
      updatedAt: new Date().toISOString(),
    });
    recordCommerceDebugEntry({
      source: 'FUNNEL',
      eventName: 'funnel_variant_active',
      health: 'ok',
      checkoutFlow: funnelMode,
      distinctId: ph.distinctId ?? null,
      sessionId: ph.sessionId ?? null,
      detail: `src=${funnelSource} exp=${funnelExposureFired ? '1' : '0'} sku=${selectedVariant?.sku || sku || productId} qty=${pdpQuantity}`,
    });
  }, [
    expressDeliveryOffer?.type,
    funnelExposureFired,
    funnelMode,
    funnelSource,
    isFunnelReady,
    offer.canPurchase,
    offer.effectivePrice,
    offer.regularPrice,
    offer.saleState,
    pdpQuantity,
    productId,
    selectedVariant?.id,
    selectedVariant?.sku,
    sku,
  ]);

  const productTrackInventory = offerProduct?.trackInventory ?? true;
  const productAllowBackorder = Boolean(offer.allowBackorder || offerProduct?.allowBackorder);
  const canExpressOrder =
    offer.canPurchase ||
    expressVariants.some(
      (variant) =>
        variant.stock > 0 || !productTrackInventory || Boolean(variant.allowBackorder)
    );

  const handleOpenBuyNow = () => {
    if (variants.length > 0 && !selectedVariant) {
      setVariantError('\u0985\u09B0\u09CD\u09A1\u09BE\u09B0 \u0995\u09B0\u09BE\u09B0 \u0986\u0997\u09C7 \u0985\u09A8\u09C1\u0997\u09CD\u09B0\u09B9 \u0995\u09B0\u09C7 \u098F\u0995\u099F\u09BF \u0985\u09AA\u09B6\u09A8/\u09B6\u09C7\u09A1 \u09B8\u09BF\u09B2\u09C7\u0995\u09CD\u099F \u0995\u09B0\u09C1\u09A8\u0964');
      if (typeof document !== 'undefined') {
        const candidates = Array.from(document.querySelectorAll('[data-variant-selector="true"]'));
        const visibleEl = candidates.find((el) => (el as HTMLElement).offsetParent !== null) ?? candidates[0];
        visibleEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    if (!canExpressOrder) return;
    setVariantError(null);
    setIsBuyNowOpen(true);
  };

  const handleAddToCart = (quantity: number = 1) => {
    if (variants.length > 0 && !selectedVariant) {
      setVariantError('অর্ডার করার আগে অনুগ্রহ করে একটি অপশন/শেড সিলেক্ট করুন।');
      if (typeof document !== 'undefined') {
        const candidates = Array.from(document.querySelectorAll('[data-variant-selector="true"]'));
        const visibleEl = candidates.find((el) => (el as HTMLElement).offsetParent !== null) ?? candidates[0];
        visibleEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    if (!offer.canPurchase) return;

    setVariantError(null);
    const cartItem = createStandardCartItem({
      product: {
        id: productId,
        name,
        price: offer.effectivePrice,
        image: defaultImage,
        sku,
        stock: offer.availableQuantity,
        trackInventory: offerProduct?.trackInventory ?? true,
        allowBackorder: offerProduct?.allowBackorder ?? false,
        weight: offerProduct?.weight ?? null,
        shippingWeight: offerProduct?.shippingWeight ?? null,
        hasFreeDelivery: expressDeliveryOffer?.type === 'FREE',
      },
      variant: selectedVariant
        ? {
            id: selectedVariant.id,
            name: selectedVariant.name,
            price: selectedVariant.offer?.effectivePrice ?? selectedVariant.price,
            image: selectedVariant.image || defaultImage,
            sku: selectedVariant.sku,
            stock: selectedVariant.offer?.availableQuantity ?? selectedVariant.stock ?? 0,
            attributes: selectedVariant.attributes,
          }
        : null,
      availableVariants: variants.length > 0 ? (variants as any[]) : undefined,
      quantity,
    });

    addItem(cartItem);
    openCartDrawer();
  };

  const activeSku = selectedVariant?.sku || sku;

  return (
    <div className={`w-full flex flex-col font-sans ${className}`}>
      {/* 1. BRAND / SKU PILL */}
      {(activeSku || category) && (
        <div className="mb-2">
          <span className="inline-flex items-center rounded-full border border-[#1c3a13]/25 dark:border-emerald-400/50 bg-[#1c3a13]/5 dark:bg-emerald-950/20 px-2.5 py-0.5 text-xs lg:text-[13px] font-medium tracking-wide text-[#1c3a13] dark:text-emerald-300 select-none">
            {activeSku ? `SKU: ${activeSku}` : category}
          </span>
        </div>
      )}

      {/* 2. PRODUCT TITLE H1 (Vercel typography: text-balance + tight tracking) */}
      <h1 className="text-[24px] md:text-[27px] lg:text-[30px] font-medium leading-[1.15] tracking-[-0.025em] text-balance text-[#1c3a13] dark:text-white mb-2.5">
        {cleanProductName(name)}
      </h1>

      {/* 3. VALUE PITCH (Vercel typography: text-pretty) */}
      {shortDescription && (
        <p className="text-sm md:text-[15px] leading-[1.5] text-pretty text-[#1c3a13]/85 dark:text-stone-300 mb-4 lg:mb-5">
          {shortDescription}
        </p>
      )}

      {/* 3.5 PRODUCT OFFER BANNER */}
      <OfferSlot placement="product_page" className="mb-4" />

      {!selectedVariant && variantError && (
        <div
          role="alert"
          className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900"
        >
          {variantError}
        </div>
      )}

      {/* 4. DESKTOP COLUMN (hidden lg:block) */}
      <div className="hidden lg:block mb-4">
        <DesktopPriceBlock onAddToCart={handleAddToCart} />
      </div>

      {/* 5. MOBILE COLUMN (lg:hidden) */}
      <div className="lg:hidden mb-4">
        <MobilePriceBlock onAddToCart={handleAddToCart} />
      </div>

      {/* 6. FUNNEL 2: BUY NOW BOTTOM-SHEET MODAL TRIGGER (Sleek 44px Pill + 4-Dir 260ms Slide) */}
      {funnelMode === 'buy_now_modal' && canExpressOrder && (
        <div className="mb-3">
          <button
            type="button"
            onClick={handleOpenBuyNow}
            data-enter="left"
            {...directionalPillHandlers}
            className="minsah-pill-slide flex h-11 min-h-11 w-full items-center justify-center gap-2 px-5 text-sm font-medium leading-none tracking-[-0.01em] text-center shadow-[0_6px_18px_rgba(28,58,19,0.20)]"
          >
            <Zap size={15} className="shrink-0" aria-hidden="true" />
            <span>এখনই অর্ডার করুন (ক্যাশ অন ডেলিভারি)</span>
          </button>
        </div>
      )}

      {/* 6.5 DIRECT 1-CLICK WHATSAPP ORDER / INQUIRY (Sleek 40px visual + 44px hit area) */}
      {directWhatsAppUrl && (
        <div className="mb-4">
          <a
            href={directWhatsAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackContactEvent({
                method: 'whatsapp_pdp',
                label: cleanProductName(name),
              })
            }
            className="relative flex h-10 min-h-10 w-full items-center justify-center gap-2 rounded-[8px] border border-[#25D366]/35 bg-[#25D366]/8 px-4 text-[13px] font-medium leading-none tracking-[-0.01em] text-center text-[#0F5132] transition-[background-color,color,transform] duration-150 [@media(hover:hover)]:hover:bg-[#25D366] [@media(hover:hover)]:hover:text-white active:scale-[0.98] touch-manipulation before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
          >
            <MessageCircle size={15} className="shrink-0" aria-hidden="true" />
            <span>WhatsApp-এ সরাসরি অর্ডার / প্রশ্ন করুন</span>
          </a>
        </div>
      )}

      {/* 7. FUNNEL 3: INLINE EXPRESS CHECKOUT (PostHog flag / ?funnel=inline_checkout) */}
      {funnelMode === 'inline_checkout' && canExpressOrder && (
        <InlineExpressCheckout
          productId={productId}
          productName={cleanProductName(name)}
          productImage={selectedVariant?.image || defaultImage}
          basePrice={offer.effectivePrice}
          sku={sku}
          baseWeightKg={
            typeof offerProduct?.weight === 'number' ? offerProduct.weight : null
          }
          baseStock={offer.availableQuantity}
          allowBackorder={productAllowBackorder}
          trackInventory={productTrackInventory}
          variants={expressVariants}
          initialVariantId={selectedVariant?.id ?? null}
          initialQuantity={pdpQuantity}
          onQuantityChange={setPdpQuantity}
          onVariantChange={setSelectedVariantId}
          deliveryOffer={expressDeliveryOffer}
        />
      )}

      {isBuyNowOpen && (
        <BuyNowModal
          isOpen={isBuyNowOpen}
          productId={productId}
          productName={cleanProductName(name)}
          productImage={selectedVariant?.image || defaultImage}
          basePrice={offer.effectivePrice}
          sku={sku}
          baseWeightKg={
            typeof offerProduct?.weight === 'number' ? offerProduct.weight : null
          }
          baseStock={offer.availableQuantity}
          allowBackorder={productAllowBackorder}
          trackInventory={productTrackInventory}
          variants={expressVariants}
          variantsFullyLoaded
          initialVariantId={selectedVariant?.id ?? null}
          initialQuantity={pdpQuantity}
          deliveryOffer={expressDeliveryOffer}
          onClose={() => setIsBuyNowOpen(false)}
        />
      )}
    </div>
  );
}
