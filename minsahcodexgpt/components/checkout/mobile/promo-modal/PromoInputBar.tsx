'use client';

import { useState } from 'react';
import { Tag, Clipboard, ArrowRight } from 'lucide-react';

interface PromoInputBarProps {
  onApply: (code: string) => void;
  disabled?: boolean;
}

export function PromoInputBar({ onApply, disabled }: PromoInputBarProps) {
  const [code, setCode] = useState('');

  const handlePaste = async () => {
    try {
      if (navigator.clipboard) {
        const text = await navigator.clipboard.readText();
        if (text) {
          setCode(text.trim().toUpperCase());
          return;
        }
      }
    } catch {
      // Fallback
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!code.trim()) return;
    onApply(code.trim().toUpperCase());
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="p-3.5 rounded-[24px] bg-[#F8FAF7] border border-[#E2DED8]/70 shadow-sm flex flex-col gap-2.5"
    >
      <label
        htmlFor="promo-input"
        className="text-[11px] font-bold text-[#5A615D] uppercase tracking-wider flex items-center gap-1.5"
      >
        <Tag className="w-3.5 h-3.5 text-[#4b6723]" />
        Add Promo Voucher
      </label>

      <div className="flex w-full items-center gap-2">
        <div className="relative min-w-0 flex-1 flex items-center">
          <span className="absolute left-3.5 text-[#1c3a13] pointer-events-none flex items-center">
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect x="2" y="6" width="20" height="12" rx="2" />
              <circle cx="12" cy="12" r="2" />
              <path d="M6 12h.01M18 12h.01" />
            </svg>
          </span>
          <input
            id="promo-input"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Enter promo code"
            disabled={disabled}
            className="h-11 w-full min-w-0 pl-10 pr-20 rounded-[6px] bg-white text-[#181C1A] placeholder:text-[#5A615D]/60 text-base font-medium uppercase tracking-wider border border-[#D4D4D4] focus:outline-none focus:border-[#1c3a13] transition-[border-color] duration-150"
          />
          <button
            type="button"
            onClick={handlePaste}
            className="absolute right-1.5 inline-flex h-8 shrink-0 whitespace-nowrap items-center gap-1 rounded-[6px] bg-[#EEF4EA] px-2.5 text-xs font-medium text-[#1c3a13] [@media(hover:hover)]:hover:bg-[#d8e8d0] active:scale-95 transition-[background-color,transform] duration-150 touch-manipulation"
          >
            <Clipboard className="w-3 h-3" aria-hidden="true" />
            <span>Paste</span>
          </button>
        </div>

        <button
          type="submit"
          disabled={disabled || !code.trim()}
          className="inline-flex h-11 min-h-11 shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-[6px] border border-[#D4D4D4] bg-white px-4 text-sm font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)] [@media(hover:hover)]:hover:border-[#1C3A13] [@media(hover:hover)]:hover:text-[#1C3A13] disabled:bg-[#F2F2F2] disabled:text-[#8F8F8F] disabled:border-[#E2DED8] disabled:shadow-none active:scale-[0.98] transition-[border-color,color,transform] duration-150 touch-manipulation"
        >
          <span>Apply</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
