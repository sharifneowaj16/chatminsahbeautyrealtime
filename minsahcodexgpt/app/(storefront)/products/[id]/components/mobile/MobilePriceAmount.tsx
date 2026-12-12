'use client';

import React from 'react';
import { useProductOffer } from '@/components/offer/useProductOffer';

export interface MobilePriceAmountProps {
  className?: string;
}

export function MobilePriceAmount({ className = '' }: MobilePriceAmountProps) {
  const { offer } = useProductOffer();

  return (
    <span
      className={`font-inter font-semibold text-[22px] tabular-nums tracking-[-0.02em] text-[#1c3a13] dark:text-white leading-none ${className}`}
    >
      ৳{Math.round(offer.effectivePrice).toLocaleString('en-US')}
    </span>
  );
}

export default MobilePriceAmount;
