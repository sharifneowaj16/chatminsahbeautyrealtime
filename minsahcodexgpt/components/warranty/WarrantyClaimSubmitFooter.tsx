'use client';

import React from 'react';
import { MessageCircle, ShieldCheck, Loader2 } from 'lucide-react';
import { buildWhatsAppUrl } from '@/lib/whatsapp';

interface WarrantyClaimSubmitFooterProps {
  isSubmitting: boolean;
  isSuccess: boolean;
  disabled?: boolean;
  submittedClaimNumber?: string | null;
  onSubmit: () => void;
}

export default function WarrantyClaimSubmitFooter({
  isSubmitting,
  isSuccess,
  disabled = false,
  submittedClaimNumber,
  onSubmit,
}: WarrantyClaimSubmitFooterProps) {
  const waUrl = buildWhatsAppUrl('Assalamu Alaikum Minsah Beauty, I need help with my warranty claim.');

  return (
    <div className="pt-4 flex flex-col gap-2.5">
      <div className="flex items-center justify-between px-1 text-xs text-[#8a8f98]">
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-medium text-[#828fff] hover:text-white transition-colors"
          >
            <MessageCircle className="w-4 h-4 text-[#27a644]" />
            <span>Need help? Chat on WhatsApp</span>
          </a>
        ) : <span />}
        <span className="text-[11px] text-[#8a8f98] flex items-center gap-1 font-mono">
          <ShieldCheck className="w-3.5 h-3.5 text-[#27a644]" />
          <span>14-day protection</span>
        </span>
      </div>

      <button
        type="button"
        disabled={disabled || isSubmitting || isSuccess}
        onClick={onSubmit}
        className={`w-full h-12 rounded-xl text-white text-xs sm:text-sm font-semibold active:scale-[0.98] transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${
          isSuccess ? 'bg-[#27a644]' : 'bg-[#5e6ad2] hover:bg-[#828fff]'
        }`}
      >
        {isSubmitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin text-white" />
            <span>Submitting Warranty Claim...</span>
          </>
        ) : isSuccess ? (
          <>
            <ShieldCheck className="w-4 h-4 text-white" />
            <span>Claim Registered {submittedClaimNumber ? `(${submittedClaimNumber})` : ''}</span>
          </>
        ) : (
          <>
            <ShieldCheck className="w-4 h-4 text-white" />
            <span>Submit Warranty Claim</span>
          </>
        )}
      </button>
    </div>
  );
}
