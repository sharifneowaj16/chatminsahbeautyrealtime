'use client';

import type { Product } from '@/types/product';
import { canRunClientTracking } from '@/lib/tracking/client-traffic-filter';
import { dispatchGa4EventOrdered } from '@/lib/tracking/ga4-ready-queue';
import { capturePostHogEvent } from '@/lib/tracking/posthog-client';
import { recordSearchDebugEntry } from '@/lib/search/debug-store';
import { buildMetaBrowserEvent } from '@/lib/meta/browser/payload';
import { buildMetaCommerceBrowserEvent } from '@/lib/meta/browser/commerce';
import { dispatchMetaBrowserEvent } from '@/lib/meta/browser/client';


type ShopEventName =
  | 'view_item_list'
  | 'select_item'
  | 'search'
  | 'filter_open'
  | 'sort_open'
  | 'filter_apply'
  | 'sort_apply'
  | 'add_to_cart'
  | 'buy_now_click'
  | 'wishlist_add'
  | 'empty_result'
  | 'clear_filter'
  | 'page_change';

type ShopItemPayload = {
  item_id: string;
  product_id?: string;
  item_name: string;
  brand?: string;
  category?: string;
  item_brand?: string;
  item_category?: string;
  price: number;
  discount?: number;
  position?: number;
  index?: number;
  list_name?: string;
  item_list_id?: string;
  item_list_name?: string;
  availability?: string;
  item_variant?: string;
  variant_id?: string;
};

export type ShopAnalyticsFilters = {
  q?: string;
  category?: string;
  brand?: string;
  minPrice?: string;
  maxPrice?: string;
  sort?: string;
  page?: number;
  inStock?: boolean;
  rating?: string;
};

const PUBLIC_SORT_VALUES = new Set([
  'featured',
  'best-selling',
  'newest',
  'price-low-high',
  'price-high-low',
  'highest-rated',
  'biggest-discount',
]);

function buildEventId(eventName: ShopEventName): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  return `${eventName}_${Date.now()}_${randomPart}`;
}

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function cleanFilters(filters?: ShopAnalyticsFilters): ShopAnalyticsFilters | undefined {
  if (!filters) return undefined;
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== undefined && value !== null && value !== '')
  ) as ShopAnalyticsFilters;
}

function ensurePublicSort(sortValue: string | null | undefined) {
  if (!sortValue) return 'cleared';
  return PUBLIC_SORT_VALUES.has(sortValue) ? sortValue : 'featured';
}

function toListId(listName: string): string {
  return listName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'shop_product_grid';
}

export function buildShopItem(product: Product, index?: number, listName = 'Shop Product Grid'): ShopItemPayload {
  const zeroBasedIndex = typeof index === 'number' && Number.isFinite(index) ? Math.max(0, Math.trunc(index) - 1) : undefined;
  const canonicalSku = typeof product.sku === 'string' && product.sku.trim() ? product.sku.trim() : undefined;
  return {
    // Align with canonical SKU used by PDP view_item, Cart, Checkout & Server MP purchase for unified GA4 funnels
    item_id: canonicalSku || product.id,
    product_id: product.id,
    item_name: product.name,
    brand: product.brand || undefined,
    category: product.category || undefined,
    item_brand: product.brand || undefined,
    item_category: product.category || undefined,
    price: toNumber(product.price),
    discount: product.discount || undefined,
    position: index,
    index: zeroBasedIndex,
    list_name: listName,
    item_list_id: toListId(listName),
    item_list_name: listName,
    availability: product.stock > 0 ? 'in_stock' : 'out_of_stock',
  };
}

const ECOMMERCE_CURRENCY_EVENTS = new Set<ShopEventName>([
  'view_item_list',
  'select_item',
  'add_to_cart',
  'buy_now_click',
  'wishlist_add',
]);

function dispatchMetaShopSearch(searchTerm: string, category?: string) {
  if (typeof window === 'undefined' || !canRunClientTracking() || !searchTerm) return;
  try {
    const metaEvent = buildMetaBrowserEvent({
      eventName: 'Search',
      payload: {
        search_string: searchTerm,
        ...(category ? { content_category: category } : {}),
      },
    });
    void dispatchMetaBrowserEvent(metaEvent);
  } catch {
    // Analytics must never block shopping UX.
  }
}

