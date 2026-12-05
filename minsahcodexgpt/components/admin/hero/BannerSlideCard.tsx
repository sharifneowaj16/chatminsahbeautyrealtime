'use client';

import React from 'react';
import Image from 'next/image';
import { ArrowUp, ArrowDown, Trash2, Eye, EyeOff, Link as LinkIcon } from 'lucide-react';
import type { HeroSlide } from '@/components/home/hero/types';

interface BannerSlideCardProps {
  slide: HeroSlide;
  index: number;
  totalSlides: number;
  onUpdate: (updated: HeroSlide) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
}

export default function BannerSlideCard({
  slide,
  index,
  totalSlides,
  onUpdate,
  onMoveUp,
  onMoveDown,
  onDelete,
}: BannerSlideCardProps) {
  return (
    <div
      className={`p-4 rounded-xl border transition-all ${
        slide.isActive
          ? 'bg-[#161824] border-[#232636] shadow-sm'
          : 'bg-[#10121b] border-dashed border-[#232636] opacity-65'
      }`}
    >
      <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center">
        {/* Thumbnail Preview */}
        <div className="relative w-full sm:w-44 h-24 sm:h-20 shrink-0 rounded-lg overflow-hidden bg-[#10121b] border border-[#232636]">
          <Image
            src={slide.imageUrl}
            alt={slide.title || 'Slide preview'}
            fill
            className="object-cover object-center"
            sizes="180px"
          />
          <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-black/70 text-white text-[11px] font-semibold font-mono">
            #{index + 1}
          </span>
        </div>

        {/* Inputs */}
        <div className="flex-1 w-full space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-[#8a8f98] mb-1">
                Banner Headline / Title
              </label>
              <input
                type="text"
                value={slide.title || ''}
                onChange={(e) => onUpdate({ ...slide, title: e.target.value })}
                placeholder="e.g. 100% Authentic Korean Beauty"
                className="w-full h-9 px-3 rounded-lg border border-[#232636] text-xs bg-[#10121b] text-[#f7f8f8] placeholder-[#62666d] focus:outline-none focus:border-[#5e6ad2] focus:ring-1 focus:ring-[#5e6ad2]/40 transition-colors"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#8a8f98] mb-1">
                Target Link (Destination URL)
              </label>
              <div className="relative">
                <LinkIcon className="w-3.5 h-3.5 text-[#8a8f98] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={slide.linkHref || ''}
                  onChange={(e) => onUpdate({ ...slide, linkHref: e.target.value })}
                  placeholder="e.g. /shop, /flash-sale"
                  className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#232636] text-xs bg-[#10121b] text-[#f7f8f8] placeholder-[#62666d] focus:outline-none focus:border-[#5e6ad2] focus:ring-1 focus:ring-[#5e6ad2]/40 transition-colors"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#8a8f98] mb-1">
              Subtitle (Optional benefit copy)
            </label>
            <input
              type="text"
              value={slide.subtitle || ''}
              onChange={(e) => onUpdate({ ...slide, subtitle: e.target.value })}
              placeholder="e.g. Fresh batch dispatched directly in 24 hours"
              className="w-full h-9 px-3 rounded-lg border border-[#232636] text-xs bg-[#10121b] text-[#f7f8f8] placeholder-[#62666d] focus:outline-none focus:border-[#5e6ad2] focus:ring-1 focus:ring-[#5e6ad2]/40 transition-colors"
            />
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex sm:flex-col items-center gap-1.5 shrink-0 w-full sm:w-auto justify-end border-t sm:border-t-0 pt-2 sm:pt-0 border-[#232636]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onMoveUp}
              disabled={index === 0}
              title="Move Up"
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-[#232636] bg-[#10121b] text-[#8a8f98] hover:text-[#f7f8f8] hover:bg-white/[0.06] disabled:opacity-30 transition-colors cursor-pointer"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onMoveDown}
              disabled={index === totalSlides - 1}
              title="Move Down"
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-[#232636] bg-[#10121b] text-[#8a8f98] hover:text-[#f7f8f8] hover:bg-white/[0.06] disabled:opacity-30 transition-colors cursor-pointer"
            >
              <ArrowDown className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onUpdate({ ...slide, isActive: !slide.isActive })}
              title={slide.isActive ? 'Hide slide' : 'Show slide'}
              className={`w-8 h-8 inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                slide.isActive
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400'
                  : 'border-[#232636] bg-[#10121b] text-[#8a8f98]'
              }`}
            >
              {slide.isActive ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onDelete}
              title="Delete Slide"
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
