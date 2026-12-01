'use client';

import React, { useState } from 'react';
import { Plus, Minus, ArrowRight } from 'lucide-react';
import SeedHowToApplyDrawer, { HowToApplyData } from './SeedHowToApplyDrawer';
import SeedIngredientsDrawer from './SeedIngredientsDrawer';

export interface SeedHeroAccordionsProps {
  productId: string;
  productName: string;
  keyBenefits?: string[];
  specs?: {
    volume?: string;
    skinType?: string;
    shelfLife?: string;
    originCountry?: string;
  };
  ingredients?: string;
  howToApplyData?: HowToApplyData;
  className?: string;
}

export default function SeedHeroAccordions({
  productName,
  keyBenefits = [],
  specs = {},
  ingredients,
  howToApplyData,
  className = '',
}: SeedHeroAccordionsProps) {
  const [isBenefitsOpen, setIsBenefitsOpen] = useState(true);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isApplyDrawerOpen, setIsApplyDrawerOpen] = useState(false);
  const [isIngredientsDrawerOpen, setIsIngredientsDrawerOpen] = useState(false);

  const activeBenefits = keyBenefits.filter((item) => typeof item === 'string' && item.trim().length > 0);
  const cleanIngredients = typeof ingredients === 'string' && ingredients.trim().length > 0 ? ingredients.trim() : null;
  const hasHowToApply = Boolean(howToApplyData);

  const specRows = [
    specs.volume ? { label: 'Net Volume / Weight', value: specs.volume } : null,
    specs.skinType ? { label: 'Suitable For', value: specs.skinType } : null,
    specs.shelfLife ? { label: 'Shelf Life', value: specs.shelfLife } : null,
    specs.originCountry ? { label: 'Origin', value: specs.originCountry } : null,
    { label: 'Authenticity', value: '100% Original & Factory Sealed • Cash on Delivery' },
  ].filter((row): row is { label: string; value: string } => Boolean(row));

  return (
    <section
      className={`w-full border-t border-[#E2E8F0] dark:border-white/12 ${className}`}
      aria-label="Product Benefits and Specifications"
    >
      {activeBenefits.length > 0 && (
        <div className="border-b border-[#E2E8F0] dark:border-white/12">
          <button
            type="button"
            onClick={() => setIsBenefitsOpen((prev) => !prev)}
            aria-expanded={isBenefitsOpen}
            className="w-full py-3.5 lg:py-4 flex items-center justify-between text-left text-[15px] lg:text-base font-semibold text-[#1c3a13] dark:text-white transition-colors"
          >
            <span>Key Benefits</span>
            <span className="text-[#1c3a13] dark:text-white shrink-0 ml-2">
              {isBenefitsOpen ? <Minus size={16} /> : <Plus size={16} />}
            </span>
          </button>

          <div
            className={`grid transition-all duration-300 ease-out ${
              isBenefitsOpen ? 'grid-rows-[1fr] pb-4 opacity-100' : 'grid-rows-[0fr] opacity-0 overflow-hidden'
            }`}
          >
            <div className="overflow-hidden space-y-3 text-xs md:text-sm leading-[1.55] text-[#1c3a13] dark:text-stone-300">
              <ul className="space-y-2 list-none pl-0">
                {activeBenefits.map((benefit, index) => (
                  <li key={`benefit-item-${index}`} className="flex items-start gap-2">
                    <span className="font-bold text-[#1c3a13] dark:text-emerald-400 select-none">•</span>
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>

              {hasHowToApply && (
                <div className="pt-1.5">
                  <button
                    type="button"
                    onClick={() => setIsApplyDrawerOpen(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1c3a13] dark:text-emerald-300 underline underline-offset-4 hover:opacity-80 transition-opacity"
                  >
                    <span>How to Apply</span>
                    <ArrowRight size={13} className="mt-0.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="border-b border-[#E2E8F0] dark:border-white/12">
        <button
          type="button"
          onClick={() => setIsDetailsOpen((prev) => !prev)}
          aria-expanded={isDetailsOpen}
          className="w-full py-3.5 lg:py-4 flex items-center justify-between text-left text-[15px] lg:text-base font-semibold text-[#1c3a13] dark:text-white transition-colors"
        >
          <span>Details &amp; Authenticity</span>
          <span className="text-[#1c3a13] dark:text-white shrink-0 ml-2">
            {isDetailsOpen ? <Minus size={16} /> : <Plus size={16} />}
          </span>
        </button>

        <div
          className={`grid transition-all duration-300 ease-out ${
            isDetailsOpen ? 'grid-rows-[1fr] pb-4 opacity-100' : 'grid-rows-[0fr] opacity-0 overflow-hidden'
          }`}
        >
          <div className="overflow-hidden space-y-3 text-xs md:text-sm leading-[1.55] text-[#1c3a13] dark:text-stone-300">
            <ul className="space-y-2 list-none pl-0">
              {specRows.map((row) => (
                <li key={row.label} className="flex items-start gap-2">
                  <span className="font-bold text-[#1c3a13] dark:text-emerald-400 select-none">•</span>
                  <span>
                    <strong>{row.label}:</strong> {row.value}
                  </span>
                </li>
              ))}
            </ul>

            {cleanIngredients && (
              <div className="pt-1.5">
                <button
                  type="button"
                  onClick={() => setIsIngredientsDrawerOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1c3a13] dark:text-emerald-300 underline underline-offset-4 hover:opacity-80 transition-opacity"
                >
                  <span>Full Ingredients Breakdown</span>
                  <ArrowRight size={13} className="mt-0.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {hasHowToApply && (
        <SeedHowToApplyDrawer
          isOpen={isApplyDrawerOpen}
          onClose={() => setIsApplyDrawerOpen(false)}
          productName={productName}
          usageData={howToApplyData}
        />
      )}

      {cleanIngredients && (
        <SeedIngredientsDrawer
          isOpen={isIngredientsDrawerOpen}
          onClose={() => setIsIngredientsDrawerOpen(false)}
          productName={productName}
          ingredients={cleanIngredients}
          skinType={specs.skinType}
          shelfLife={specs.shelfLife}
          originCountry={specs.originCountry}
        />
      )}
    </section>
  );
}