function dispatchMetaShopWishlist(product: Product) {
  if (typeof window === 'undefined' || !canRunClientTracking() || !product.id) return;
  try {
    const price = toNumber(product.price);
    const metaEvent = buildMetaCommerceBrowserEvent({
      eventName: 'AddToWishlist',
      items: [
        {
          productId: product.id,
          productSku: product.sku,
          sku: product.sku,
          quantity: 1,
          price,
        },
      ],
      value: price > 0 ? price : undefined,
      currency: 'BDT',
      extra: {
        content_name: product.name,
        content_category: product.category || undefined,
      },
    });
    void dispatchMetaBrowserEvent(metaEvent);
  } catch {
    // Analytics must never block shopping UX.
  }
}

function dispatchPostHogShopEvent(eventName: ShopEventName, payload: Record<string, unknown>) {
  switch (eventName) {
    case 'search':
      capturePostHogEvent('products_searched', {
        query: payload.search_term,
        source: payload.source,
        suggestion_type: payload.suggestion_type,
        position: payload.position,
        ...(typeof payload.result_count === 'number' ? { result_count: payload.result_count } : {}),
        ...(payload.page !== undefined ? { page: payload.page } : {}),
        ...(payload.filters ? { filters: payload.filters } : {}),
      });
      break;
    case 'view_item_list': {
      const filtersObj =
        payload.filters && typeof payload.filters === 'object'
          ? (payload.filters as ShopAnalyticsFilters)
          : undefined;
      const productCount = Array.isArray(payload.items) ? payload.items.length : 0;
      const resultCount =
        typeof payload.total_products === 'number' && Number.isFinite(payload.total_products)
          ? payload.total_products
          : productCount;
      capturePostHogEvent('product_list_viewed', {
        list_id: payload.item_list_id || toListId(String(payload.item_list_name || 'shop_product_grid')),
        list_name: payload.item_list_name,
        page: payload.page,
        product_count: productCount,
        result_count: resultCount,
        ...(filtersObj?.q ? { query: filtersObj.q } : {}),
        filters: payload.filters,
      });
      break;
    }
    case 'select_item': {
      const first = Array.isArray(payload.items) ? (payload.items[0] as ShopItemPayload | undefined) : undefined;
      capturePostHogEvent('product_clicked', {
        product_id: first?.product_id || first?.item_id,
        item_sku: first?.item_id,
        product_name: first?.item_name,
        name: first?.item_name,
        brand: first?.item_brand,
        category: first?.item_category,
        price: first?.price,
        position: first?.position,
        list_name: payload.item_list_name,
      });
      break;
    }
    case 'filter_apply':
      capturePostHogEvent('product_list_filtered', {
        filter_name: payload.filter_name,
        filter_value: payload.filter_value,
        total_products: payload.total_products,
      });
      break;
    case 'empty_result':
      capturePostHogEvent('search_no_results', {
        query: payload.search_term,
        result_count: typeof payload.total_products === 'number' ? payload.total_products : 0,
        total_products: payload.total_products,
        filters: payload.filters,
      });
      break;
    case 'buy_now_click': {
      const first = Array.isArray(payload.items) ? (payload.items[0] as ShopItemPayload | undefined) : undefined;
      const value = toNumber(payload.value ?? first?.price, 0);
      capturePostHogEvent('buy_now_clicked', {
        product_id: first?.product_id || first?.item_id,
        item_sku: first?.item_id,
        product_name: first?.item_name,
        brand: first?.item_brand,
        category: first?.item_category,
        ...(value > 0 ? { value, currency: String(payload.currency || 'BDT') } : {}),
        position: first?.position,
        list_name: payload.item_list_name,
        intent_only: true,
      });
      break;
    }
    case 'wishlist_add': {
      const first = Array.isArray(payload.items) ? (payload.items[0] as ShopItemPayload | undefined) : undefined;
      const value = toNumber(payload.value ?? first?.price, 0);
      capturePostHogEvent('product_added_to_wishlist', {
        product_id: first?.product_id || first?.item_id,
        item_sku: first?.item_id,
        product_name: first?.item_name,
        brand: first?.item_brand,
        category: first?.item_category,
        ...(value > 0 ? { value, currency: String(payload.currency || 'BDT') } : {}),
        position: first?.position,
        list_name: payload.item_list_name,
      });
      break;
    }
    default:
      break;
  }
}

