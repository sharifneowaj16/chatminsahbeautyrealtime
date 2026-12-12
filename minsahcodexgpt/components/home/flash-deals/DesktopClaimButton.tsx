'use client';

import React from 'react';
import Link from 'next/link';
import { Zap, Loader2, Check } from 'lucide-react';

interface DesktopClaimButtonProps {
  href?: string;
  onClick?: (e: React.MouseEvent) => void;
  isLoading?: boolean;
  isSuccess?: boolean;
  disabled?: boolean;
  className?: string;
}

export default function DesktopClaimButton({
  href,
  onClick,
  isLoading = false,
  isSuccess = false,
  disabled = false,
  className = '',
}: DesktopClaimButtonProps) {
  const content = (
    <div
      className={`w-full min-h-11 sm:min-h-10 sm:h-10 px-4 rounded-[8px] text-sm font-medium flex items-center justify-center gap-1.5 shadow-xs transition-[background-color,color,transform,box-shadow] duration-150 cursor-pointer select-none touch-manipulation ${
        disabled || isLoading
          ? 'bg-[#F2F2F2] text-[#8F8F8F] shadow-none cursor-not-allowed'
          : isSuccess
            ? 'bg-[#0F2409] text-white'
            : 'bg-[#1C3A13] text-white [@media(hover:hover)]:hover:bg-[#2A521D] active:scale-[0.98]'
      } ${className}`}
    >
      {isLoading ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>Adding to Cart...</span>
        </>
      ) : isSuccess ? (
        <>
          <Check className="w-4 h-4 text-white" aria-hidden="true" />
          <span>Added to Cart!</span>
        </>
      ) : (
        <>
          <Zap className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true" />
          <span>Claim Offer Now</span>
        </>
      )}
    </div>
  );

  if (href && !onClick) {
    return (
      <Link href={href} className="block w-full mt-3 rounded-[8px]">
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || isLoading}
      className="block w-full mt-3 rounded-[8px] cursor-pointer disabled:cursor-not-allowed"
    >
      {content}
    </button>
  );
}
