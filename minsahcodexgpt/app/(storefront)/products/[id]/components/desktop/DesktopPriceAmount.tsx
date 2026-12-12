'use client';

import React from 'react';
import { useProductOffer } from '@/components/offer/useProductOffer';

export interface DesktopPriceAmountProps {
  className?: string;
}

export function DesktopPriceAmount({ className = '' }: DesktopPriceAmountProps) {
  const { offer } = useProductOffer();

  return (
    <span
      className={`font-inter font-semibold text-[22px] md:text-[24px] lg:text-[26px] tabular-nums tracking-[-0.02em] text-[#1c3a13] dark:text-white leading-none ${className}`}
    >
      ৳{Math.round(offer.effectivePrice).toLocaleString('en-US')}
    </span>
  );
}

export default DesktopPriceAmount;