function pushShopEvent(eventName: ShopEventName, payload: Record<string, unknown> = {}) {
  if (typeof window === 'undefined') return;

  const event_id = buildEventId(eventName);
  const includeCurrency = ECOMMERCE_CURRENCY_EVENTS.has(eventName) && payload.value !== undefined;
  const enrichedPayload: Record<string, unknown> = {
    ...payload,
    event_id,
    ...(includeCurrency ? { currency: payload.currency || 'BDT' } : {}),
  };

  const trackingAllowed = canRunClientTracking();
  const ga4Enabled =
    trackingAllowed &&
    (window as Window & { __mbGa4Enabled?: boolean }).__mbGa4Enabled !== false;
  const ga4Ready =
    ga4Enabled &&
    typeof window.gtag === 'function' &&
    (window as Window & { __mbGa4InitReady?: boolean }).__mbGa4InitReady === true;

  // Namespace dataLayer push when GA4 direct gtag is active to prevent GTM + gtag double-counting
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({
    event: ga4Enabled ? `mb_shop_${eventName}` : eventName,
    ...enrichedPayload,
  });

  // Note: CartContext.addItem already emits canonical GA4 + Meta + PostHog add_to_cart, so skip duplicate gtag here
  if (ga4Enabled && eventName !== 'add_to_cart') {
    const gtagPayload: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(enrichedPayload)) {
      if (k === 'filters' || k === 'list_name' || k === 'search_string' || v === undefined || v === null) continue;
      if (k === 'items' && Array.isArray(v)) {
        gtagPayload.items = v.map((raw) => {
          const it = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
          const out: Record<string, unknown> = {};
          for (const [ik, iv] of Object.entries(it)) {
            if (['brand', 'category', 'list_name', 'position', 'availability', 'variant_id', 'product_id'].includes(ik) || iv === undefined || iv === null) continue;
            out[ik] = typeof iv === 'string' ? iv.slice(0, 100) : iv;
          }
          if (!out.item_variant && typeof it.variant_id === 'string' && it.variant_id) {
            out.item_variant = it.variant_id.slice(0, 100);
          }
          return out;
        });
      } else if (typeof v === 'string') {
        gtagPayload[k] = v.slice(0, 100);
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        gtagPayload[k] = v;
      }
    }
    const gaEventName = eventName === 'wishlist_add' ? 'add_to_wishlist' : eventName;
    dispatchGa4EventOrdered(gaEventName, gtagPayload);
  }

  if (canRunClientTracking()) {
    dispatchPostHogShopEvent(eventName, enrichedPayload);
  }

  if (['search', 'view_item_list', 'select_item', 'filter_apply', 'empty_result'].includes(eventName)) {
    recordSearchDebugEntry({
      kind: 'ANALYTICS',
      query: String(enrichedPayload.search_term || enrichedPayload.filter_name || enrichedPayload.item_list_name || eventName),
      status: `${eventName} (${ga4Ready ? 'GA4:ON' : 'GA4:OFF'})`,
      health: canRunClientTracking() ? 'ok' : 'warn',
      source: 'GA4+PostHog',
      detail: canRunClientTracking() ? 'Captured to dataLayer/gtag + PostHog' : 'Client tracking blocked (staff/consent)',
    });
  }

  const body = JSON.stringify({
    event: eventName,
    data: enrichedPayload,
    timestamp: Date.now(),
  });

  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/tracking/events', new Blob([body], { type: 'application/json' }));
      return;
    }
  } catch {
    // Fall through to fetch.
  }

  fetch('/api/tracking/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {
    // Analytics must never block shopping UX.
  });
}

export function trackShopViewItemList(
  products: Product[],
  listName = 'Shop Product Grid',
  filters?: ShopAnalyticsFilters,
  totalProducts?: number
) {
  if (!products.length) return;

  const items = products.slice(0, 20).map((product, index) => buildShopItem(product, index + 1, listName));
  pushShopEvent('view_item_list', {
    item_list_id: toListId(listName),
    item_list_name: listName,
    list_name: listName,
    filters: cleanFilters(filters),
    page: filters?.page,
    ...(typeof totalProducts === 'number' && Number.isFinite(totalProducts) ? { total_products: totalProducts } : {}),
    items,
    value: items.reduce((sum, item) => sum + toNumber(item.price), 0),
  });
}

export function trackShopSelectItem(
  product: Product,
  index?: number,
  listName = 'Shop Product Grid',
  filters?: ShopAnalyticsFilters
) {
  pushShopEvent('select_item', {
    item_list_id: toListId(listName),
    item_list_name: listName,
    list_name: listName,
    filters: cleanFilters(filters),
    items: [buildShopItem(product, index, listName)],
  });
}

