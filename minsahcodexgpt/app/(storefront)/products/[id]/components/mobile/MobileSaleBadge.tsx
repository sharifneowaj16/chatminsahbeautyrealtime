'use client';

import React from 'react';
import { useProductOffer } from '@/components/offer/useProductOffer';

export interface MobileSaleBadgeProps {
  className?: string;
}

export function MobileSaleBadge({ className = '' }: MobileSaleBadgeProps) {
  const { offer } = useProductOffer();

  const compareBase = Math.max(offer.regularPrice, offer.compareAtPrice ?? 0);
  const hasRealDiscount =
    (offer.saleState === 'active' || (offer.compareAtPrice != null && offer.compareAtPrice > offer.effectivePrice)) &&
    compareBase > offer.effectivePrice;

  if (!hasRealDiscount) return null;

  const discountPct = Math.round(((compareBase - offer.effectivePrice) / compareBase) * 100);
  if (discountPct <= 0) return null;

  return (
    <span
      className={`inline-flex items-center rounded-full bg-[#D4F6A2] text-[#1c3a13] px-2.5 py-0.5 text-[11px] font-bold tracking-wide shadow-xs ${className}`}
    >
      Save {discountPct}%
    </span>
  );
}

export default MobileSaleBadge;
