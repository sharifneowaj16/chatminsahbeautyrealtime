'use client';

import React from 'react';
import { useProductOffer } from '@/components/offer/useProductOffer';

export interface DesktopRatingSummaryProps {
  className?: string;
}

export function DesktopRatingSummary({ className = '' }: DesktopRatingSummaryProps) {
  const { offer } = useProductOffer();
  const rating = offer.rating;
  const filledStars =
    rating.average != null ? Math.max(0, Math.min(5, Math.round(rating.average))) : 0;

  return (
    <div className={`flex items-center gap-2 text-xs sm:text-sm text-[#1c3a13] dark:text-emerald-200 ${className}`}>
      {rating.hasReviews && rating.average != null ? (
        <>
          <div
            className="flex text-sm sm:text-base tracking-wider"
            aria-label={`${rating.average.toFixed(1)} out of 5 stars`}
          >
            <span className="text-amber-500">{'★'.repeat(filledStars)}</span>
            <span className="text-stone-300 dark:text-zinc-600">{'☆'.repeat(5 - filledStars)}</span>
          </div>
          <span className="font-bold font-inter text-xs sm:text-sm">
            {rating.average.toFixed(1)}
          </span>
          <span className="text-[#1c3a13]/40 dark:text-white/40">•</span>
          <a
            href="#reviews-section"
            className="font-inter underline underline-offset-4 hover:opacity-80"
          >
            {rating.total} {rating.total === 1 ? 'Review' : 'Reviews'}
          </a>
        </>
      ) : (
        <div className="flex items-center gap-1.5 text-xs text-[#1c3a13]/80 dark:text-emerald-300 font-medium">
          <span className="text-amber-500">★</span>
          <span>100% Original Authentic Product</span>
          <span className="text-[#1c3a13]/30">•</span>
          <span className="text-stone-500 dark:text-stone-400">Cash on Delivery</span>
        </div>
      )}
    </div>
  );
}

export default DesktopRatingSummary;
