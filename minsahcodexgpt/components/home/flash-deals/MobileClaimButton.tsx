'use client';

import React from 'react';
import Link from 'next/link';
import { Loader2, Check } from 'lucide-react';

interface MobileClaimButtonProps {
  href?: string;
  onClick?: (e: React.MouseEvent) => void;
  isLoading?: boolean;
  isSuccess?: boolean;
  disabled?: boolean;
  className?: string;
}

export default function MobileClaimButton({
  href,
  onClick,
  isLoading = false,
  isSuccess = false,
  disabled = false,
  className = '',
}: MobileClaimButtonProps) {
  const content = (
    <div
      className={`min-h-11 px-3.5 rounded-[8px] text-xs font-medium text-center shadow-xs transition-[background-color,color,transform] duration-150 pointer-events-none flex items-center justify-center gap-1.5 ${
        disabled || isLoading
          ? 'bg-[#F2F2F2] text-[#8F8F8F] shadow-none'
          : isSuccess
            ? 'bg-[#0F2409] text-white'
            : 'bg-[#1C3A13] text-white'
      } ${className}`}
    >
      {isLoading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
      ) : isSuccess ? (
        <>
          <Check className="w-3.5 h-3.5 text-white" aria-hidden="true" />
          <span>Added!</span>
        </>
      ) : (
        <span>Claim Offer</span>
      )}
    </div>
  );

  if (href && !onClick) {
    return (
      <Link href={href} className="shrink-0 rounded-[8px] active:scale-[0.98] transition-transform duration-150 touch-manipulation">
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || isLoading}
      className="shrink-0 rounded-[8px] active:scale-[0.98] transition-transform duration-150 cursor-pointer disabled:cursor-not-allowed touch-manipulation relative z-10"
    >
      {content}
    </button>
  );
}