export function trackShopSearch(
  searchTerm: string,
  source = 'shop_search_bar',
  meta?: { resultCount?: number; filters?: ShopAnalyticsFilters; page?: number }
) {
  const trimmed = searchTerm.trim();
  if (!trimmed) return;

  const cleanedFilters = cleanFilters(meta?.filters);
  pushShopEvent('search', {
    search_term: trimmed,
    search_string: trimmed,
    source,
    ...(typeof meta?.resultCount === 'number' && Number.isFinite(meta.resultCount)
      ? { result_count: meta.resultCount }
      : {}),
    ...(typeof meta?.page === 'number' && Number.isFinite(meta.page) ? { page: meta.page } : {}),
    ...(cleanedFilters && Object.keys(cleanedFilters).length > 0 ? { filters: cleanedFilters } : {}),
  });
  dispatchMetaShopSearch(trimmed, cleanedFilters?.category);
}

export function trackShopSuggestionClick(searchTerm: string, suggestionType: string, position: number) {
  const trimmed = searchTerm.trim();
  if (!trimmed) return;

  pushShopEvent('search', {
    search_term: trimmed,
    search_string: trimmed,
    source: 'shop_search_suggestion',
    suggestion_type: suggestionType,
    position,
  });
  dispatchMetaShopSearch(trimmed);
}

export function trackShopFilterOpen(source = 'mobile_sticky_bar') {
  pushShopEvent('filter_open', { source });
}

export function trackShopSortOpen(source = 'mobile_sticky_sort') {
  pushShopEvent('sort_open', { source });
}

export function trackShopFilterApply(
  filterName: string,
  filterValue: string | null,
  totalProducts?: number,
  filters?: ShopAnalyticsFilters
) {
  pushShopEvent('filter_apply', {
    filter_name: filterName,
    filter_value: filterValue || 'cleared',
    total_products: totalProducts,
    filters: cleanFilters(filters),
  });
}

export function trackShopClearFilter(filterName = 'all', totalProducts?: number, filters?: ShopAnalyticsFilters) {
  pushShopEvent('clear_filter', {
    filter_name: filterName,
    total_products: totalProducts,
    filters: cleanFilters(filters),
  });
}

export function trackShopSortApply(sortValue: string | null, totalProducts?: number, filters?: ShopAnalyticsFilters) {
  pushShopEvent('sort_apply', {
    sort_value: ensurePublicSort(sortValue),
    total_products: totalProducts,
    filters: cleanFilters(filters),
  });
}

export function trackShopPageChange(page: number, totalProducts?: number, filters?: ShopAnalyticsFilters) {
  pushShopEvent('page_change', {
    page,
    total_products: totalProducts,
    filters: cleanFilters(filters),
  });
}

export function trackShopAddToCart(
  product: Product,
  quantity = 1,
  index?: number,
  listName = 'Shop Product Grid',
  filters?: ShopAnalyticsFilters,
  variantId?: string | null
) {
  const item = buildShopItem(product, index, listName);
  pushShopEvent('add_to_cart', {
    item_list_name: listName,
    list_name: listName,
    filters: cleanFilters(filters),
    value: toNumber(product.price) * Math.max(1, quantity),
    items: [{ ...item, quantity: Math.max(1, quantity), item_variant: variantId || undefined, variant_id: variantId || undefined }],
  });
}

export function trackShopBuyNowClick(product: Product, index?: number, listName = 'Shop Product Grid') {
  // Intent-only event. Do not map this to Purchase/Lead conversion.
  pushShopEvent('buy_now_click', {
    item_list_name: listName,
    list_name: listName,
    intent_only: true,
    value: toNumber(product.price),
    items: [buildShopItem(product, index, listName)],
  });
}

export function trackShopWishlistAdd(product: Product, index?: number, listName = 'Shop Product Grid') {
  pushShopEvent('wishlist_add', {
    item_list_name: listName,
    list_name: listName,
    items: [buildShopItem(product, index, listName)],
  });
  dispatchMetaShopWishlist(product);
}

export function trackShopEmptyResult(query: string, totalProducts: number, filters?: ShopAnalyticsFilters) {
  pushShopEvent('empty_result', {
    search_term: query || undefined,
    total_products: totalProducts,
    filters: cleanFilters(filters),
  });
}
