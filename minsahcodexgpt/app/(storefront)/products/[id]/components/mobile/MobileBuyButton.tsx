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
        <div className="flex items-center justify-between rounded-xl border border-[#1c3a13]/15 dark:border-white/15 bg-white dark:bg-zinc-800/80 px-3 py-1.5">
          <span className="text-xs font-semibold text-[#1c3a13]/80 dark:text-stone-300">Quantity</span>
          <div className="flex h-9 items-center rounded-lg border border-[#1c3a13]/20 dark:border-white/20 bg-[#fcfcf7] dark:bg-zinc-900 px-1">
          <button
            type="button"
            onClick={decrease}
            aria-label="Decrease quantity"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base font-semibold text-[#1c3a13] dark:text-white hover:bg-[#F2F6F0] active:scale-95 transition touch-manipulation"
          >
            −
          </button>
          <span className="w-7 text-center font-price text-sm font-bold text-[#1c3a13] dark:text-white">
            {quantity}
          </span>
          <button
            type="button"
            onClick={increase}
            aria-label="Increase quantity"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base font-semibold text-[#1c3a13] dark:text-white hover:bg-[#F2F6F0] active:scale-95 transition touch-manipulation"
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
        className={`w-full min-h-12 rounded-xl px-3.5 sm:px-4 py-2.5 text-[14px] sm:text-[15px] font-semibold leading-snug tracking-tight text-center transition-all flex items-center justify-center gap-2 touch-manipulation ${
          needsVariant || offer.canPurchase
            ? isPrimaryCta
              ? 'bg-[#1c3a13] hover:bg-[#122A16] text-white shadow-sm active:scale-[0.99] dark:bg-emerald-600'
              : 'bg-white text-[#1c3a13] border border-[#1c3a13]/30 hover:bg-[#F2F6F0] shadow-2xs active:scale-[0.99] dark:bg-zinc-800 dark:text-white dark:border-white/20'
            : 'bg-stone-200 text-stone-500 cursor-not-allowed dark:bg-zinc-700 dark:text-stone-400'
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
