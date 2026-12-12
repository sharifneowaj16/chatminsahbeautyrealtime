'use client';

import React from 'react';
import { ShoppingBag } from 'lucide-react';
import { useProductOfferContext } from '@/components/offer/ProductOfferProvider';
import { useCheckoutFunnelState } from '@/components/checkout/express/useCheckoutFunnelMode';

export interface DesktopBuyButtonProps {
  onAddToCart?: (quantity: number) => void;
  className?: string;
}

export function DesktopBuyButton({ onAddToCart, className = '' }: DesktopBuyButtonProps) {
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
      className={`flex items-center gap-2.5 mb-3 ${className}`}
    >
      {offer.canPurchase && (
        <div className="flex h-11 shrink-0 items-center rounded-[8px] border border-[#1c3a13]/20 dark:border-white/20 bg-white dark:bg-zinc-800 overflow-hidden">
          <button
            type="button"
            onClick={decrease}
            aria-label="Decrease quantity"
            className="flex h-11 w-10 shrink-0 items-center justify-center text-base font-medium text-[#1c3a13] dark:text-white [@media(hover:hover)]:hover:bg-[#F2F6F0] active:scale-95 transition-[background-color,transform] duration-150"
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
            className="flex h-11 w-10 shrink-0 items-center justify-center text-base font-medium text-[#1c3a13] dark:text-white [@media(hover:hover)]:hover:bg-[#F2F6F0] active:scale-95 transition-[background-color,transform] duration-150"
          >
            +
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={handleAction}
        disabled={!needsVariant && !offer.canPurchase}
        className={`flex-1 min-w-0 h-11 rounded-[8px] px-5 text-sm font-medium leading-none tracking-[-0.01em] tabular-nums whitespace-nowrap flex items-center justify-center gap-2 touch-manipulation ${
          needsVariant || offer.canPurchase
            ? isPrimaryCta
              ? 'bg-[#1c3a13] [@media(hover:hover)]:hover:bg-[#2a521d] text-white shadow-sm active:scale-[0.98] transition-[background-color,transform,box-shadow] duration-150 dark:bg-emerald-600 dark:hover:bg-emerald-500'
              : 'minsah-btn-slide shadow-2xs dark:bg-zinc-800 dark:text-white dark:border-white/20'
            : 'bg-[#F2F2F2] text-[#8F8F8F] cursor-not-allowed shadow-none dark:bg-zinc-700 dark:text-stone-400'
        }`}
      >
        <ShoppingBag size={18} className="shrink-0" />
        <span>
          {needsVariant
            ? 'Select Option to Add'
            : offer.canPurchase
              ? offer.availability === 'preorder'
                ? `Pre-order Now • ৳${totalPrice.toLocaleString('en-US')}`
                : `Add to Cart • ৳${totalPrice.toLocaleString('en-US')}`
              : 'Out of Stock'}
        </span>
      </button>
    </div>
  );
}

export default DesktopBuyButton;
