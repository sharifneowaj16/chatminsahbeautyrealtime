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
        <div className="flex h-[52px] shrink-0 items-center rounded-xl border border-[#1c3a13]/20 dark:border-white/20 bg-white dark:bg-zinc-800 px-1.5">
          <button
            type="button"
            onClick={decrease}
            aria-label="Decrease quantity"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-base font-semibold text-[#1c3a13] dark:text-white hover:bg-[#F2F6F0] active:scale-95 transition"
          >
            −
          </button>
          <span className="w-8 text-center font-price text-sm font-bold text-[#1c3a13] dark:text-white">
            {quantity}
          </span>
          <button
            type="button"
            onClick={increase}
            aria-label="Increase quantity"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-base font-semibold text-[#1c3a13] dark:text-white hover:bg-[#F2F6F0] active:scale-95 transition"
          >
            +
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={handleAction}
        disabled={!needsVariant && !offer.canPurchase}
        className={`flex-1 min-w-0 h-[52px] rounded-xl px-5 text-[15px] font-semibold tracking-tight whitespace-nowrap transition-all flex items-center justify-center gap-2 ${
          needsVariant || offer.canPurchase
            ? isPrimaryCta
              ? 'bg-[#1c3a13] hover:bg-[#122A16] text-white shadow-sm active:scale-[0.99] dark:bg-emerald-600 dark:hover:bg-emerald-500'
              : 'bg-white text-[#1c3a13] border border-[#1c3a13]/30 hover:bg-[#F2F6F0] shadow-2xs active:scale-[0.99] dark:bg-zinc-800 dark:text-white dark:border-white/20'
            : 'bg-stone-200 text-stone-500 cursor-not-allowed dark:bg-zinc-700 dark:text-stone-400'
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
