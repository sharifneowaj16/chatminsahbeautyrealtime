'use client';

import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import ExpressCheckoutEngine, {
  type ExpressProductDeliveryOffer,
  type ExpressVariantOption,
} from '@/components/checkout/express/ExpressCheckoutEngine';

export type BuyNowVariantOption = ExpressVariantOption;

export interface BuyNowModalProps {
  isOpen: boolean;
  productId: string;
  productName: string;
  productImage: string;
  basePrice: number;
  sku?: string | null;
  baseWeightKg?: number | null;
  baseStock?: number | null;
  allowBackorder?: boolean;
  trackInventory?: boolean;
  variants?: BuyNowVariantOption[];
  variantCount?: number;
  variantsFullyLoaded?: boolean;
  initialVariantId?: string | null;
  initialQuantity?: number;
  deliveryOffer?: ExpressProductDeliveryOffer | null;
  onClose: () => void;
}

export default function BuyNowModal({
  isOpen,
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
  deliveryOffer = null,
  onClose,
}: BuyNowModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[180] flex items-end justify-center sm:items-center sm:p-6 md:p-8"
      role="dialog"
      aria-modal="true"
      aria-label={`Express Buy Now - ${productName}`}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-[#062402]/55 backdrop-blur-[3px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Bottom Sheet (Mobile) / Modal Card (Desktop) */}
      <div className="relative z-[181] flex max-h-[88dvh] w-full flex-col overflow-hidden overflow-x-hidden rounded-t-[24px] border border-[#E2DED8] bg-[#fcfcf7] shadow-2xl sm:max-h-[85dvh] sm:max-w-[520px] sm:rounded-[24px]">
        {/* Mobile Handle */}
        <div className="flex w-full justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1.5 w-12 rounded-full bg-[#B5C4BB]" />
        </div>

        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E2DED8]/80 bg-[#fcfcf7] px-5 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-[18px] font-bold leading-snug text-[#062402]">{productName}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close buy now modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#efeeeb] cursor-pointer text-[#5A615D] transition hover:bg-[#E2DED8] hover:text-[#1c3a13]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Express Checkout Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden no-scrollbar px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:px-6">
          <ExpressCheckoutEngine
            mode="modal"
            checkoutFlow="buy_now_modal"
            productId={productId}
            productName={productName}
            productImage={productImage}
            basePrice={basePrice}
            sku={sku}
            baseWeightKg={baseWeightKg}
            baseStock={baseStock}
            allowBackorder={allowBackorder}
            trackInventory={trackInventory}
            variants={variants}
            variantCount={variantCount}
            variantsFullyLoaded={variantsFullyLoaded}
            initialVariantId={initialVariantId}
            initialQuantity={initialQuantity}
            deliveryOffer={deliveryOffer}
            isActive={isOpen}
            onOrderSuccess={() => onClose()}
          />
        </div>
      </div>
    </div>
  );
}
