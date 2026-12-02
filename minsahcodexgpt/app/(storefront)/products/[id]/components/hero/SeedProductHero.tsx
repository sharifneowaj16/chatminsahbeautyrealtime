'use client';

import React, { useState, useMemo } from 'react';
import SeedHeroGallery from './SeedHeroGallery';
import SeedHeroBuyBox from './SeedHeroBuyBox';
import SeedHeroAccordions from './SeedHeroAccordions';
import SeedHeroActionReel from './SeedHeroActionReel';
import SeedHeroBundleCard from './SeedHeroBundleCard';
import { ProductVariantItem } from './SeedVariantRail';
import { BundleProductCandidate } from './SeedBundleDrawer';
import { useSplitScrollTrigger } from './useSplitScrollTrigger';
import { cleanProductName } from './cleanProductName';
import { useProductOfferContext } from '@/components/offer/ProductOfferProvider';

export type GalleryImageItem = string | { url: string; alt?: string };

export interface SeedProductHeroProps {
  product: {
    id: string;
    name: string;
    sku?: string | null;
    price: number;
    compareAtPrice?: number | null;
    defaultDuoBundleQuote?: any;
    image: string;
    images?: GalleryImageItem[] | string[] | null;
    shortDescription?: string | null;
    keyBenefits?: string[] | null;
    ingredients?: string | null;
    skinType?: string | string[] | null;
    shelfLife?: string | null;
    originCountry?: string | string[] | null;
    category?: string | null;
    rating?: number | null;
    reviews?: number | null;
    weight?: number | string | null;
    shippingWeight?: string | null;
    deliveryOfferEnabled?: boolean | null;
    deliveryOfferType?: string | null;
    deliveryOfferAmount?: number | null;
    deliveryChargeInsideDhaka?: number | null;
    deliveryChargeOutsideDhaka?: number | null;
    productSpecs?: Record<string, any> | null;
    productAttributes?: Record<string, any> | null;
    descriptionSections?: Record<string, any> | any[] | null;
    relatedProducts?: string | string[] | null;
  };
  variants?: ProductVariantItem[];
  relatedProductsList?: BundleProductCandidate[];
  onVariantChange?: (variantId: string | null, currentPrice: number, stock: number) => void;
  onImageChange?: (imageUrl: string | null) => void;
  onQuantityChange?: (quantity: number) => void;
  className?: string;
}

