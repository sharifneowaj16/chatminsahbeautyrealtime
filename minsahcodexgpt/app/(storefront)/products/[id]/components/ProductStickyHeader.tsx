'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { useCart } from '@/contexts/CartContext';
import { useCartDrawer } from '@/contexts/CartDrawerContext';
import ProductShopDrawer, { ShopDrawerProduct } from './ProductShopDrawer';
import ProductCategoriesDrawer, { CategoryItem } from './ProductCategoriesDrawer';
import ProductOffersDrawer from './ProductOffersDrawer';
import ProductMobileNavDrawer from './ProductMobileNavDrawer';

interface ProductStickyHeaderProps {
  productName: string;
  price: number;
  variantName?: string | null;
  requiresVariantSelection?: boolean;
  stock?: number;
  inStock?: boolean;
  relatedProducts?: ShopDrawerProduct[];
  categories?: CategoryItem[];
}

export default function ProductStickyHeader({
  productName,
  price,
  variantName,
  requiresVariantSelection = false,
  stock = 0,
  inStock = true,
  relatedProducts = [],
  categories = [],
}: ProductStickyHeaderProps) {
  const { items } = useCart();
  const { openDrawer: openCartDrawer } = useCartDrawer();
  const cartCount = items.reduce((sum, item) => sum + item.quantity, 0);

  // Active flyout state
  const [activeFlyout, setActiveFlyout] = useState<'shop' | 'categories' | 'offers' | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const flyoutTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Mouse enter/leave handlers for smooth hover flyouts on desktop
  const handleMouseEnter = (type: 'shop' | 'categories' | 'offers') => {
    if (flyoutTimerRef.current) clearTimeout(flyoutTimerRef.current);
    setActiveFlyout(type);
  };

  const handleMouseLeave = () => {
    if (flyoutTimerRef.current) clearTimeout(flyoutTimerRef.current);
    flyoutTimerRef.current = setTimeout(() => {
      setActiveFlyout(null);
    }, 250);
  };

  const toggleFlyout = (type: 'shop' | 'categories' | 'offers') => {
    setActiveFlyout((prev) => (prev === type ? null : type));
  };

  const [isScrolled, setIsScrolled] = useState(false);

  // Track scroll position and close flyouts only when user actually scrolls
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
      setActiveFlyout(null);
    };

    setIsScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const subtitle = requiresVariantSelection
    ? 'Select Option'
    : variantName
      ? `${variantName} • ৳${Math.round(price)}`
      : `৳${Math.round(price)}`;

  const navTextColor = isScrolled ? 'text-[#fcfcf7]' : 'text-[#1c3a13]';
  const navHoverBg = isScrolled
    ? '[@media(hover:hover)]:hover:bg-[#fcfcf726]'
    : '[@media(hover:hover)]:hover:bg-[#1c3a1310]';
  const activeBtnClass = isScrolled
    ? 'bg-[#fcfcf730] text-[#fcfcf7]'
    : 'bg-[#1c3a1315] text-[#1c3a13]';
  const inactiveBtnClass = `${navTextColor} bg-transparent ${navHoverBg}`;

  return (
    <>
      <header className="sticky top-2 sm:top-3 z-40 w-full pointer-events-none">
        <div className="flex w-full max-w-[1440px] mx-auto items-center justify-between gap-3 px-4 lg:px-8 pointer-events-auto">

          {/* ================= SEED.COM PIXEL-PERFECT LEFT FLOATING PILL (LARGE PILL) ================= */}
          <div
            className={`relative flex items-center gap-3 sm:gap-4 rounded-full transition-[background-color,border-color,box-shadow] duration-200 ease-out ${
              isScrolled
                ? 'bg-[#575e5559] backdrop-blur-md border border-white/12 shadow-lg shadow-black/15 py-1.5 px-3.5 sm:px-4'
                : 'bg-transparent border border-transparent shadow-none py-1.5 px-0'
            }`}
          >

            {/* Brand Logo - Seed.com Standard (Sleek 32px visual + 44px mobile touch hit area) */}
            <Link
              href="/"
              className={`relative flex h-8 items-center rounded-full px-1 text-[17px] sm:text-[18px] font-semibold tracking-[-0.025em] [@media(hover:hover)]:hover:opacity-80 transition-opacity duration-150 touch-manipulation before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1 ${navTextColor} ${isScrolled ? 'minsah-focus-inverse' : ''}`}
              style={{ fontFamily: 'var(--font-seed-sans), "Hind Siliguri", "Noto Sans Bengali", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}
              aria-label="Minsah Beauty Home"
            >
              <span>Minsah</span>
            </Link>

            {/* Desktop Navigation Tabs (Hidden on mobile) — MID PILLS INSIDE LARGE PILL */}
            <nav className="hidden md:flex items-center gap-1 sm:gap-1.5" aria-label="Product Page Navigation">

              {/* 1. Shop Tab (Mid Pill inside Large Pill) */}
              <div
                className="relative"
                onMouseEnter={() => handleMouseEnter('shop')}
                onMouseLeave={handleMouseLeave}
              >
                <button
                  type="button"
                  onClick={() => toggleFlyout('shop')}
                  aria-expanded={activeFlyout === 'shop'}
                  className={`flex h-8 shrink-0 whitespace-nowrap items-center justify-center rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] leading-none transition-[background-color,color,transform] duration-150 active:scale-[0.98] touch-manipulation ${
                    isScrolled ? 'minsah-focus-inverse' : ''
                  } ${
                    activeFlyout === 'shop' ? activeBtnClass : inactiveBtnClass
                  }`}
                >
                  <span>Shop</span>
                </button>

                {/* The Shop Flyout Drawer */}
                <ProductShopDrawer
                  isOpen={activeFlyout === 'shop'}
                  onClose={() => setActiveFlyout(null)}
                  products={relatedProducts.length > 0 ? relatedProducts : undefined}
                />
              </div>

              {/* 2. Categories Tab (Mid Pill inside Large Pill) */}
              <div
                className="relative"
                onMouseEnter={() => handleMouseEnter('categories')}
                onMouseLeave={handleMouseLeave}
              >
                <button
                  type="button"
                  onClick={() => toggleFlyout('categories')}
                  aria-expanded={activeFlyout === 'categories'}
                  className={`flex h-8 shrink-0 whitespace-nowrap items-center justify-center rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] leading-none transition-[background-color,color,transform] duration-150 active:scale-[0.98] touch-manipulation ${
                    isScrolled ? 'minsah-focus-inverse' : ''
                  } ${
                    activeFlyout === 'categories' ? activeBtnClass : inactiveBtnClass
                  }`}
                >
                  <span>Categories</span>
                </button>

                {/* Categories Flyout Drawer */}
                <ProductCategoriesDrawer
                  isOpen={activeFlyout === 'categories'}
                  onClose={() => setActiveFlyout(null)}
                  categories={categories.length > 0 ? categories : undefined}
                />
              </div>

              {/* 3. Offers Tab (Mid Pill inside Large Pill) */}
              <div
                className="relative"
                onMouseEnter={() => handleMouseEnter('offers')}
                onMouseLeave={handleMouseLeave}
              >
                <button
                  type="button"
                  onClick={() => toggleFlyout('offers')}
                  aria-expanded={activeFlyout === 'offers'}
                  className={`flex h-8 shrink-0 whitespace-nowrap items-center justify-center rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] leading-none transition-[background-color,color,transform] duration-150 active:scale-[0.98] touch-manipulation ${
                    isScrolled ? 'minsah-focus-inverse' : ''
                  } ${
                    activeFlyout === 'offers' ? activeBtnClass : inactiveBtnClass
                  }`}
                >
                  <span>Offers</span>
                </button>

                {/* Offers Flyout Drawer */}
                <ProductOffersDrawer
                  isOpen={activeFlyout === 'offers'}
                  onClose={() => setActiveFlyout(null)}
                />
              </div>

            </nav>
          </div>

          {/* ================= DESKTOP SEED.COM RIGHT DUAL-PILL (LARGE > MID + SHORT PILLS) ================= */}
          <div
            className={`hidden md:flex items-center gap-1 rounded-full transition-[background-color,border-color,box-shadow] duration-200 ease-out ${
              isScrolled
                ? 'bg-[#575e5559] backdrop-blur-md border border-white/12 shadow-lg shadow-black/15 py-1 pl-1.5 pr-1'
                : 'bg-transparent border border-transparent shadow-none py-1 px-0'
            }`}
          >
            {/* Search Trigger (Short Pill / Circle — 32px visual) */}
            <Link
              href="/search"
              aria-label="Search catalog"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-95 touch-manipulation ${
                isScrolled ? 'minsah-focus-inverse' : ''
              } ${navTextColor} ${navHoverBg}`}
            >
              <Search size={15} aria-hidden="true" />
            </Link>

            {/* Seed.com Desktop Cart Button (Mid Pill — sleek 32px) */}
            <button
              type="button"
              onClick={openCartDrawer}
              aria-label={`Open shopping cart${cartCount > 0 ? `, ${cartCount} items` : ''}`}
              className={`inline-flex h-8 shrink-0 whitespace-nowrap items-center justify-center rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] leading-none tabular-nums transition-[background-color,color,transform,box-shadow] duration-150 active:scale-[0.97] shadow-xs touch-manipulation ${
                isScrolled
                  ? 'bg-[#fcfcf7] text-[#1c3a13] [@media(hover:hover)]:hover:bg-[#f0f0eb] minsah-focus-inverse'
                  : 'bg-[#1c3a13] text-[#fcfcf7] [@media(hover:hover)]:hover:bg-[#2a521d]'
              }`}
            >
              <span>Cart</span>
              {cartCount > 0 && (
                <sup className="ml-0.5 text-[10px] font-medium leading-none align-super tabular-nums">
                  &nbsp;{cartCount > 99 ? '99+' : cartCount}
                </sup>
              )}
            </button>
          </div>

          {/* ================= MOBILE SEED.COM FLOATING PILLS (Sleek 36px visual + 44px Vercel hit area) ================= */}
          <div className="flex md:hidden items-center gap-2">
            {/* Mobile Search Pill (Short Pill — 36px visual, 44px hit target) */}
            <Link
              href="/search"
              aria-label="Search catalog"
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-[background-color,color,border-color,transform] duration-180 active:scale-95 touch-manipulation before:content-[''] before:absolute before:-inset-1 ${
                isScrolled
                  ? 'bg-[#575e5559] backdrop-blur-md border border-white/12 shadow-sm text-[#fcfcf7] minsah-focus-inverse'
                  : 'bg-transparent border border-transparent text-[#1c3a13]'
              }`}
            >
              <Search size={16} aria-hidden="true" />
            </Link>

            {/* Mobile Standalone Cart Pill (Mid Pill — 36px visual, 44px hit target) */}
            <button
              type="button"
              onClick={openCartDrawer}
              aria-label={`Open shopping cart${cartCount > 0 ? `, ${cartCount} items` : ''}`}
              className={`relative inline-flex h-9 shrink-0 whitespace-nowrap items-center justify-center rounded-full px-3.5 text-[13px] font-medium tracking-[-0.01em] leading-none tabular-nums transition-[background-color,border-color,transform,box-shadow] duration-180 active:scale-[0.97] shadow-xs touch-manipulation minsah-focus-inverse before:content-[''] before:absolute before:-inset-1 ${
                isScrolled
                  ? 'bg-[#1c3a13] text-[#fcfcf7] border border-white/15 shadow-md'
                  : 'bg-[#1c3a13] text-[#fcfcf7]'
              }`}
            >
              <span>Cart</span>
              {cartCount > 0 && (
                <sup className="ml-0.5 text-[10px] font-medium leading-none align-super tabular-nums">
                  &nbsp;{cartCount > 99 ? '99+' : cartCount}
                </sup>
              )}
            </button>

            {/* Mobile Standalone Hamburger Menu Pill (Short Pill — 36px visual, 44px hit target) */}
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              aria-label="Open mobile navigation menu"
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-[background-color,color,border-color,transform] duration-180 active:scale-95 touch-manipulation before:content-[''] before:absolute before:-inset-1 ${
                isScrolled
                  ? 'bg-[#575e5559] backdrop-blur-md border border-white/12 shadow-sm text-[#fcfcf7] minsah-focus-inverse'
                  : 'bg-transparent border border-transparent text-[#1c3a13]'
              }`}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                className="shrink-0"
                aria-hidden="true"
              >
                <line x1="2.5" y1="5.5" x2="13.5" y2="5.5" />
                <line x1="2.5" y1="10.5" x2="13.5" y2="10.5" />
              </svg>
            </button>
          </div>

        </div>
      </header>

      {/* Mobile Navigation Drawer Sheet */}
      <ProductMobileNavDrawer
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        products={relatedProducts}
        categories={categories}
      />
    </>
  );
}
