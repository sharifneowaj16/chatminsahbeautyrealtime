"use client";

import React, { useMemo } from "react";
import SeedBenefitsHeader from "./SeedBenefitsHeader";
import SeedTimelineList, { TimelineStage } from "./SeedTimelineList";
import SeedMediaMatrix, { BenefitFaqItem } from "./SeedMediaMatrix";
import SeedUsageBox from "./SeedUsageBox";
import { HowToApplyData } from "../hero/SeedHowToApplyDrawer";
import { cleanProductName } from "../hero/cleanProductName";

export interface SeedBenefitsSectionProps {
  product: {
    id?: string;
    name: string;
    description?: string;
    keyBenefits?: string[];
    usageInstructions?: string[];
    descriptionSections?: unknown;
    faqs?: BenefitFaqItem[];
  };
  videoUrl?: string | null;
  posterUrl?: string;
  resultsIntro?: string;
  customTimelineStages?: TimelineStage[];
  customFaqs?: BenefitFaqItem[];
  usageData?: HowToApplyData;
  className?: string;
}

/**
 * Phase 5: Master Benefits & Timeline Section Component
 * 
 * Assembles all 4 core sub-modules into Seed's signature 2-column layout:
 * - Top: Phase 1 (SeedBenefitsHeader)
 * - Left: Phase 2 (SeedTimelineList) + Phase 4 (SeedUsageBox)
 * - Right: Phase 3 (SeedMediaMatrix - Video + Capsule FAQ + WhatsApp)
 * 
 * Canvas: #F4F3EE (Off-White Luxury Cream)
 */
export function SeedBenefitsSection({
  product,
  videoUrl,
  posterUrl,
  resultsIntro,
  customTimelineStages,
  customFaqs,
  usageData,
  className = "",
}: SeedBenefitsSectionProps) {
  // Parse timeline stages from product descriptionSections or props
  const resolvedTimelineStages: TimelineStage[] | undefined = useMemo(() => {
    if (customTimelineStages && customTimelineStages.length > 0) {
      return customTimelineStages;
    }

    if (product?.descriptionSections) {
      try {
        let parsed: Record<string, unknown> = {};
        if (typeof product.descriptionSections === "string") {
          parsed = JSON.parse(product.descriptionSections);
        } else if (typeof product.descriptionSections === "object") {
          parsed = product.descriptionSections as Record<string, unknown>;
        }

        if (parsed?.timelineStages && Array.isArray(parsed.timelineStages)) {
          return parsed.timelineStages as TimelineStage[];
        }
        if (parsed?.benefitsTimeline && Array.isArray(parsed.benefitsTimeline)) {
          return parsed.benefitsTimeline as TimelineStage[];
        }
      } catch (e) {
        // Fallback to default in component
      }
    }

    if (product?.keyBenefits && Array.isArray(product.keyBenefits) && product.keyBenefits.length > 0) {
      return product.keyBenefits.slice(0, 4).map((b, idx) => {
        const parts = b.split(':');
        const headline = parts.length > 1 ? parts[0].trim() : b.trim();
        const detail = parts.length > 1 ? parts.slice(1).join(':').trim() : b.trim();
        return {
          id: `stage-benefit-${idx + 1}`,
          pillLabel: `Feature 0${idx + 1}`,
          headline,
          benefits: [detail],
        };
      });
    }

    return undefined;
  }, [product?.descriptionSections, product?.keyBenefits, customTimelineStages]);

  // Parse FAQs
  const resolvedFaqs: BenefitFaqItem[] | undefined = useMemo(() => {
    if (customFaqs && customFaqs.length > 0) return customFaqs;
    if (product?.faqs && product.faqs.length > 0) return product.faqs;
    return undefined;
  }, [product?.faqs, customFaqs]);

  // Parse Usage Dosage Text
  const resolvedDosageText: string | undefined = useMemo(() => {
    if (product?.usageInstructions && product.usageInstructions.length > 0) {
      return product.usageInstructions.join(" ");
    }
    return undefined;
  }, [product?.usageInstructions]);

  const sanitizedProductName = cleanProductName(product?.name) || "this product";
  const hasRealTimeline = Boolean(resolvedTimelineStages && resolvedTimelineStages.length > 0);
  const hasRealUsage = Boolean(resolvedDosageText || usageData);
  const hasRealMediaOrFaq = Boolean((videoUrl && videoUrl.trim()) || (resolvedFaqs && resolvedFaqs.length > 0));

  // Keep product page short, clean, and order-focused when no real benefits/FAQ/video data is set
  if (!hasRealTimeline && !hasRealUsage && !hasRealMediaOrFaq) {
    return null;
  }

  return (
    <section
      aria-label="Product Benefits and FAQ"
      className={`w-full bg-[#F4F3EE] py-12 sm:py-16 lg:py-20 border-y border-[#1C3A13]/8 transition-colors ${className}`}
    >
      <div className="w-full max-w-[1440px] mx-auto px-4 lg:px-8">
        <SeedBenefitsHeader
          productName={sanitizedProductName}
          resultsIntro={resultsIntro || ""}
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-14 items-start">
          {(hasRealTimeline || hasRealUsage) && (
            <div className="flex flex-col space-y-8 sm:space-y-10 order-2 lg:order-1">
              {hasRealTimeline && (
                <SeedTimelineList stages={resolvedTimelineStages} />
              )}

              {hasRealUsage && (
                <SeedUsageBox
                  productName={sanitizedProductName}
                  dosageText={resolvedDosageText}
                  usageData={usageData}
                />
              )}
            </div>
          )}

          <div className="flex flex-col order-1 lg:order-2 lg:sticky lg:top-28 lg:self-start">
            <SeedMediaMatrix
              videoUrl={videoUrl}
              posterUrl={posterUrl}
              faqs={resolvedFaqs ?? []}
              productName={sanitizedProductName}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

export default SeedBenefitsSection;
