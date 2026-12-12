'use client';

import React from 'react';
import { ShoppingBag } from 'lucide-react';
import { useProductOffer } from '@/components/offer/useProductOffer';
import { useProductOfferContext } from '@/components/offer/ProductOfferProvider';
import { useCart } from '@/contexts/CartContext';
import { useCartDrawer } from '@/contexts/CartDrawerContext';
import { createStandardCartItem } from '@/utils/cartItemHelper';
import { useSelectedVariant } from '@/components/offer/useSelectedVariant';

export interface MobileStickyPriceBarProps {
  product: {
    id: string;
    name: string;
    image: string;
    sku?: string | null;
  };
  className?: string;
}

export function MobileStickyPriceBar({ product, className = '' }: MobileStickyPriceBarProps) {
  const { offer } = useProductOffer();
  const { quantity } = useProductOfferContext();
  const { selectedVariant, variants } = useSelectedVariant();
  const { addItem } = useCart();
  const { openDrawer: openCartDrawer } = useCartDrawer();
  const needsVariant = variants.length > 0 && !selectedVariant;
  const totalPrice = Math.round(offer.effectivePrice * quantity);

  const handleAddToCart = () => {
    if (needsVariant) {
      const candidates = Array.from(document.querySelectorAll('[data-variant-selector="true"]'));
      const visible = candidates.find((el) => (el as HTMLElement).offsetParent !== null) ?? candidates[0];
      visible?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!offer.canPurchase) return;

    const cartItem = createStandardCartItem({
      product: {
        id: product.id,
        name: product.name,
        price: offer.effectivePrice,
        image: product.image,
        sku: product.sku || undefined,
        stock: offer.availableQuantity,
      },
      variant: selectedVariant
        ? {
            id: selectedVariant.id,
            name: selectedVariant.name,
            price: selectedVariant.offer?.effectivePrice ?? selectedVariant.price,
            image: selectedVariant.image || product.image,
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
    <div
      className={`fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-t border-stone-200/80 dark:border-zinc-800 px-4 py-2.5 pb-[calc(10px+env(safe-area-inset-bottom,0px))] flex items-center justify-between gap-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] ${className}`}
    >
      <div className="flex flex-col">
        <span className="text-[11px] text-stone-500 dark:text-stone-400 font-medium">Total</span>
        <div className="flex items-baseline gap-1.5">
          <span className="font-inter font-semibold text-[17px] tabular-nums tracking-[-0.02em] text-[#1c3a13] dark:text-white leading-tight">
            ৳{totalPrice.toLocaleString('en-US')}
          </span>
          {offer.compareAtPrice && offer.compareAtPrice > offer.effectivePrice && (
            <span className="text-xs tabular-nums text-stone-400 line-through">
              ৳{Math.round(offer.compareAtPrice * quantity).toLocaleString('en-US')}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={handleAddToCart}
        disabled={!needsVariant && !offer.canPurchase}
        className={`relative flex-1 max-w-[188px] h-10 rounded-[8px] px-4 text-[13.5px] font-medium leading-none tracking-[-0.01em] tabular-nums whitespace-nowrap shrink-0 transition-[background-color,transform,box-shadow] duration-150 flex items-center justify-center gap-1.5 shadow-sm touch-manipulation before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0 ${
          needsVariant || offer.canPurchase
            ? 'bg-[#1c3a13] [@media(hover:hover)]:hover:bg-[#2a521d] text-white active:scale-[0.98] dark:bg-emerald-600'
            : 'bg-[#F2F2F2] text-[#8F8F8F] cursor-not-allowed shadow-none dark:bg-zinc-700 dark:text-stone-400'
        }`}
      >
        <ShoppingBag size={16} className="shrink-0" />
        <span>{needsVariant ? 'Select Option' : offer.canPurchase ? 'Add to Bag' : 'Sold Out'}</span>
      </button>
    </div>
  );
}

export default MobileStickyPriceBar;
