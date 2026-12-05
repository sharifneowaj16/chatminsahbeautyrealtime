'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  Sparkles,
  Star,
  Camera,
  Share2,
  MessageCircle,
  Copy,
  Check,
  ArrowRight,
  Home,
  Clock,
  ShieldCheck,
  Package,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { ReviewCelebrationData } from './types';

interface ReviewRewardSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  data?: ReviewCelebrationData;
}

export function ReviewRewardSheetModal({
  isOpen,
  onClose,
  data,
}: ReviewRewardSheetModalProps) {
  const [copied, setCopied] = useState(false);

  if (!data) return null;

  const handleWhatsAppShare = () => {
    const text = encodeURIComponent(
      `Check out my verified review on Minsah Beauty for ${data.productName}!`
    );
    window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener,noreferrer');
  };

  const handleCopyLink = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(window.location.href).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      });
    }
  };

  const titleText =
    data.earnedPoints > 0
      ? `+${data.earnedPoints} Glow Points Earned!`
      : 'Review Saved Successfully!';
  const descParts = [
    data.orderNumber ? `Order #${data.orderNumber}` : null,
    data.totalPointsBalance > 0 ? `Balance: ${data.totalPointsBalance.toLocaleString()} Pts` : null,
  ].filter(Boolean);

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      badge={
        <>
          <Sparkles className="h-3.5 w-3.5 text-[#4b6723]" />
          <span>Minsah Glow Club</span>
        </>
      }
      title={titleText}
      description={descParts.join(' • ') || 'Thank you for sharing your verified experience.'}
      footer={
        <div className="flex flex-col gap-2 w-full">
          <Link
            href="/account/reviews"
            onClick={onClose}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#062402] px-5 font-bold text-white transition hover:bg-[#1c3a13]"
          >
            <span>Back to My Reviews</span>
            <ArrowRight className="h-4 w-4 text-[#D4F6A2]" />
          </Link>
          <div className="grid grid-cols-2 gap-2">
            <Link
              href="/"
              onClick={onClose}
              className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-[#E2DED8] bg-[#F4F3EF] font-bold text-[#062402]"
            >
              <Home className="h-4 w-4" />
              <span>Home</span>
            </Link>
            <Link
              href="/account/orders"
              onClick={onClose}
              className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-[#B5C4BB] bg-[#EAF7D8] font-bold text-[#1c3a13]"
            >
              <Clock className="h-4 w-4" />
              <span>Orders</span>
            </Link>
          </div>
        </div>
      }
    >
      <div className="rounded-2xl border border-[#E2DED8] bg-white p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full border border-[#E2DED8] bg-[#FAF9F6] flex items-center justify-center">
              {data.productImage ? (
                <Image src={data.productImage} alt={data.productName} fill className="object-cover" sizes="40px" />
              ) : (
                <Package className="h-5 w-5 text-[#4b6723]" />
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate font-bold text-[#062402]">{data.productName}</p>
              <div className="flex items-center gap-1 text-[#4b6723]">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star
                    key={i}
                    className={`h-3.5 w-3.5 ${i < data.rating ? 'fill-[#4b6723] text-[#4b6723]' : 'text-[#c3c8bc]'}`}
                  />
                ))}
              </div>
            </div>
          </div>
          {data.reviewId && (
            <span className="rounded-full bg-[#EAF7D8] px-2.5 py-0.5 text-xs font-bold text-[#1c3a13] shrink-0">
              #{data.reviewId.slice(-6).toUpperCase()}
            </span>
          )}
        </div>

        <p className="rounded-xl border border-[#E2DED8] bg-[#FAF9F6] p-3 italic text-[#181C1A] text-xs sm:text-sm">
          &ldquo;{data.comment}&rdquo;
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {data.photosCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E2DED8] bg-[#FAF9F6] px-2.5 py-0.5 text-xs font-semibold text-[#062402]">
              <Camera className="h-3.5 w-3.5 text-[#4b6723]" />
              {data.photosCount} photos attached
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF7D8] px-2.5 py-0.5 text-xs font-semibold text-[#1c3a13]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Verified Purchase
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between rounded-2xl border border-[#E2DED8] bg-white p-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EAF7D8] text-[#1c3a13]">
            <Share2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-[#062402] text-xs sm:text-sm">Share your review</p>
            <p className="text-xs text-[#4b6723]">Help other shoppers choose authentic beauty</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleWhatsAppShare}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EAF7D8] text-[#1c3a13] cursor-pointer"
            aria-label="Share on WhatsApp"
          >
            <MessageCircle className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex h-10 items-center gap-1 rounded-full border border-[#E2DED8] bg-[#FAF9F6] px-3 text-xs font-bold text-[#062402] cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#4b6723]" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
