'use client';

import Image from 'next/image';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import type { KeyboardEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Clock,
  Loader2,
  Mic,
  Plus,
  Search,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { formatPrice } from '@/utils/currency';
import { buildCatalogPath, buildCatalogSearchPath } from '@/lib/catalog-navigation';
import { trackShopSearch, trackShopSelectItem } from '@/lib/tracking/shop-events';
import { useCart } from '@/contexts/CartContext';
import { useCartDrawer } from '@/contexts/CartDrawerContext';
import { useToast } from '@/components/ui/ToastProvider';
import type { CanonicalSuggestion, ProductSuggestion } from '@/lib/search/types';

type Suggestion = CanonicalSuggestion;

type SuggestionResponse = {
  success?: boolean;
  count?: number;
  suggestions?: Suggestion[];
  fallback?: {
    applied?: boolean;
    message?: string;
  };
};

type QuickCategory = {
  id: string;
  label: string;
  href: string;
};

export interface HomeSearchProps {
  showTrendingChips?: boolean;
  className?: string;
  isMobileFullScreen?: boolean;
  onCloseMobile?: () => void;
  autoFocus?: boolean;
  variant?: 'default' | 'compact';
}

// Module-level caches shared across Desktop / Tablet / Mobile header instances
const searchMemoryCache = new Map<string, { suggestions: Suggestion[]; fallbackMessage: string }>();
let trendingSuggestionsCache: Suggestion[] | null = null;
let trendingSuggestionsPromise: Promise<Suggestion[]> | null = null;
let quickCategoriesCache: QuickCategory[] | null = null;
let quickCategoriesPromise: Promise<QuickCategory[]> | null = null;

const RECENT_SEARCHES_KEY = 'minsah_recent_searches';
const FALLBACK_TRENDING_CHIPS = ['Sunscreen', 'Serum', 'Lip Tint', 'Cleanser', 'Moisturizer', 'Toner'];
const FALLBACK_CATEGORIES: QuickCategory[] = [
  { id: 'skincare', label: 'Skincare', href: '/shop?category=Skincare' },
  { id: 'makeup', label: 'Makeup', href: '/shop?category=Makeup' },
  { id: 'sunscreen', label: 'Sunscreen', href: '/shop?category=Sunscreen' },
  { id: 'serum', label: 'Serums', href: '/shop?category=Serum' },
];

function getSuggestionText(suggestion: Suggestion): string {
  return suggestion.type === 'product' ? suggestion.productName || suggestion.text : suggestion.text;
}

function getSuggestionHref(suggestion: Suggestion): string {
  if (suggestion.type === 'product' && suggestion.slug) return `/products/${suggestion.slug}`;
  return buildCatalogSearchPath(suggestion.text);
}

function highlightMatch(text: string, query: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const lowerTarget = trimmed.toLowerCase();
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === lowerTarget ? (
          <mark
            key={i}
            className="rounded bg-[#D4F6A2]/60 px-0.5 font-extrabold text-[#062402]"
          >
            {part}
          </mark>
        ) : (
          part
        )
      )}
    </>
  );
}

function reportSearchClick(params: {
  query: string;
  productId: string;
  productName: string;
  position: number;
  resultCount: number;
  category?: string;
  price?: number;
}) {
  if (typeof window === 'undefined' || !params.query.trim()) return;
  try {
    void fetch('/api/search/clicks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        query: params.query.trim(),
        productId: params.productId,
        productName: params.productName,
        position: Math.max(1, params.position),
        resultCount: Math.max(1, params.resultCount),
        category: params.category,
        price: params.price,
      }),
    }).catch(() => {});
  } catch {}
}

function UrlQuerySync({ onQueryChange }: { onQueryChange: (q: string) => void }) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const urlQ = pathname?.startsWith('/shop') ? searchParams?.get('q') || '' : '';

  useEffect(() => {
    onQueryChange(urlQ);
  }, [urlQ, onQueryChange]);

  return null;
}

function SearchRowsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-2" aria-label="Loading search suggestions" aria-busy="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="flex items-center gap-3 rounded-xl border border-stone-100 bg-white p-2.5 animate-pulse"
        >
          <div className="h-11 w-11 shrink-0 rounded-lg bg-stone-200/80" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-3/4 rounded bg-stone-200/80" />
            <div className="h-2.5 w-1/3 rounded bg-stone-200/60" />
          </div>
          <div className="h-7 w-16 shrink-0 rounded-full bg-stone-200/70" />
        </div>
      ))}
    </div>
  );
}

