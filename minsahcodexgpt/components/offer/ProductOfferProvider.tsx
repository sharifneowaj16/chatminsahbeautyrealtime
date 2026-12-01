'use client';

import React, {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'next/navigation';
import type { ProductOfferSnapshot } from '@/lib/commerce/product-offer';
import type { ProductRatingSnapshot } from '@/lib/commerce/product-rating';
import { resolveActiveOffer, resolveInitialVariantSelection } from './offer-context-logic';

export interface ProductOfferContextValue {
  product: Record<string, any>;
  variants: any[];
  selectedVariantId: string | null;
  setSelectedVariantId: (id: string | null) => void;
  selectedVariant: any | null;
  offer: ProductOfferSnapshot;
  productOffer: ProductOfferSnapshot;
  rating?: ProductRatingSnapshot | any | null;
  quantity: number;
  setQuantity: (qty: number) => void;
  whatsappNumber?: string | null;
}

const ProductOfferContext = createContext<ProductOfferContextValue | null>(null);

export interface ProductOfferProviderProps {
  product: Record<string, any>;
  productOffer?: ProductOfferSnapshot;
  rating?: ProductRatingSnapshot | any | null;
  initialVariantId?: string | null;
  whatsappNumber?: string | null;
  children: React.ReactNode;
}

function VariantUrlParamSync({
  onUrlVariantParam,
}: {
  onUrlVariantParam: (param: string | null) => void;
}) {
  const searchParams = useSearchParams();
  const urlParam = searchParams?.get('variant') ?? null;

  useEffect(() => {
    onUrlVariantParam(urlParam);
  }, [urlParam, onUrlVariantParam]);

  return null;
}

export function ProductOfferProvider({
  product,
  productOffer,
  rating,
  initialVariantId,
  whatsappNumber = null,
  children,
}: ProductOfferProviderProps) {
  const variants = useMemo(
    () => (Array.isArray(product?.variants) ? product.variants : []),
    [product?.variants]
  );

  const resolvedProductOffer = useMemo(() => {
    return productOffer || product.offer;
  }, [productOffer, product.offer]);

  const initialSelection = useMemo(() => {
    return resolveInitialVariantSelection({
      variants,
      urlVariantParam: initialVariantId ?? null,
    });
  }, [variants, initialVariantId]);

  const [selectedVariantId, setSelectedVariantIdState] = useState<string | null>(initialSelection);
  const [quantity, setQuantityState] = useState<number>(1);
  const lastSeenUrlParamRef = useRef<string | null>(initialVariantId ?? null);

  // Only sync from Next.js searchParams when the URL query parameter genuinely changes
  // (prevents snap-back to the initial ad ?variant= after the user selects a new variant)
  const handleUrlVariantParam = useCallback(
    (urlParam: string | null) => {
      if (urlParam === lastSeenUrlParamRef.current) return;
      lastSeenUrlParamRef.current = urlParam;
      if (!urlParam) return;
      const match = variants.find((v) => v.id === urlParam || v.sku === urlParam);
      if (match) {
        setSelectedVariantIdState(match.id);
      }
    },
    [variants]
  );

  const setSelectedVariantId = useCallback((id: string | null) => {
    setSelectedVariantIdState(id);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (id) {
        url.searchParams.set('variant', id);
      } else {
        url.searchParams.delete('variant');
      }
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const selectedVariant = useMemo(() => {
    if (!selectedVariantId) return null;
    return variants.find((v) => v.id === selectedVariantId) || null;
  }, [variants, selectedVariantId]);

  const activeOffer = useMemo(() => {
    return resolveActiveOffer({
      productOffer: resolvedProductOffer,
      variants,
      selectedVariantId,
    });
  }, [resolvedProductOffer, variants, selectedVariantId]);

  const maxPurchasableQty =
    activeOffer && activeOffer.availableQuantity > 0 ? activeOffer.availableQuantity : null;

  const setQuantity = useCallback(
    (nextQty: number) => {
      const safe = Math.max(1, Math.floor(Number.isFinite(nextQty) ? nextQty : 1));
      setQuantityState(maxPurchasableQty ? Math.min(safe, maxPurchasableQty) : safe);
    },
    [maxPurchasableQty]
  );

  // Clamp quantity whenever switching to a lower-stock variant
  useEffect(() => {
    if (maxPurchasableQty && quantity > maxPurchasableQty) {
      setQuantityState(maxPurchasableQty);
    }
  }, [maxPurchasableQty, quantity]);

  const value = useMemo<ProductOfferContextValue>(
    () => ({
      product,
      variants,
      selectedVariantId,
      setSelectedVariantId,
      selectedVariant,
      offer: activeOffer,
      productOffer: resolvedProductOffer,
      rating,
      quantity,
      setQuantity,
      whatsappNumber,
    }),
    [
      product,
      variants,
      selectedVariantId,
      setSelectedVariantId,
      selectedVariant,
      activeOffer,
      resolvedProductOffer,
      rating,
      quantity,
      setQuantity,
      whatsappNumber,
    ]
  );

  return (
    <ProductOfferContext.Provider value={value}>
      <Suspense fallback={null}>
        <VariantUrlParamSync onUrlVariantParam={handleUrlVariantParam} />
      </Suspense>
      {children}
    </ProductOfferContext.Provider>
  );
}

export function useOptionalProductOfferContext(): ProductOfferContextValue | null {
  return useContext(ProductOfferContext);
}

export function useProductOfferContext(): ProductOfferContextValue {
  const context = useContext(ProductOfferContext);
  if (!context) {
    throw new Error('useProductOfferContext must be used within a ProductOfferProvider');
  }
  return context;
}
