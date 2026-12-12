'use client';

import React from 'react';
import { ShoppingBag } from 'lucide-react';
import { useProductOfferContext } from '@/components/offer/ProductOfferProvider';
import { useCheckoutFunnelState } from '@/components/checkout/express/useCheckoutFunnelMode';

export interface MobileBuyButtonProps {
  onAddToCart?: (quantity: number) => void;
  className?: string;
}

export function MobileBuyButton({ onAddToCart, className = '' }: MobileBuyButtonProps) {
  const { offer, quantity, setQuantity, variants, selectedVariant } = useProductOfferContext();
  const { mode: funnelMode, isReady: isFunnelReady } = useCheckoutFunnelState();
  const isPrimaryCta = funnelMode === 'add_to_cart';
  const needsVariant = variants.length > 0 && !selectedVariant;

  const increase = () => {
    setQuantity(offer.availableQuantity ? Math.min(quantity + 1, offer.availableQuantity) : quantity + 1);
  };
  const decrease = () => {
    setQuantity(Math.max(1, quantity - 1));
  };

  const handleAction = () => {
    if (!needsVariant && !offer.canPurchase) return;
    onAddToCart?.(quantity);
  };

  const totalPrice = Math.round(offer.effectivePrice * quantity);

  return (
    <div
      data-funnel-mode={funnelMode}
      data-funnel-ready={isFunnelReady ? 'true' : 'false'}
      className={`flex flex-col gap-2.5 mb-2.5 w-full ${className}`}
    >
      {offer.canPurchase && (
        <div className="flex items-center justify-between rounded-[8px] border border-[#1c3a13]/15 dark:border-white/15 bg-white dark:bg-zinc-800/80 px-3 py-1">
          <span className="text-xs font-medium text-[#1c3a13]/80 dark:text-stone-300">Quantity</span>
          <div className="flex h-9 items-center rounded-[6px] border border-[#1c3a13]/20 dark:border-white/20 bg-[#fcfcf7] dark:bg-zinc-900">
          <button
            type="button"
            onClick={decrease}
            aria-label="Decrease quantity"
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-l-[6px] text-base font-medium text-[#1c3a13] dark:text-white [@media(hover:hover)]:hover:bg-[#F2F6F0] active:scale-95 transition-[background-color,transform] duration-150 touch-manipulation before:content-[''] before:absolute before:-inset-1"
          >
            −
          </button>
          <span className="min-w-[34px] text-center font-price text-sm font-medium tabular-nums text-[#1c3a13] dark:text-white">
            {quantity}
          </span>
          <button
            type="button"
            onClick={increase}
            aria-label="Increase quantity"
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-r-[6px] text-base font-medium text-[#1c3a13] dark:text-white [@media(hover:hover)]:hover:bg-[#F2F6F0] active:scale-95 transition-[background-color,transform] duration-150 touch-manipulation before:content-[''] before:absolute before:-inset-1"
          >
            +
          </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={handleAction}
        disabled={!needsVariant && !offer.canPurchase}
        className={`w-full min-h-11 h-11 rounded-[8px] px-4 text-sm font-medium leading-none tracking-[-0.01em] text-center tabular-nums flex items-center justify-center gap-2 touch-manipulation ${
          needsVariant || offer.canPurchase
            ? isPrimaryCta
              ? 'bg-[#1c3a13] [@media(hover:hover)]:hover:bg-[#2a521d] text-white shadow-sm active:scale-[0.98] transition-[background-color,transform,box-shadow] duration-150 dark:bg-emerald-600'
              : 'minsah-btn-slide shadow-2xs dark:bg-zinc-800 dark:text-white dark:border-white/20'
            : 'bg-[#F2F2F2] text-[#8F8F8F] cursor-not-allowed shadow-none dark:bg-zinc-700 dark:text-stone-400'
        }`}
      >
        <ShoppingBag size={17} className="shrink-0" />
        <span>
          {needsVariant
            ? 'Select Option to Add'
            : offer.canPurchase
              ? offer.availability === 'preorder'
                ? `Pre-order • ৳${totalPrice.toLocaleString('en-US')}`
                : `Add to Cart • ৳${totalPrice.toLocaleString('en-US')}`
              : 'Out of Stock'}
        </span>
      </button>
    </div>
  );
}

export default MobileBuyButton;
