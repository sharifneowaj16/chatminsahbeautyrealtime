"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Gift,
  Loader2,
  ShoppingBag,
  Sparkles,
  X,
} from "lucide-react";

import { Drawer } from "@/components/ui/Drawer";
import { useCart } from "@/contexts/CartContext";
import { useCartDrawer } from "@/contexts/CartDrawerContext";
import CartItemRow from "@/features/cart/CartItemRow";
import { formatPrice } from "@/utils/currency";
import { FreeDeliveryIncentiveBanner } from "@/components/cart/FreeDeliveryIncentiveBanner";
import { OfferSlot } from "@/components/offer/OfferSlot";
import { useOfferEngine } from "@/contexts/OfferEngineContext";
import { trackViewCart } from "@/lib/tracking/ecommerce";
import { directionalPillHandlers } from "@/lib/ui/directional-pill";



export interface CartDrawerProps {
  freeDeliveryThreshold?: number;
}

export default function CartDrawer({
  freeDeliveryThreshold: propThreshold,
}: CartDrawerProps = {}) {
  const router = useRouter();
  const { isOpen, closeDrawer } = useCartDrawer();
  const {
    items,
    subtotal,
    addItem,
    updateQuantity,
    removeItem,
    cartLoading,
    promoCode,
    applyPromoCode,
    removePromoCode,
    discount,
    freeDeliveryConfig,
    freeDeliveryThreshold: contextThreshold,
    isFreeDeliveryUnlocked: isContextFreeUnlocked,
  } = useCart();

  const [busyItemIds, setBusyItemIds] = useState<string[]>([]);
  const [couponInput, setCouponInput] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);
  const [isPromoExpanded, setIsPromoExpanded] = useState(false);
  const { config: offerConfig } = useOfferEngine();
  const couponsEnabled = offerConfig?.couponsEnabled !== false;
  const availableCoupons = couponsEnabled
    ? (offerConfig?.coupons || []).filter((c) => c && c.isActive !== false)
    : [];

  const hasItems = items.length > 0;

  const lastTrackedViewCartOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      lastTrackedViewCartOpenRef.current = false;
      return;
    }
    if (hasItems && subtotal > 0 && !lastTrackedViewCartOpenRef.current) {
      lastTrackedViewCartOpenRef.current = true;
      trackViewCart(items, subtotal);
    }
  }, [isOpen, hasItems, items, subtotal]);

  // Free delivery calculations (Universal Offer Engine sync)
  const targetThreshold = propThreshold ?? freeDeliveryConfig?.nationwideThreshold ?? contextThreshold;
  const isFreeDeliveryUnlocked = Boolean(isContextFreeUnlocked || subtotal >= targetThreshold);
  const remainingForFreeDelivery = isFreeDeliveryUnlocked ? 0 : Math.max(0, targetThreshold - subtotal);

  const markBusy = async (itemId: string, action: () => Promise<boolean>) => {
    if (busyItemIds.includes(itemId)) return;
    setBusyItemIds((current) => [...current, itemId]);
    try {
      await action();
    } finally {
      setBusyItemIds((current) => current.filter((id) => id !== itemId));
    }
  };

  const handleApplyCoupon = async (codeToUse?: string) => {
    const code = codeToUse || couponInput;
    if (!code.trim() || couponLoading) return;
    setCouponLoading(true);
    try {
      const applied = await applyPromoCode(code);
      if (applied) {
        setCouponInput("");
        setIsPromoExpanded(false);
      }
    } finally {
      setCouponLoading(false);
    }
  };

  const handleCheckout = () => {
    if (!hasItems) return;
    closeDrawer();
    router.push("/checkout");
  };



  // Seed.com 100% Pixel-Perfect Sticky Footer
  const drawerFooter = hasItems ? (
    <div className="w-full px-6 pt-4 md:pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] md:pb-5 space-y-3.5 md:space-y-3">
      {/* ── Total & Pricing Breakdown ── */}
      <div>
        <div className="flex items-center justify-between">
          <span className="text-[18px] md:text-[15px] font-[350] text-[#1B361B] tracking-tight font-sans">Total</span>
          <div className="text-right">
            <span className="text-[20px] md:text-[17px] font-bold text-[#1B361B] font-price">
              {formatPrice(Math.max(0, subtotal - discount))}
            </span>
            {discount > 0 && (
              <span className="block text-[11px] md:text-[10px] font-medium text-emerald-700 font-price">
                Saved -{formatPrice(discount)}
              </span>
            )}
          </div>
        </div>
        <p className="text-xs md:text-[11px] font-[350] text-[#667085] mt-1 md:mt-0.5">
          {isFreeDeliveryUnlocked
            ? "Free delivery unlocked • Taxes included"
            : "Shipping + taxes calculated at checkout"}
        </p>
      </div>

      {/* ── Solid #1C3A13 Capsule Checkout Button (4-Dir 260ms Slide) ── */}
      <button
        type="button"
        onClick={handleCheckout}
        disabled={cartLoading || !hasItems}
        data-enter="left"
        {...directionalPillHandlers}
        className="minsah-pill-slide w-full h-[52px] md:h-[48px] px-6 font-medium text-base md:text-[15px] flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(28,58,19,0.22)] cursor-pointer tracking-tight"
      >
        {cartLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Updating...</span>
          </>
        ) : (
          <span>Checkout</span>
        )}
      </button>
    </div>
  ) : undefined;

  return (
    <Drawer
      open={isOpen}
      onClose={closeDrawer}
      side="right"
      variant="seed"
      title="Your Cart"
      closeLabel="Close cart drawer"
      footer={drawerFooter}
    >
      {hasItems ? (
        <div className="flex flex-col min-h-full pb-4 md:pb-1">
          {/* ── Seed-style Bracketed Incentive Banner 【 🏷️ Save 25% when you add another product 】 ── */}
          <div className="px-6 pt-2 pb-3 md:pt-1 md:pb-1.5">
            <FreeDeliveryIncentiveBanner
              isUnlocked={isFreeDeliveryUnlocked}
              remainingAmount={remainingForFreeDelivery}
            />
          </div>

          {/* ── Universal Offer Engine Placement: Cart Drawer ── */}
          <OfferSlot placement="cart_drawer" className="px-6 mb-3" onApplyCoupon={(code) => handleApplyCoupon(code)} />

          {/* ── Cart Items List ── */}
          <div className="px-6 divide-y divide-black/[0.06]">
            {items.map((item) => (
              <CartItemRow
                key={item.id}
                item={item}
                density="compact"
                busy={busyItemIds.includes(item.id)}
                onQuantityChange={(nextQuantity) =>
                  void markBusy(item.id, () => updateQuantity(item.id, nextQuantity))
                }
                onRemove={() => void markBusy(item.id, () => removeItem(item.id))}
              />
            ))}
          </div>



          {/* ── Seed-style "Apply Promo Code" Editorial Link ── */}
          {(couponsEnabled || (discount > 0 && promoCode)) && (
            <div className="px-6 mt-4 pt-3 border-t border-black/[0.06]">
              {discount > 0 && promoCode ? (
                <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                    <span className="font-[350] tracking-wider text-emerald-900">{promoCode}</span>
                    <span className="font-medium text-emerald-700 font-price">(-{formatPrice(discount)} OFF)</span>
                  </div>
                  <button
                    type="button"
                    onClick={removePromoCode}
                    className="flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-[8px] text-[#5A615D] [@media(hover:hover)]:hover:bg-[#FDF0F0] [@media(hover:hover)]:hover:text-[#C81E1E] transition-colors duration-150 cursor-pointer touch-manipulation"
                    aria-label="Remove coupon"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ) : couponsEnabled ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setIsPromoExpanded((prev) => !prev)}
                    className="inline-flex min-h-11 sm:min-h-8 items-center rounded-[6px] text-sm font-semibold text-[#1C3A13] underline underline-offset-4 [@media(hover:hover)]:hover:opacity-80 transition-opacity duration-150 cursor-pointer touch-manipulation"
                  >
                    Apply Promo Code
                  </button>

                  {isPromoExpanded && (
                    <div className="rounded-[8px] border border-[#E2DED8] bg-white p-3 space-y-2.5 animate-in fade-in slide-in-from-top-1 duration-200">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={couponInput}
                          onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleApplyCoupon();
                            }
                          }}
                          placeholder="Promo code (e.g. SAVE10)"
                          className="h-11 w-full rounded-[6px] border border-[#D4D4D4] bg-white px-3 text-base md:text-sm font-medium uppercase tracking-wider text-[#181C1A] placeholder:normal-case placeholder:font-normal placeholder:text-stone-400 focus:border-[#1C3A13] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!couponInput.trim() || couponLoading}
                          onClick={() => handleApplyCoupon()}
                          className="inline-flex h-11 min-h-11 shrink-0 items-center justify-center rounded-[6px] border border-[#D4D4D4] bg-white px-4 text-sm font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)] [@media(hover:hover)]:hover:border-[#1C3A13] [@media(hover:hover)]:hover:text-[#1C3A13] active:scale-[0.98] transition-[border-color,color,transform] duration-150 disabled:bg-[#F2F2F2] disabled:text-[#8F8F8F] disabled:border-[#E2DED8] disabled:shadow-none cursor-pointer touch-manipulation"
                        >
                          {couponLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Apply"}
                        </button>
                      </div>

                      {/* Quick Suggestions from Live Admin Offer Engine */}
                      {availableCoupons.length > 0 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto text-xs text-gray-500 pt-0.5 no-scrollbar">
                          <span className="text-[11px] font-medium uppercase text-[#5A615D] flex items-center gap-1 shrink-0">
                            <Gift className="h-3.5 w-3.5 text-[#1C3A13]" aria-hidden="true" /> Offers:
                          </span>
                          {availableCoupons.slice(0, 4).map((coupon) => (
                            <button
                              key={coupon.code}
                              type="button"
                              onClick={() => handleApplyCoupon(coupon.code)}
                              className="inline-flex min-h-11 sm:min-h-8 items-center rounded-full border border-dashed border-[#1C3A13]/35 bg-[#EEF4EA] px-3.5 font-semibold text-[#1C3A13] [@media(hover:hover)]:hover:bg-[#1C3A13] [@media(hover:hover)]:hover:text-white active:scale-[0.98] transition-[background-color,color,transform] duration-150 cursor-pointer shrink-0 touch-manipulation"
                            >
                              {coupon.code}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : (
        /* ── Seed-style Minimalist Empty Cart State ── */
        <div className="flex flex-col items-center justify-center py-20 px-6 text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-[#EEF4EA] flex items-center justify-center text-[#1C3A13]">
            <ShoppingBag className="w-7 h-7 stroke-[1.5]" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-lg font-semibold text-[#1C3A13]">
              Your cart is currently empty
            </h3>
            <p className="text-xs text-[#5A615D] max-w-[260px] mx-auto leading-relaxed">
              Explore our clinically-tested skincare formulas and curated daily routines.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              closeDrawer();
              router.push("/shop");
            }}
            className="inline-flex h-12 min-h-[48px] items-center justify-center rounded-[8px] bg-[#1C3A13] [@media(hover:hover)]:hover:bg-[#2A521D] active:scale-[0.98] text-white px-6 text-sm font-medium transition-[background-color,transform] duration-150 shadow-sm cursor-pointer touch-manipulation"
          >
            Shop Best Sellers →
          </button>
        </div>
      )}
    </Drawer>
  );
}
