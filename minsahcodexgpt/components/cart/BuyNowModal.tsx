'use client';

import React, { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import ExpressCheckoutEngine, {
  type ExpressProductDeliveryOffer,
  type ExpressVariantOption,
} from '@/components/checkout/express/ExpressCheckoutEngine';

export type BuyNowVariantOption = ExpressVariantOption;

export interface BuyNowModalProps {
  isOpen: boolean;
  productId: string;
  productName: string;
  productImage: string;
  basePrice: number;
  sku?: string | null;
  baseWeightKg?: number | null;
  baseStock?: number | null;
  allowBackorder?: boolean;
  trackInventory?: boolean;
  variants?: BuyNowVariantOption[];
  variantCount?: number;
  variantsFullyLoaded?: boolean;
  initialVariantId?: string | null;
  initialQuantity?: number;
  deliveryOffer?: ExpressProductDeliveryOffer | null;
  onClose: () => void;
}

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[aria-hidden="true"], [inert]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

function getVisibleFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementVisible
  );
}

export default function BuyNowModal({
  isOpen,
  productId,
  productName,
  productImage,
  basePrice,
  sku,
  baseWeightKg = null,
  baseStock = null,
  allowBackorder = false,
  trackInventory = true,
  variants,
  variantCount,
  variantsFullyLoaded = true,
  initialVariantId,
  initialQuantity = 1,
  deliveryOffer = null,
  onClose,
}: BuyNowModalProps) {
  const mounted = useSyncExternalStore(emptySubscribe, getClientSnapshot, getServerSnapshot);
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen || !mounted) return;

    const prevOverflow = document.body.style.overflow;
    const prevActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.requestAnimationFrame(() => {
      if (titleRef.current) {
        titleRef.current.focus({ preventScroll: true });
      } else {
        panelRef.current?.focus({ preventScroll: true });
      }
    });

    const onKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel) return;

      const nestedDialogs = panel.querySelectorAll<HTMLElement>('[role="dialog"]');
      const activeScope =
        nestedDialogs.length > 0 ? nestedDialogs[nestedDialogs.length - 1] : panel;

      if (event.key === 'Escape') {
        if (nestedDialogs.length > 0) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusable = getVisibleFocusable(activeScope);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey) {
        if (!active || active === first || !activeScope.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !activeScope.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.cancelAnimationFrame(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      if (prevActive && isElementVisible(prevActive)) {
        try {
          prevActive.focus({ preventScroll: true });
        } catch {}
      }
    };
  }, [isOpen, mounted]);

  if (!isOpen || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[180] flex items-end justify-center sm:items-center sm:p-6 md:p-8"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-[#062402]/55 backdrop-blur-[3px] transition-opacity"
        onClick={() => onCloseRef.current()}
        aria-hidden="true"
      />

      {/* Bottom Sheet (Mobile) / Modal Card (Desktop) */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative z-[181] flex max-h-[88dvh] w-full flex-col overflow-hidden overflow-x-hidden rounded-t-[24px] border border-[#E2DED8] bg-[#fcfcf7] shadow-2xl outline-none sm:max-h-[85dvh] sm:max-w-[520px] sm:rounded-[24px]"
      >
        {/* Mobile Handle */}
        <div className="flex w-full justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1.5 w-12 rounded-full bg-[#B5C4BB]" />
        </div>

        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E2DED8]/80 bg-[#fcfcf7] px-5 py-3">
          <div className="min-w-0">
            <h2
              id={titleId}
              ref={titleRef}
              tabIndex={-1}
              className="truncate text-[18px] font-bold leading-snug text-[#062402] outline-none"
            >
              {productName}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            aria-label="Close buy now modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#efeeeb] cursor-pointer text-[#5A615D] transition hover:bg-[#E2DED8] hover:text-[#1c3a13] touch-manipulation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Express Checkout Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain no-scrollbar px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:px-6">
          <ExpressCheckoutEngine
            mode="modal"
            checkoutFlow="buy_now_modal"
            productId={productId}
            productName={productName}
            productImage={productImage}
            basePrice={basePrice}
            sku={sku}
            baseWeightKg={baseWeightKg}
            baseStock={baseStock}
            allowBackorder={allowBackorder}
            trackInventory={trackInventory}
            variants={variants}
            variantCount={variantCount}
            variantsFullyLoaded={variantsFullyLoaded}
            initialVariantId={initialVariantId}
            initialQuantity={initialQuantity}
            deliveryOffer={deliveryOffer}
            isActive={isOpen}
            onOrderSuccess={() => onCloseRef.current()}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}
