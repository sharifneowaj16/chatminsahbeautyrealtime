'use client';

import React, { useState, useEffect } from 'react';
import { Sparkles, Tag, Check, Copy } from 'lucide-react';
import { useOfferEngine } from '@/contexts/OfferEngineContext';
import type { OfferPlacement, PromoRule } from '@/lib/commerce/offer-engine/types';

export interface OfferSlotProps {
  placement: OfferPlacement;
  className?: string;
  compact?: boolean;
  maxItems?: number;
  fallback?: React.ReactNode;
  onApplyCoupon?: (code: string) => void;
}

export function OfferSlot({
  placement,
  className = '',
  compact = false,
  maxItems = 2,
  fallback = null,
  onApplyCoupon,
}: OfferSlotProps) {
  const { getOffersForPlacement, isLoading } = useOfferEngine();
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const offers = getOffersForPlacement(placement).slice(0, maxItems);

  if (!mounted || isLoading || offers.length === 0) {
    return <>{fallback}</>;
  }

  const handleCopy = (code: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      if (navigator?.clipboard?.writeText) {
        void navigator.clipboard.writeText(code);
      }
    } catch {}
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(null), 2000);
    if (onApplyCoupon) {
      onApplyCoupon(code);
    }
  };

  if (compact) {
    return (
      <div className={`space-y-1.5 ${className}`}>
        {offers.map((offer) => (
          <div
            key={offer.code}
            className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-1.5 text-xs text-emerald-900 shadow-sm"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles size={13} className="shrink-0 text-emerald-600" />
              <span className="truncate font-semibold tracking-wide">{offer.code}</span>
              <span className="truncate text-[11px] text-emerald-700/90">
                · {offer.badgeText || (offer.type === 'free_shipping' ? 'FREE SHIPPING' : offer.type === 'percentage' ? `${offer.value}% OFF` : `৳${offer.value} OFF`)}
              </span>
            </div>
            <button
              type="button"
              onClick={(e) => handleCopy(offer.code, e)}
              className={`inline-flex min-h-11 sm:min-h-9 shrink-0 items-center gap-1.5 rounded-[6px] border px-3 text-xs cursor-pointer font-medium tracking-tight shadow-2xs active:scale-[0.98] transition-[background-color,border-color,color,transform] duration-150 touch-manipulation ${
                copiedCode === offer.code
                  ? 'border-[#1C3A13] bg-[#1C3A13] text-white'
                  : 'border-[#D4D4D4] bg-white text-[#1C3A13] [@media(hover:hover)]:hover:border-[#1C3A13]'
              }`}
            >
              {copiedCode === offer.code ? (
                <>
                  <Check size={12} aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy size={12} aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={`space-y-2.5 ${className}`}>
      {offers.map((offer) => (
        <div
          key={offer.code}
          className="relative overflow-hidden rounded-[12px] border border-[#E2DED8] bg-[#F4F7F2] p-3.5 shadow-2xs sm:p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-white text-[#1C3A13] shadow-2xs border border-[#E2DED8]">
                <Tag size={15} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-bold tracking-wider text-[#181C1A]">
                    {offer.code}
                  </span>
                  {offer.badgeText && (
                    <span className="rounded-[4px] bg-[#EEF4EA] border border-[#1C3A13]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#1C3A13]">
                      {offer.badgeText}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[#5A615D] leading-relaxed line-clamp-2">
                  {offer.description || offer.bannerText}
                </p>
                {offer.minSubtotal ? (
                  <p className="mt-1 text-[11px] font-medium tabular-nums text-[#1C3A13]">
                    Minimum order: ৳{offer.minSubtotal}
                  </p>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => handleCopy(offer.code, e)}
              className={`inline-flex min-h-11 sm:min-h-10 shrink-0 items-center gap-1.5 rounded-[6px] border px-3.5 text-xs cursor-pointer font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)] active:scale-[0.98] transition-[background-color,border-color,color,transform] duration-150 touch-manipulation ${
                copiedCode === offer.code
                  ? 'border-[#1C3A13] bg-[#1C3A13] text-white'
                  : 'border-[#D4D4D4] bg-white text-[#171717] [@media(hover:hover)]:hover:border-[#1C3A13] [@media(hover:hover)]:hover:text-[#1C3A13]'
              }`}
            >
              {copiedCode === offer.code ? (
                <>
                  <Check size={13} aria-hidden="true" />
                  <span>{onApplyCoupon ? 'Applied' : 'Copied'}</span>
                </>
              ) : (
                <>
                  <Copy size={13} aria-hidden="true" />
                  <span>{onApplyCoupon ? 'Apply' : 'Copy Code'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export default OfferSlot;