export default function HomeSearch({
  showTrendingChips = false,
  className = '',
  isMobileFullScreen = false,
  onCloseMobile,
  autoFocus = false,
  variant = 'default',
}: HomeSearchProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { addItem } = useCart();
  const { openDrawer: openCartDrawer } = useCartDrawer();
  const { pushToast } = useToast();

  const inputId = useId();
  const listboxId = `${inputId}-suggestions`;
  const [mounted, setMounted] = useState(false);
  const [isMac, setIsMac] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [trendingSuggestions, setTrendingSuggestions] = useState<Suggestion[]>(
    () => trendingSuggestionsCache ?? []
  );
  const [quickCategories, setQuickCategories] = useState<QuickCategory[]>(
    () => quickCategoriesCache ?? FALLBACK_CATEGORIES
  );
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [addingProductId, setAddingProductId] = useState<string | null>(null);

  const searchRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastRequestedQueryRef = useRef('');
  const touchStartYRef = useRef<number | null>(null);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties | null>(null);

  useEffect(() => {
    setMounted(true);
    if (typeof navigator !== 'undefined') {
      setIsMac(/Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent));
    }
  }, []);

  // Sync with /shop?q= changes
  const handleUrlQuerySync = useCallback((urlQ: string) => {
    setSearchQuery((prev) => (prev === urlQ ? prev : urlQ));
  }, []);

  // Load recent searches
  useEffect(() => {
    try {
      const saved = localStorage.getItem(RECENT_SEARCHES_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setRecentSearches(parsed.slice(0, 6));
      }
    } catch {}
  }, []);

  const addRecentSearch = useCallback((term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setRecentSearches((prev) => {
      const next = [trimmed, ...prev.filter((item) => item.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const removeRecentSearch = useCallback((termToRemove: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== termToRemove);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {}
  }, []);

  // Immediate synchronous focus on mount (iOS Safari friendly)
  useLayoutEffect(() => {
    if (autoFocus || isMobileFullScreen) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [autoFocus, isMobileFullScreen, mounted]);

  // Lock body scroll ONLY while mobile full-screen search is open
  useEffect(() => {
    if (!isMobileFullScreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isMobileFullScreen]);

  const normalizedQuery = searchQuery.trim();

  const productSuggestions = useMemo(() => {
    if (normalizedQuery.length < 2) return [];
    return suggestions.filter((item): item is ProductSuggestion => item.type === 'product').slice(0, 8);
  }, [normalizedQuery.length, suggestions]);

  const querySuggestions = useMemo(() => {
    if (normalizedQuery.length < 2) return [];
    return suggestions.filter((item) => item.type !== 'product').slice(0, 5);
  }, [normalizedQuery.length, suggestions]);

  const trendingProducts = useMemo(
    () => trendingSuggestions.filter((item): item is ProductSuggestion => item.type === 'product').slice(0, 4),
    [trendingSuggestions]
  );

  const dynamicTrendingChips = useMemo(() => {
    const terms = trendingSuggestions
      .filter((item) => item.type !== 'product')
      .map((item) => item.text)
      .filter(Boolean);
    return [...new Set([...terms, ...FALLBACK_TRENDING_CHIPS])].slice(0, 6);
  }, [trendingSuggestions]);

  // Keyboard-navigable list matches ONLY the visible product items (plus "See all results")
  const navigableProducts = normalizedQuery.length >= 2 ? productSuggestions : trendingProducts;
  const hasFooterSearchRow = normalizedQuery.length >= 2;
  const totalNavigableCount = navigableProducts.length + (hasFooterSearchRow ? 1 : 0);

  const hasSuggestionsPanel =
    showSuggestions &&
    (normalizedQuery.length >= 2 ||
      trendingSuggestions.length > 0 ||
      recentSearches.length > 0 ||
      isLoading);

  const navigateToSearch = useCallback(
    (query?: string) => {
      const q = (query ?? searchQuery).trim();
      if (!q) return;

      trackShopSearch(q, isMobileFullScreen ? 'mobile_header_search' : 'desktop_header_search');
      addRecentSearch(q);
      setShowSuggestions(false);
      setActiveIndex(-1);
      onCloseMobile?.();
      router.push(buildCatalogSearchPath(q));
    },
    [searchQuery, router, addRecentSearch, onCloseMobile, isMobileFullScreen]
  );

  const selectProduct = useCallback(
    (prod: ProductSuggestion, position: number) => {
      const label = getSuggestionText(prod);
      trackShopSelectItem(
        {
          id: prod.productId,
          name: label,
          slug: prod.slug,
          brand: prod.brand || '',
          brandSlug: '',
          price: prod.price,
          image: prod.image || '',
          images: prod.image ? [prod.image] : [],
          sku: prod.sku || prod.productId,
          stock: prod.stock ?? (prod.inStock === false ? 0 : 1),
          category: prod.category || '',
          categorySlug: '',
          rating: prod.rating ?? 0,
          reviewCount: prod.reviewCount ?? 0,
          description: '',
          shortDescription: '',
          isNew: false,
          isBestSeller: false,
          isExclusive: false,
          isTrending: false,
          skinConcerns: [],
          tags: [],
          isVegan: false,
          isCrueltyFree: false,
          isOrganic: false,
          isHalalCertified: false,
          isBSTIApproved: false,
          isImported: false,
          hasVariants: Boolean(prod.hasVariants),
          freeShippingEligible: false,
          isCODAvailable: true,
          isSameDayDelivery: false,
          deliveryDays: 2,
          isEMIAvailable: false,
          views: 0,
          salesCount: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        position,
        normalizedQuery.length >= 2 ? 'Search Autocomplete' : 'Popular Search Products'
      );
      if (normalizedQuery.length >= 2) {
        reportSearchClick({
          query: normalizedQuery,
          productId: prod.productId,
          productName: label,
          position,
          resultCount: Math.max(1, productSuggestions.length),
          category: prod.category,
          price: prod.price,
        });
      }
      addRecentSearch(label);
      setShowSuggestions(false);
      setActiveIndex(-1);
      onCloseMobile?.();
      router.push(getSuggestionHref(prod));
    },
    [router, addRecentSearch, onCloseMobile, normalizedQuery, productSuggestions.length]
  );

  const handleQuickAdd = useCallback(
    (e: React.MouseEvent, prod: ProductSuggestion, position: number) => {
      e.stopPropagation();
      const isOutOfStock = prod.inStock === false || (prod.stock !== undefined && prod.stock <= 0);
      if (isOutOfStock) return;

      const hasMultipleVariants = Boolean(
        (prod.variants && prod.variants.length > 1) ||
          (prod.hasVariants && (!prod.variants || prod.variants.length !== 1))
      );

      if (hasMultipleVariants) {
        selectProduct(prod, position);
        return;
      }

      const singleVar = prod.variants?.length === 1 ? prod.variants[0] : null;
      if (singleVar && singleVar.stock <= 0) return;

      setAddingProductId(prod.productId);
      const baseSku = prod.sku || prod.productId;

      if (singleVar) {
        addItem({
          id: `${prod.productId}-${singleVar.id}`,
          productId: prod.productId,
          variantId: singleVar.id,
          name: `${prod.productName || prod.text} (${singleVar.name})`,
          variantName: singleVar.name,
          price: singleVar.price || prod.price,
          quantity: 1,
          image: singleVar.image || prod.image || '/images/placeholder.png',
          sku: singleVar.sku || baseSku,
          productSku: baseSku,
          variantSku: singleVar.sku || null,
        });
      } else {
        addItem({
          id: prod.productId,
          productId: prod.productId,
          name: prod.productName || prod.text,
          price: prod.price,
          quantity: 1,
          image: prod.image || '/images/placeholder.png',
          sku: baseSku,
          productSku: baseSku,
        });
      }

      pushToast({
        title: 'Added to Bag',
        description: prod.productName || prod.text,
        tone: 'success',
        duration: 2200,
      });

      if (isMobileFullScreen) {
        onCloseMobile?.();
      } else {
        setShowSuggestions(false);
      }
      openCartDrawer();

      setTimeout(() => setAddingProductId(null), 900);
    },
    [addItem, isMobileFullScreen, onCloseMobile, openCartDrawer, pushToast, selectProduct]
  );

  const clearSearch = useCallback(() => {
    setSearchQuery('');
    setSuggestions([]);
    setActiveIndex(-1);
    if (pathname?.startsWith('/shop') && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.has('q')) {
        params.delete('q');
        params.delete('page');
        router.push(buildCatalogPath(params), { scroll: false });
      }
    }
  }, [pathname, router]);

  // Voice Search (Bangladesh/English friendly with toggle + clear error feedback)
  const voiceRecognitionRef = useRef<any>(null);

  const startVoiceSearch = useCallback(() => {
    if (typeof window === 'undefined') return;

    if (voiceRecognitionRef.current) {
      try {
        voiceRecognitionRef.current.stop();
      } catch {}
      voiceRecognitionRef.current = null;
      setIsListening(false);
      return;
    }

    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).SpeechRecognition ||
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any }).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      pushToast({
        title: 'Voice search unavailable',
        description: 'Please type your search or use Chrome/Edge for voice input.',
        tone: 'info',
        duration: 2500,
      });
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      voiceRecognitionRef.current = recognition;
      recognition.lang = 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => setIsListening(true);
      recognition.onerror = (event: any) => {
        voiceRecognitionRef.current = null;
        setIsListening(false);
        const code = String(event?.error || '');
        if (code === 'aborted') return;
        const message =
          code === 'not-allowed' || code === 'service-not-allowed'
            ? 'Microphone permission blocked. Please allow microphone access in browser settings.'
            : code === 'audio-capture'
              ? 'No microphone detected on this device.'
              : code === 'no-speech'
                ? 'No voice detected. Tap the mic and speak clearly.'
                : code === 'network'
                  ? 'Voice service needs an active internet connection.'
                  : 'Could not start voice search. Please try again.';
        pushToast({
          title: 'Voice search',
          description: message,
          tone: 'info',
          duration: 3000,
        });
      };
      recognition.onend = () => {
        voiceRecognitionRef.current = null;
        setIsListening(false);
      };
      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setSearchQuery(transcript);
          navigateToSearch(transcript);
        }
      };
      recognition.start();
    } catch {
      voiceRecognitionRef.current = null;
      setIsListening(false);
    }
  }, [navigateToSearch, pushToast]);

  // Keyboard Navigation (strictly aligned with visible rendered rows)
  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (totalNavigableCount === 0) return;
      setShowSuggestions(true);
      setActiveIndex((prev) => (prev + 1 >= totalNavigableCount ? 0 : prev + 1));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (totalNavigableCount === 0) return;
      setShowSuggestions(true);
      setActiveIndex((prev) => (prev - 1 < 0 ? totalNavigableCount - 1 : prev - 1));
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      if (activeIndex >= 0 && activeIndex < navigableProducts.length) {
        selectProduct(navigableProducts[activeIndex], activeIndex + 1);
        return;
      }
      if (normalizedQuery) {
        navigateToSearch(normalizedQuery);
      }
      return;
    }

    if (event.key === 'Escape') {
      setShowSuggestions(false);
      setActiveIndex(-1);
      onCloseMobile?.();
    }
  };

  // Close desktop dropdown on outside click
  useEffect(() => {
    if (isMobileFullScreen) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        searchRef.current &&
        !searchRef.current.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        setShowSuggestions(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isMobileFullScreen]);

  // Position desktop panel without firing on internal panel scrolls
  useEffect(() => {
    if (!hasSuggestionsPanel || isMobileFullScreen) {
      setPanelStyle(null);
      return;
    }

    const place = () => {
      const anchor = searchRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(620, window.innerWidth - 24);
      const left = Math.min(
        Math.max(12, rect.left + rect.width / 2 - width / 2),
        window.innerWidth - width - 12
      );
      setPanelStyle({
        position: 'fixed',
        top: Math.round(rect.bottom + 8),
        left: Math.round(left),
        width,
        zIndex: 180,
      });
    };

    place();
    window.addEventListener('resize', place);
    let ticking = false;
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) {
        return;
      }
      if (!ticking) {
        window.requestAnimationFrame(() => {
          place();
          ticking = false;
        });
        ticking = true;
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [hasSuggestionsPanel, isMobileFullScreen, searchQuery]);

  // Fetch trending suggestions once globally
  useEffect(() => {
    if (trendingSuggestionsCache) {
      setTrendingSuggestions(trendingSuggestionsCache);
      return;
    }
    let active = true;
    if (!trendingSuggestionsPromise) {
      trendingSuggestionsPromise = fetch('/api/search/suggestions?q=&limit=8')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: SuggestionResponse | null) => {
          const list = Array.isArray(data?.suggestions) ? data.suggestions : [];
          trendingSuggestionsCache = list;
          return list;
        })
        .catch(() => [])
        .finally(() => {
          trendingSuggestionsPromise = null;
        });
    }
    void trendingSuggestionsPromise.then((list) => {
      if (active && list.length > 0) setTrendingSuggestions(list);
    });
    return () => {
      active = false;
    };
  }, []);

  // Fetch live top categories once globally
  useEffect(() => {
    if (quickCategoriesCache) {
      setQuickCategories(quickCategoriesCache);
      return;
    }
    let active = true;
    if (!quickCategoriesPromise) {
      quickCategoriesPromise = fetch('/api/categories?activeOnly=true')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const list = Array.isArray(data?.categories) ? data.categories : [];
          const mapped: QuickCategory[] = list.slice(0, 6).map((c: any) => ({
            id: String(c.id || c.slug || c.name),
            label: String(c.name),
            href: c.href || `/shop?category=${encodeURIComponent(c.name)}`,
          }));
          if (mapped.length > 0) quickCategoriesCache = mapped;
          return mapped;
        })
        .catch(() => [])
        .finally(() => {
          quickCategoriesPromise = null;
        });
    }
    void quickCategoriesPromise.then((list) => {
      if (active && list.length > 0) setQuickCategories(list);
    });
    return () => {
      active = false;
    };
  }, []);

  // Debounced live autocomplete with 0ms in-memory hit
  useEffect(() => {
    setActiveIndex(-1);
    if (normalizedQuery.length < 2) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    const cached = searchMemoryCache.get(normalizedQuery);
    if (cached) {
      setSuggestions(cached.suggestions);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const controller = new AbortController();
    lastRequestedQueryRef.current = normalizedQuery;

    const timer = setTimeout(() => {
      fetch(`/api/search/suggestions?q=${encodeURIComponent(normalizedQuery)}&limit=8`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: SuggestionResponse | null) => {
          if (lastRequestedQueryRef.current !== normalizedQuery) return;
          const resultList = Array.isArray(data?.suggestions) ? data.suggestions : [];
          const fallbackMsg = data?.fallback?.applied ? data.fallback.message || '' : '';
          if (searchMemoryCache.size >= 100) {
            const oldestKey = searchMemoryCache.keys().next().value;
            if (oldestKey !== undefined) searchMemoryCache.delete(oldestKey);
          }
          searchMemoryCache.set(normalizedQuery, { suggestions: resultList, fallbackMessage: fallbackMsg });
          setSuggestions(resultList);
        })
        .catch(() => {
          if (lastRequestedQueryRef.current === normalizedQuery) setSuggestions([]);
        })
        .finally(() => {
          if (lastRequestedQueryRef.current === normalizedQuery) setIsLoading(false);
        });
    }, 150);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [normalizedQuery]);

  const renderCompactProductRow = (
    prod: ProductSuggestion,
    idx: number,
    isActive: boolean,
    mobile: boolean
  ) => {
    const isAdding = addingProductId === prod.productId;
    const isOutOfStock = prod.inStock === false || (prod.stock !== undefined && prod.stock <= 0);
    const hasMultiVariants = Boolean(
      (prod.variants && prod.variants.length > 1) ||
        (prod.hasVariants && (!prod.variants || prod.variants.length !== 1))
    );
    const hasCompare = Boolean(prod.compareAtPrice && prod.compareAtPrice > prod.price);

    return (
      <div
        key={prod.productId}
        id={!mobile ? `${listboxId}-option-${idx}` : undefined}
        role="option"
        aria-selected={isActive}
        onClick={() => selectProduct(prod, idx + 1)}
        className={`group flex items-center gap-2.5 rounded-xl border transition-all cursor-pointer ${
          mobile ? 'p-2 bg-white border-stone-200/80 active:scale-[0.99]' : 'p-2.5'
        } ${
          isActive
            ? 'bg-[#EEF6F0] border-[#1c3a13]/60 ring-2 ring-[#1c3a13]/15 shadow-xs'
            : !mobile
              ? 'bg-white border-stone-200/80 hover:border-[#1c3a13]/40 hover:bg-[#F7FAF7]'
              : ''
        }`}
      >
        {/* Thumbnail */}
        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-200/70 bg-[#F6F8F5] p-0.5">
          <Image
            src={prod.image || '/images/placeholder.png'}
            alt={prod.productName || prod.text}
            width={44}
            height={44}
            className="h-full w-full object-contain"
          />
        </div>

        {/* Name + Brand + Price */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[#062402] leading-snug">
            {normalizedQuery.length >= 2
              ? highlightMatch(prod.productName || prod.text, normalizedQuery)
              : prod.productName || prod.text}
          </p>
          <div className="mt-0.5 flex items-center gap-2 flex-wrap">
            <span className="text-xs font-price font-extrabold text-[#1c3a13]">
              {formatPrice(prod.price)}
            </span>
            {hasCompare && prod.compareAtPrice && (
              <span className="text-[11px] font-price text-stone-400 line-through">
                {formatPrice(prod.compareAtPrice)}
              </span>
            )}
            {prod.brand && (
              <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                {prod.brand}
              </span>
            )}
            {prod.rating && prod.rating > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-amber-600">
                ★ {prod.rating.toFixed(1)}
              </span>
            ) : null}
          </div>
        </div>

        {/* Single Clean Action Pill */}
        <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
          {isOutOfStock ? (
            <span className="inline-flex h-7 items-center rounded-full bg-stone-100 px-2.5 text-[10.5px] font-semibold text-stone-400">
              Sold Out
            </span>
          ) : hasMultiVariants ? (
            <button
              type="button"
              onClick={() => selectProduct(prod, idx + 1)}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-[#1c3a13]/25 bg-[#EAF7D8]/70 px-3 text-[11px] font-bold text-[#062402] hover:bg-[#1c3a13] hover:text-white active:scale-95 transition"
              aria-label={`Choose option for ${prod.productName || prod.text}`}
            >
              <span>Options</span>
              <ChevronRight size={12} />
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => handleQuickAdd(e, prod, idx + 1)}
              className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-bold text-white shadow-2xs active:scale-95 transition ${
                isAdding ? 'bg-emerald-600' : 'bg-[#062402] hover:bg-[#1c3a13]'
              }`}
              aria-label={`Add ${prod.productName || prod.text} to bag`}
            >
              {isAdding ? <Check size={12} strokeWidth={2.5} /> : <Plus size={12} strokeWidth={2.5} />}
              <span>{isAdding ? 'Added' : 'Add'}</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  // ============================================================================
  // 1. MOBILE FULL-SCREEN NATIVE SEARCH VIEW (Swipe-down dismiss + Fast Focus)
  // ============================================================================
  if (isMobileFullScreen) {
    if (!mounted || typeof document === 'undefined') return null;

    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search Minsah Beauty catalog"
        className="fixed inset-0 z-[200] flex h-[100dvh] w-full flex-col overflow-hidden bg-[#FAF9F6] text-slate-900 animate-in fade-in duration-150"
      >
        <Suspense fallback={null}>
          <UrlQuerySync onQueryChange={handleUrlQuerySync} />
        </Suspense>

        {/* Top Bar with real swipe-down dismiss gesture */}
        <div
          onTouchStart={(e) => {
            touchStartYRef.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchEnd={(e) => {
            if (touchStartYRef.current === null) return;
            const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
            if (endY - touchStartYRef.current > 48) {
              onCloseMobile?.();
            }
            touchStartYRef.current = null;
          }}
          className="shrink-0 bg-[#062402] pt-[env(safe-area-inset-top,0px)] border-b border-[#D4F6A2]/20 shadow-md"
        >
          <div className="mx-auto mt-2 mb-1 h-1 w-10 rounded-full bg-white/35" aria-hidden="true" />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (normalizedQuery) navigateToSearch(normalizedQuery);
            }}
            className="flex items-center gap-2 px-3 pb-2.5 pt-1"
          >
            <button
              type="button"
              onClick={onCloseMobile}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/12 text-white active:scale-95 transition"
              aria-label="Close search"
            >
              <ArrowLeft size={19} />
            </button>

            <div className="flex h-11 flex-1 items-center rounded-full bg-white px-3.5 shadow-xs focus-within:ring-2 focus-within:ring-[#D4F6A2]">
              <Search size={16} className="mr-2 shrink-0 text-[#062402]" />
              <input
                ref={inputRef}
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Search skincare, makeup, brands..."
                className="w-full bg-transparent text-[16px] font-medium text-[#181C1A] placeholder:text-stone-400 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    clearSearch();
                    inputRef.current?.focus();
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-stone-400 hover:text-stone-700"
                  aria-label="Clear search text"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={startVoiceSearch}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition active:scale-95 ${
                isListening
                  ? 'border-[#D4F6A2] bg-[#D4F6A2] text-[#062402] animate-pulse'
                  : 'border-[#D4F6A2]/30 bg-white/12 text-[#D4F6A2]'
              }`}
              aria-label="Voice search"
            >
              <Mic size={17} />
            </button>
          </form>

          {isListening && (
            <div className="bg-[#D4F6A2] px-4 py-1.5 text-center text-xs font-bold text-[#062402]">
              Listening… speak product or brand name
            </div>
          )}
        </div>

        {/* Scrollable Body (Compact 4-5 items visible above keyboard) */}
        <div className="ios-scrollbar flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-3.5 space-y-4">
          {normalizedQuery.length < 2 ? (
            <div className="space-y-4">
              {recentSearches.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#062402]">
                    <span className="flex items-center gap-1.5">
                      <Clock size={12} /> Recent
                    </span>
                    <button
                      type="button"
                      onClick={clearRecentSearches}
                      className="text-[11px] font-semibold text-stone-500 hover:text-rose-600"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {recentSearches.map((term) => (
                      <div
                        key={term}
                        className="inline-flex items-center rounded-full border border-stone-200 bg-white pl-3 pr-1.5 py-1 text-xs font-semibold text-[#062402] shadow-2xs"
                      >
                        <button
                          type="button"
                          onClick={() => navigateToSearch(term)}
                          className="pr-1.5 text-left"
                        >
                          {term}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRecentSearch(term)}
                          aria-label={`Remove ${term}`}
                          className="flex h-5 w-5 items-center justify-center rounded-full text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#062402]">
                  <TrendingUp size={12} /> Popular Searches
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {dynamicTrendingChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => navigateToSearch(chip)}
                      className="rounded-full border border-[#1c3a13]/20 bg-[#EAF7D8]/75 px-3 py-1.5 text-xs font-bold text-[#062402] active:scale-95 transition"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>

              {trendingProducts.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#062402]">
                    Popular Products
                  </p>
                  <div className="space-y-2">
                    {trendingProducts.map((prod, idx) =>
                      renderCompactProductRow(prod, idx, false, true)
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {querySuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {querySuggestions.map((qItem) => (
                    <button
                      key={`${qItem.type}-${qItem.text}`}
                      type="button"
                      onClick={() => navigateToSearch(qItem.text)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#1c3a13]/20 bg-white px-3 py-1 text-xs font-semibold text-[#062402] active:scale-95"
                    >
                      <Sparkles size={11} className="text-[#4b6723]" />
                      <span>{qItem.text}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#062402]">
                <span>Matching Products ({productSuggestions.length})</span>
                {isLoading && <Loader2 size={14} className="animate-spin text-[#062402]" />}
              </div>

              {isLoading && productSuggestions.length === 0 ? (
                <SearchRowsSkeleton count={4} />
              ) : productSuggestions.length > 0 ? (
                <div className="space-y-2">
                  {productSuggestions.map((prod, idx) =>
                    renderCompactProductRow(prod, idx, false, true)
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-stone-200 bg-white p-5 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    No instant match for &ldquo;{normalizedQuery}&rdquo;
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    Tap below to search the full catalog.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Bottom CTA */}
        {normalizedQuery.length >= 2 && (
          <div className="shrink-0 border-t border-stone-200 bg-white p-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-lg">
            <button
              type="button"
              onClick={() => navigateToSearch()}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#062402] py-3 px-4 text-sm font-bold text-[#D4F6A2] shadow-md active:scale-[0.99] transition"
            >
              <span>See all results for &ldquo;{normalizedQuery}&rdquo;</span>
              <ArrowRight size={16} />
            </button>
          </div>
        )}
      </div>,
      document.body
    );
  }

  // ============================================================================
  // 2. DESKTOP & TABLET UNIFIED SEARCH BAR + COMMAND PALETTE OVERLAY
  // ============================================================================
  return (
    <div
      ref={searchRef}
      className={`relative w-full ${variant === 'compact' ? 'max-w-full' : 'max-w-[560px]'} ${className}`}
    >
      <Suspense fallback={null}>
        <UrlQuerySync onQueryChange={handleUrlQuerySync} />
      </Suspense>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (normalizedQuery) navigateToSearch(normalizedQuery);
        }}
        className="search-shell"
      >
        <button
          type="submit"
          onClick={(e) => {
            if (!normalizedQuery) {
              e.preventDefault();
              inputRef.current?.focus();
              setShowSuggestions(true);
            }
          }}
          className="search-icon-btn"
          aria-label="Search"
        >
          {isLoading ? <Loader2 size={15} className="animate-spin text-[#D4F6A2]" /> : <Search size={16} />}
        </button>

        <input
          ref={inputRef}
          id={inputId}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          value={searchQuery}
          onChange={(event) => {
            setSearchQuery(event.target.value);
            setShowSuggestions(true);
          }}
          onKeyDown={handleInputKeyDown}
          onFocus={() => setShowSuggestions(true)}
          placeholder="Search skincare, makeup, brands..."
          aria-label="Search products"
          role="combobox"
          aria-expanded={hasSuggestionsPanel}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
          className="search-input [&::-webkit-search-cancel-button]:hidden"
        />

        {searchQuery && (
          <button
            type="button"
            onClick={() => {
              clearSearch();
              inputRef.current?.focus();
            }}
            className="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white/60 transition hover:bg-white/10 hover:text-white active:scale-95"
            aria-label="Clear search"
          >
            <X size={14} />
          </button>
        )}

        {!searchQuery && (
          <button
            type="button"
            onClick={() => {
              inputRef.current?.focus();
              setShowSuggestions(true);
            }}
            className="shortcut hidden lg:inline-flex cursor-pointer select-none"
            aria-label={isMac ? 'Focus search (Command K)' : 'Focus search (Control K)'}
            title={isMac ? 'Press ⌘K to search' : 'Press Ctrl+K to search'}
          >
            {isMac ? '⌘K' : 'Ctrl K'}
          </button>
        )}

        <button
          type="button"
          onClick={startVoiceSearch}
          className={`voice-btn ${
            isListening ? '!bg-[#D4F6A2] !text-[#062402] ring-2 ring-[#D4F6A2] animate-pulse' : ''
          }`}
          aria-label="Voice search"
          title={isListening ? 'Listening…' : 'Voice search'}
        >
          <Mic size={15} />
        </button>
      </form>

      {showTrendingChips && (
        <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1 no-scrollbar" aria-label="Trending searches">
          {dynamicTrendingChips.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => navigateToSearch(chip)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-semibold text-white/80 hover:bg-white/[0.15] hover:text-white transition"
            >
              <TrendingUp size={12} aria-hidden="true" /> {chip}
            </button>
          ))}
        </div>
      )}

      {/* Desktop Split / Results Portal */}
      {hasSuggestionsPanel && panelStyle && mounted
        ? createPortal(
            <div
              ref={panelRef}
              className="search-desktop-split overflow-hidden rounded-2xl border border-[#1c3a13]/20 bg-white text-slate-900 animate-in fade-in zoom-in-95 duration-150"
              style={panelStyle}
              role="presentation"
            >
              <div className="flex items-center justify-between border-b border-stone-200/80 bg-[#F4F8F2] px-4 py-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#1c3a13]">
                  {isListening
                    ? 'Listening…'
                    : normalizedQuery.length >= 2
                      ? `Matching Products (${productSuggestions.length})`
                      : 'Quick Search'}
                </span>
                <div className="flex items-center gap-2.5 text-[10.5px] font-mono text-stone-500">
                  <span className="hidden sm:inline">↑↓ Move • ↵ Open • Esc</span>
                  {isLoading && <Loader2 size={13} className="animate-spin text-[#1c3a13]" />}
                </div>
              </div>

              {normalizedQuery.length >= 2 ? (
                <div className="ios-scrollbar max-h-[62vh] overflow-y-auto p-3 space-y-2.5">
                  {querySuggestions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
                      {querySuggestions.map((qItem) => (
                        <button
                          key={`${qItem.type}-${qItem.text}`}
                          type="button"
                          onClick={() => navigateToSearch(qItem.text)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#1c3a13]/20 bg-[#F4F8F2] px-2.5 py-1 text-[11px] font-semibold text-[#1c3a13] hover:bg-[#1c3a13] hover:text-white transition"
                        >
                          <Sparkles size={11} />
                          <span>{qItem.text}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2" role="listbox" id={listboxId}>
                    {isLoading && productSuggestions.length === 0 ? (
                      <SearchRowsSkeleton count={4} />
                    ) : productSuggestions.length > 0 ? (
                      <div className="space-y-1.5">
                        {productSuggestions.map((prod, idx) =>
                          renderCompactProductRow(prod, idx, activeIndex === idx, false)
                        )}
                      </div>
                    ) : (
                      <div className="py-6 text-center text-xs text-stone-500">
                        <p className="font-semibold text-slate-800">
                          No instant match for &ldquo;{normalizedQuery}&rdquo;
                        </p>
                        <p className="mt-1 text-[11px]">Press Enter to search the full store.</p>
                      </div>
                    )}

                    <button
                      id={`${listboxId}-option-${productSuggestions.length}`}
                      role="option"
                      aria-selected={activeIndex === productSuggestions.length}
                      type="button"
                      onClick={() => navigateToSearch()}
                      className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-xs font-bold transition ${
                        activeIndex === productSuggestions.length
                          ? 'bg-[#1c3a13] text-[#D4F6A2] ring-2 ring-[#D4F6A2]'
                          : 'bg-[#062402] text-[#D4F6A2] hover:bg-[#153410]'
                      }`}
                    >
                      <span>See all results for &ldquo;{normalizedQuery}&rdquo;</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="ios-scrollbar grid max-h-[60vh] grid-cols-1 divide-y divide-stone-200/80 overflow-y-auto md:grid-cols-12 md:divide-x md:divide-y-0">
                  {/* Left: Recent + Popular + Live Categories */}
                  <div className="space-y-4 bg-[#FAFBF9] p-3.5 md:col-span-5">
                    {recentSearches.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#1c3a13]">
                          <span className="flex items-center gap-1">
                            <Clock size={12} /> Recent
                          </span>
                          <button
                            type="button"
                            onClick={clearRecentSearches}
                            className="text-[10.5px] font-semibold text-stone-500 hover:text-rose-600"
                          >
                            Clear
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {recentSearches.map((term) => (
                            <div
                              key={term}
                              className="inline-flex items-center rounded-full border border-stone-200 bg-white pl-2.5 pr-1 py-0.5 text-xs font-medium text-[#062402]"
                            >
                              <button
                                type="button"
                                onClick={() => navigateToSearch(term)}
                                className="pr-1 hover:underline"
                              >
                                {term}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeRecentSearch(term)}
                                aria-label={`Remove ${term}`}
                                className="flex h-4 w-4 items-center justify-center rounded-full text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                              >
                                <X size={10} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1">
                      <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#1c3a13]">
                        <TrendingUp size={12} /> Popular Searches
                      </p>
                      {dynamicTrendingChips.slice(0, 5).map((chip, idx) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => navigateToSearch(chip)}
                          className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-medium text-slate-800 hover:bg-white hover:text-[#1c3a13] transition"
                        >
                          <span className="flex items-center gap-2">
                            <span className="rounded bg-[#EAF7D8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#1c3a13]">
                              {idx + 1}
                            </span>
                            <span>{chip}</span>
                          </span>
                          <ArrowRight size={12} className="text-stone-400" />
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1.5 border-t border-stone-200/70 pt-2.5">
                      <p className="text-[10.5px] font-bold uppercase tracking-wider text-stone-500">
                        Categories
                      </p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {quickCategories.slice(0, 4).map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => {
                              setShowSuggestions(false);
                              router.push(cat.href);
                            }}
                            className="truncate rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-left text-[11px] font-semibold text-[#1c3a13] hover:bg-[#1c3a13] hover:text-white transition"
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right: Popular Products */}
                  <div className="space-y-2 bg-white p-3.5 md:col-span-7">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#1c3a13]">
                      Popular Products
                    </p>
                    {trendingProducts.length > 0 ? (
                      <div className="space-y-1.5" role="listbox" id={listboxId}>
                        {trendingProducts.map((prod, idx) =>
                          renderCompactProductRow(prod, idx, activeIndex === idx, false)
                        )}
                      </div>
                    ) : (
                      <div className="py-6 text-center text-xs text-stone-500">
                        Start typing a product name, shade, or brand.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