export default function SeedProductHero({
  product,
  variants = [],
  relatedProductsList = [],
  onVariantChange,
  onImageChange,
  onQuantityChange,
  className = '',
}: SeedProductHeroProps) {
  // Desktop-Only Sequential Dual-Column Split Scroll Trigger
  const {
    containerRef,
    leftColumnRef,
    rightColumnRef,
    isDesktop,
    leftStyle,
    rightStyle,
  } = useSplitScrollTrigger();

  const { selectedVariant, setSelectedVariantId, offer } = useProductOfferContext();

  // Optional hover/manual override layered cleanly over the selected variant image
  const [activeImageOverride, setActiveImageOverride] = useState<string | null>(null);
  const resolvedImageOverride = activeImageOverride || selectedVariant?.image || null;
  const resolvedVariantPrice = offer?.effectivePrice ?? selectedVariant?.price ?? product.price;
  const resolvedStock =
    offer?.availableQuantity ??
    (selectedVariant ? Number(selectedVariant.stock ?? 0) : 0);

  // Gallery Images Array (Real product images only, prioritized by selected variant image)
  const normalizedGalleryImages: string[] = useMemo(() => {
    const list: string[] = [];
    if (resolvedImageOverride) {
      list.push(resolvedImageOverride);
    } else if (product.image) {
      list.push(product.image);
    }

    if (Array.isArray(product.images)) {
      product.images.forEach((img) => {
        const url = typeof img === 'string' ? img : img?.url;
        if (url && !list.includes(url)) list.push(url);
      });
    }

    if (list.length === 0 && product.image) {
      list.push(product.image);
    }

    return list;
  }, [product.image, product.images, resolvedImageOverride]);

  // Clean product name (strips (Standard Delivery) or (Free Delivery) forever)
  const cleanName = cleanProductName(product.name);

  // Main Bundle Candidate for Phase 6
  const mainBundleItem: BundleProductCandidate = useMemo(() => ({
    id: product.id,
    sku: product.sku || undefined,
    name: cleanName,
    price: resolvedVariantPrice || product.price,
    image: resolvedImageOverride || product.image || '/images/categories/Skincare.png',
    stock: resolvedStock,
    hasFreeDelivery: Boolean(product.deliveryOfferEnabled && String(product.deliveryOfferType || '').toUpperCase() === 'FREE'),
    weight: product.weight,
    shippingWeight: product.shippingWeight,
    deliveryOfferType: product.deliveryOfferType,
    deliveryOfferAmount: product.deliveryOfferAmount,
    deliveryChargeInsideDhaka: product.deliveryChargeInsideDhaka,
    deliveryChargeOutsideDhaka: product.deliveryChargeOutsideDhaka,
    variants: variants,
    selectedVariantId: selectedVariant?.id ?? null,
  }), [product.id, product.sku, cleanName, product.price, product.image, product.deliveryOfferEnabled, product.deliveryOfferType, product.deliveryOfferAmount, product.deliveryChargeInsideDhaka, product.deliveryChargeOutsideDhaka, product.weight, product.shippingWeight, resolvedVariantPrice, resolvedImageOverride, resolvedStock, variants, selectedVariant?.id]);

  // Paired Product Candidate
  const pairedBundleItem: BundleProductCandidate | null = useMemo(() => {
    if (relatedProductsList.length > 0) {
      return relatedProductsList[0];
    }
    return null;
  }, [relatedProductsList]);

  // Safe helper to format fields
  const formatField = (val: unknown): string => {
    if (!val) return '';
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) {
      const items = val.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
      return items.join(', ');
    }
    return String(val);
  };

  return (
    <div
      ref={containerRef}
      className={`w-full mx-auto px-0 py-4 lg:py-8 ${className}`}
      aria-label="Product Hero Section"
    >
      {/* Master 2-Column Grid (64% / 36% Split on Desktop — Exact Seed.com Ratio via 16fr/9fr) */}
      <div className="flex flex-col lg:grid lg:grid-cols-[16fr_9fr] gap-6 lg:gap-8 items-start">
        
        {/* ===================================================================== */}
        {/* LEFT COLUMN (64%): PHASE 1 ASYMMETRIC 5-IMAGE GRID & MOBILE CAROUSEL */}
        {/* ===================================================================== */}
        <div
          ref={leftColumnRef}
          style={isDesktop ? leftStyle : undefined}
          className="w-full"
        >
          <SeedHeroGallery
            images={normalizedGalleryImages}
            productName={cleanName}
            overrideImage={resolvedImageOverride}
          />
        </div>

        {/* ===================================================================== */}
        {/* RIGHT COLUMN (36%): PHASES 2 TO 6 COMPLETE COMMERCE STACK (Scrolls) */}
        {/* ===================================================================== */}
        <div
          ref={rightColumnRef}
          style={isDesktop ? rightStyle : undefined}
          className="w-full max-w-[500px] space-y-6"
        >
          
          {/* Phase 2: Seed Sticky Buy Box */}
          <SeedHeroBuyBox
            productId={product.id}
            sku={product.sku || undefined}
            category={product.category || undefined}
            name={cleanName}
            price={product.price}
            compareAtPrice={product.compareAtPrice}
            shortDescription={product.shortDescription || undefined}
            keyBenefits={product.keyBenefits || undefined}
            rating={product.rating != null ? Number(product.rating) : undefined}
            reviewCount={product.reviews != null ? Number(product.reviews) : undefined}
            variants={variants}
            defaultImage={product.image}
            galleryImages={normalizedGalleryImages}
            onImageChange={(img) => {
              setActiveImageOverride(img);
              onImageChange?.(img);
            }}
            onVariantChange={(vId, pPrice, vStock) => {
              setActiveImageOverride(null);
              setSelectedVariantId(vId);
              onVariantChange?.(vId, pPrice, vStock);
            }}
            onQuantityChange={onQuantityChange}
          />

          {/* Phase 3 & 4: Accordions & Dedicated Drawers */}
          <SeedHeroAccordions
            productId={product.id}
            productName={cleanName}
            keyBenefits={product.keyBenefits || undefined}
            specs={{
              volume: formatField(product.shippingWeight) || undefined,
              skinType: formatField(product.skinType) || undefined,
              shelfLife: formatField(product.shelfLife) || undefined,
              originCountry: formatField(product.originCountry) || undefined,
            }}
            ingredients={product.ingredients || undefined}
          />

          {/* Phase 5: "SEE IT IN ACTION" Video Reels */}
          <SeedHeroActionReel
            productId={product.id}
            productName={cleanName}
            productPrice={resolvedVariantPrice}
            productImage={resolvedImageOverride || product.image}
            reels={product.descriptionSections}
          />

          {/* Phase 6: Bundle Card & Real Benefit Engine */}
          <SeedHeroBundleCard
            mainProduct={mainBundleItem}
            pairedProduct={pairedBundleItem}
            catalogCandidates={relatedProductsList}
            initialServerQuote={product.defaultDuoBundleQuote ?? null}
            onMainVariantChange={(vId, pPrice, vStock) => {
              setActiveImageOverride(null);
              setSelectedVariantId(vId);
              onVariantChange?.(vId, pPrice, vStock);
            }}
          />

        </div>

      </div>
    </div>
  );
}

