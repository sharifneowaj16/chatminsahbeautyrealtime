'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Zap } from 'lucide-react';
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
import { useCheckoutFunnelMode } from '@/components/checkout/express/useCheckoutFunnelMode';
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
  className = '',
}: SeedHeroBuyBoxProps) {
  const { addItem } = useCart();
  const { openDrawer: openCartDrawer } = useCartDrawer();
  const { offer } = useProductOffer();
  const { product: offerProduct } = useProductOfferContext();
  const { selectedVariant, variants } = useSelectedVariant();
  const funnelMode = useCheckoutFunnelMode();
  const [isBuyNowOpen, setIsBuyNowOpen] = useState(false);

  const expressVariants = useMemo<BuyNowVariantOption[]>(
    () =>
      (variants || []).map((v: any) => ({
        id: String(v.id),
        name: String(v.name || ''),
        price: Number(v.offer?.effectivePrice ?? v.price ?? offer.effectivePrice),
        stock: Number(v.offer?.availableQuantity ?? v.stock ?? 0),
        image: v.image || defaultImage,
        attributes:
          v.attributes && typeof v.attributes === 'object' && !Array.isArray(v.attributes)
            ? (v.attributes as Record<string, string>)
            : {},
        weight: typeof v.weight === 'number' ? v.weight : null,
        sku: typeof v.sku === 'string' ? v.sku : null,
      })),
    [defaultImage, offer.effectivePrice, variants],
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

  const canExpressOrder =
    offer.canPurchase || expressVariants.some((variant) => variant.stock > 0);

  const handleAddToCart = (quantity: number = 1) => {
    if (!offer.canPurchase) return;

    const cartItem = createStandardCartItem({
      product: {
        id: productId,
        name,
        price: offer.effectivePrice,
        image: defaultImage,
        sku,
        stock: offer.availableQuantity,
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

  return (
    <div className={`w-full flex flex-col font-sans ${className}`}>
      {/* 1. BRAND / SKU PILL */}
      {(sku || category) && (
        <div className="mb-2">
          <span className="inline-flex items-center rounded-full border border-[#1c3a13]/25 dark:border-emerald-400/50 bg-[#1c3a13]/5 dark:bg-emerald-950/20 px-2.5 py-0.5 text-xs lg:text-[13px] font-medium tracking-wide text-[#1c3a13] dark:text-emerald-300 select-none">
            {sku ? `SKU: ${sku}` : category}
          </span>
        </div>
      )}

      {/* 2. PRODUCT TITLE H1 */}
      <h1 className="text-[26px] md:text-[28px] lg:text-[32px] font-medium leading-[1.15] tracking-tight text-[#1c3a13] dark:text-white mb-2.5">
        {cleanProductName(name)}
      </h1>

      {/* 3. VALUE PITCH */}
      {shortDescription && (
        <p className="text-sm md:text-[15px] lg:text-base leading-[1.45] text-[#1c3a13]/85 dark:text-stone-300 mb-4 lg:mb-5">
          {shortDescription}
        </p>
      )}

      {/* 3.5 PRODUCT OFFER BANNER */}
      <OfferSlot placement="product_page" className="mb-4" />

      {/* 4. DESKTOP COLUMN (hidden lg:block) */}
      <div className="hidden lg:block mb-4">
        <DesktopPriceBlock onAddToCart={handleAddToCart} />
      </div>

      {/* 5. MOBILE COLUMN (lg:hidden) */}
      <div className="lg:hidden mb-4">
        <MobilePriceBlock onAddToCart={handleAddToCart} />
      </div>

      {/* 6. FUNNEL 2: BUY NOW BOTTOM-SHEET MODAL TRIGGER (PostHog flag / ?funnel=buy_now_modal) */}
      {funnelMode === 'buy_now_modal' && canExpressOrder && (
        <div className="mb-4">
          <button
            type="button"
            onClick={() => setIsBuyNowOpen(true)}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full border-2 border-[#1c3a13] bg-[#EAF7D8] px-5 text-sm font-bold tracking-tight text-[#062402] shadow-sm transition-all hover:bg-[#1c3a13] hover:text-white active:scale-[0.99] lg:h-[52px] lg:text-[15px]"
          >
            <Zap size={17} className="shrink-0" aria-hidden="true" />
            <span>এখনই অর্ডার করুন (ক্যাশ অন ডেলিভারি)</span>
          </button>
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
          variants={expressVariants}
          initialVariantId={selectedVariant?.id ?? null}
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
          variants={expressVariants}
          variantsFullyLoaded
          initialVariantId={selectedVariant?.id ?? null}
          initialQuantity={1}
          deliveryOffer={expressDeliveryOffer}
          onClose={() => setIsBuyNowOpen(false)}
        />
      )}
    </div>
  );
}
