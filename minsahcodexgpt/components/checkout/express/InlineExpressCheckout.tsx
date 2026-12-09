'use client';

import React from 'react';
import ExpressCheckoutEngine, {
  type ExpressProductDeliveryOffer,
  type ExpressVariantOption,
} from './ExpressCheckoutEngine';

export interface InlineExpressCheckoutProps {
  productId: string;
  productName: string;
  productImage: string;
  basePrice: number;
  sku?: string | null;
  baseWeightKg?: number | null;
  baseStock?: number | null;
  allowBackorder?: boolean;
  trackInventory?: boolean;
  variants?: ExpressVariantOption[];
  initialVariantId?: string | null;
  initialQuantity?: number;
  onQuantityChange?: (qty: number) => void;
  onVariantChange?: (variantId: string | null) => void;
  deliveryOffer?: ExpressProductDeliveryOffer | null;
}

export default function InlineExpressCheckout(props: InlineExpressCheckoutProps) {
  return (
    <div
      id="minsah-inline-express-checkout"
      className="mt-4 rounded-2xl border border-[#1c3a13]/15 bg-[#fcfcf7] p-4 shadow-[0_8px_28px_rgba(6,36,2,0.05)] sm:p-5"
    >
      <ExpressCheckoutEngine
        mode="inline"
        checkoutFlow="inline_checkout"
        productId={props.productId}
        productName={props.productName}
        productImage={props.productImage}
        basePrice={props.basePrice}
        sku={props.sku}
        baseWeightKg={props.baseWeightKg}
        baseStock={props.baseStock}
        allowBackorder={props.allowBackorder}
        trackInventory={props.trackInventory}
        variants={props.variants}
        variantsFullyLoaded
        initialVariantId={props.initialVariantId}
        initialQuantity={props.initialQuantity ?? 1}
        onQuantityChange={props.onQuantityChange}
        onVariantChange={props.onVariantChange}
        deliveryOffer={props.deliveryOffer}
        isActive
      />
    </div>
  );
}
