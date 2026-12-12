'use client';

import React from 'react';
import { Gift, ArrowRight } from 'lucide-react';
import { directionalPillHandlers } from '@/lib/ui/directional-pill';

interface WelcomeActionButtonsProps {
  onClaim: () => void;
  onDismiss: () => void;
  isClaimed?: boolean;
}

export default function WelcomeActionButtons({
  onClaim,
  onDismiss,
  isClaimed = false,
}: WelcomeActionButtonsProps) {
  return (
    <div className="w-full flex flex-col items-center">
      {/* Primary CTA in Rich Deep Forest Evergreen (Solid #1C3A13 Pill + 4-Dir 260ms Slide) */}
      <button
        type="button"
        onClick={onClaim}
        disabled={isClaimed}
        data-enter="left"
        {...directionalPillHandlers}
        className="minsah-pill-slide w-full h-12 min-h-[48px] px-6 font-medium text-[15px] flex items-center justify-center gap-2 shadow-[0_6px_18px_rgba(28,58,19,0.22)] group cursor-pointer"
      >
        <Gift className="w-4 h-4 text-[#D4F6A2] shrink-0" aria-hidden="true" />
        <span className="font-semibold tracking-tight">
          {isClaimed ? 'Coupon Applied!' : 'Claim 15% OFF'}
        </span>
        <ArrowRight className="w-4 h-4 shrink-0 [@media(hover:hover)]:group-hover:translate-x-0.5 transition-transform duration-150" aria-hidden="true" />
      </button>

      {/* Success State Feedback */}
      {isClaimed && (
        <div className="mt-2.5 w-full bg-[#EEF4EA] border border-[#1C3A13]/20 text-[#1C3A13] p-2.5 rounded-[8px] text-center text-xs animate-in fade-in duration-300">
          🎉 Coupon code <strong>WELCOME15</strong> applied! 15% discount has been added to your bag.
        </div>
      )}

      {/* 'No thanks' Dismiss Link (44px mobile touch target) */}
      <div className="mt-2 text-center">
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex min-h-11 sm:min-h-8 items-center px-2 text-xs text-[#5A615D] [@media(hover:hover)]:hover:text-[#181C1A] underline underline-offset-4 tracking-wide transition-colors duration-150 touch-manipulation cursor-pointer"
        >
          No thanks, I prefer paying full price
        </button>
      </div>
    </div>
  );
}
