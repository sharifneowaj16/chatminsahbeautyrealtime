'use client';

import React, { useState, useRef, useEffect } from 'react';
import type { PLPLayoutView, PLPSortOption } from './types';

interface PLPControlToolbarProps {
  layout: PLPLayoutView;
  onChangeLayout: (layout: PLPLayoutView) => void;
  selectedSort: PLPSortOption;
  onSelectSort: (sort: PLPSortOption) => void;
  activeFilterCount: number;
  onOpenFilter: () => void;
}

const SORT_OPTIONS: PLPSortOption[] = [
  'Popularity',
  'Price: Low to High',
  'Price: High to Low',
  'Customer Rating',
  'Newest Arrivals',
];

export default function PLPControlToolbar({
  layout,
  onChangeLayout,
  selectedSort,
  onSelectSort,
  activeFilterCount,
  onOpenFilter,
}: PLPControlToolbarProps) {
  const [sortOpen, setSortOpen] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (sortRef.current && !sortRef.current.contains(e.target as Node)) {
        setSortOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <section aria-label="Filter and Sort controls" className="px-4 pt-2 pb-3 flex items-center justify-between gap-2 relative z-20">
      {/* 1. Filter CTA with counter badge (44px Vercel touch target) */}
      <button
        type="button"
        onClick={onOpenFilter}
        className="h-11 min-h-11 px-3.5 rounded-[8px] bg-white [@media(hover:hover)]:hover:border-[#1C3A13] text-[#181C1A] flex items-center gap-2 transition-[border-color,background-color,transform] duration-150 active:scale-[0.98] shadow-[0_1px_2px_rgba(0,0,0,0.06)] border border-[#D4D4D4] cursor-pointer touch-manipulation"
      >
        <svg className="text-[#1C3A13]" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="4" y1="21" x2="4" y2="14" />
          <line x1="4" y1="10" x2="4" y2="3" />
          <line x1="12" y1="21" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12" y2="3" />
          <line x1="20" y1="21" x2="20" y2="16" />
          <line x1="20" y1="12" x2="20" y2="3" />
          <line x1="1" y1="14" x2="7" y2="14" />
          <line x1="9" y1="8" x2="15" y2="8" />
          <line x1="17" y1="16" x2="23" y2="16" />
        </svg>
        <span className="text-xs font-semibold">Filters</span>
        {activeFilterCount > 0 && (
          <span className="min-w-5 h-5 px-1.5 rounded-[4px] bg-[#1C3A13] text-white text-[11px] tabular-nums flex items-center justify-center font-semibold">
            {activeFilterCount}
          </span>
        )}
      </button>

      {/* 2. Sort Dropdown (44px Vercel touch target) */}
      <div ref={sortRef} className="relative flex-1 max-w-[175px]">
        <button
          type="button"
          onClick={() => setSortOpen((v) => !v)}
          aria-expanded={sortOpen}
          className="w-full h-11 min-h-11 px-3 rounded-[8px] bg-white [@media(hover:hover)]:hover:border-[#1C3A13] text-[#181C1A] flex items-center justify-between gap-1 transition-[border-color,background-color] duration-150 border border-[#D4D4D4] shadow-[0_1px_2px_rgba(0,0,0,0.06)] cursor-pointer touch-manipulation"
        >
          <span className="text-xs font-medium truncate text-[#5A615D]">
            Sort: <span className="font-semibold text-[#181C1A]">{selectedSort.split(':')[0]}</span>
          </span>
          <svg
            className={`text-[#5A615D] shrink-0 transition-transform duration-150 ${sortOpen ? 'rotate-180' : ''}`}
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>

        {/* Dropdown Menu */}
        {sortOpen && (
          <div className="absolute left-0 right-0 top-12 z-30 bg-white rounded-[8px] shadow-xl p-1 flex flex-col gap-0.5 border border-[#D4D4D4]">
            {SORT_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  onSelectSort(opt);
                  setSortOpen(false);
                }}
                className={`w-full min-h-11 px-2.5 py-2 rounded-[6px] text-left text-xs font-medium flex items-center justify-between transition-colors duration-150 touch-manipulation ${
                  selectedSort === opt
                    ? 'bg-[#EEF4EA] text-[#1C3A13] font-semibold'
                    : 'text-[#181C1A] [@media(hover:hover)]:hover:bg-[#F4F3EF]'
                }`}
              >
                <span>{opt}</span>
                {selectedSort === opt && (
                  <svg className="text-[#1C3A13] shrink-0" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 3. Grid vs List Layout Switcher (Concentric r8 > r6, 44px height) */}
      <div className="flex items-center p-0.5 rounded-[8px] bg-[#F2F2F2] border border-[#D4D4D4]">
        <button
          type="button"
          aria-label="2-Column Grid View"
          aria-pressed={layout === 'grid'}
          onClick={() => onChangeLayout('grid')}
          className={`w-10 h-10 rounded-[6px] flex items-center justify-center transition-[background-color,color,box-shadow] duration-150 touch-manipulation ${
            layout === 'grid'
              ? 'bg-white text-[#1C3A13] shadow-xs font-bold'
              : 'text-[#5A615D] [@media(hover:hover)]:hover:text-[#181C1A]'
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="7" height="7" />
            <rect x="14" y="3" width="7" height="7" />
            <rect x="14" y="14" width="7" height="7" />
            <rect x="3" y="14" width="7" height="7" />
          </svg>
        </button>

        <button
          type="button"
          aria-label="1-Column List View"
          aria-pressed={layout === 'list'}
          onClick={() => onChangeLayout('list')}
          className={`w-10 h-10 rounded-[6px] flex items-center justify-center transition-[background-color,color,box-shadow] duration-150 touch-manipulation ${
            layout === 'list'
              ? 'bg-white text-[#1C3A13] shadow-xs font-bold'
              : 'text-[#5A615D] [@media(hover:hover)]:hover:text-[#181C1A]'
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="8" y1="6" x2="21" y2="6" />
            <line x1="8" y1="12" x2="21" y2="12" />
            <line x1="8" y1="18" x2="21" y2="18" />
            <line x1="3" y1="6" x2="3.01" y2="6" />
            <line x1="3" y1="12" x2="3.01" y2="12" />
            <line x1="3" y1="18" x2="3.01" y2="18" />
          </svg>
        </button>
      </div>
    </section>
  );
}
