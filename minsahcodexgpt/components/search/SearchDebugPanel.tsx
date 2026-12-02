'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  clearSearchDebugEntries,
  isSearchDebugEnabled,
  readSearchDebugEntries,
  recordSearchDebugEntry,
  SEARCH_DEBUG_EVENT,
  SEARCH_DEBUG_SYNC_EVENT,
  setSearchDebugEnabled,
  type SearchDebugEntry,
  type SearchDebugHealth,
} from '@/lib/search/debug-store';
import { MB_DEBUG_CONFIG_EVENT } from '@/lib/tracking/debug-config';

const POS_STORAGE_KEY = 'mb_search_debug_pos_v1';
const MIN_STORAGE_KEY = 'mb_search_debug_min_v1';

type StepStatus = 'idle' | 'ok' | 'warn' | 'err';

const PROOF_STEPS = [
  { key: 'es', label: 'ES' },
  { key: 'cache', label: 'CACHE' },
  { key: 'sugg', label: 'SUGG' },
  { key: 'var', label: 'SKU/VAR' },
  { key: 'click', label: 'CTR' },
  { key: 'track', label: 'GA/PH' },
] as const;

function detectPlatformLabel(): string {
  if (typeof navigator === 'undefined') return 'Unknown';
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isInApp = /FBAN|FBAV|Instagram|Line|TikTok/i.test(ua);
  const browser = /CriOS|Chrome/i.test(ua)
    ? 'Chrome'
    : /Safari/i.test(ua)
      ? 'Safari'
      : 'Browser';
  const os = isIOS ? 'iOS' : isAndroid ? 'Android' : 'Desktop';
  return os + ' / ' + browser + (isInApp ? ' (In-App)' : '');
}

async function copyTextReliable(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for iOS Safari / In-App browsers
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '0';
      ta.style.opacity = '0';
      ta.style.fontSize = '16px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export default function SearchDebugPanel() {
  const pathname = usePathname();
  const [active, setActive] = useState(false);
  const [minimized, setMinimized] = useState(true);
  const [logs, setLogs] = useState<SearchDebugEntry[]>([]);
  const [runningProof, setRunningProof] = useState(false);
  const [lastProofSummary, setLastProofSummary] = useState<Record<string, unknown> | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'fallback'>('idle');
  const [rawReportText, setRawReportText] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 8, y: 104 });

  const posRef = useRef<{ x: number; y: number }>({ x: 8, y: 104 });
  const minRef = useRef<boolean>(true);
  const prevPathRef = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const rawFetchRef = useRef<typeof fetch | null>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({
    active: false,
    moved: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    origX: 8,
    origY: 104,
  });

  const clampPos = useCallback((x: number, y: number, isMin: boolean) => {
    if (typeof window === 'undefined') return { x, y };
    const vw = window.visualViewport?.width || window.innerWidth;
    const vh = window.visualViewport?.height || window.innerHeight;
    const elW = panelRef.current?.offsetWidth || (isMin ? 120 : Math.min(vw - 16, 350));
    const elH = panelRef.current?.offsetHeight || (isMin ? 30 : 280);
    const maxX = Math.max(6, vw - elW - 6);
    const maxY = Math.max(6, vh - elH - 6);
    return {
      x: Math.min(Math.max(6, Math.round(x)), maxX),
      y: Math.min(Math.max(6, Math.round(y)), maxY),
    };
  }, []);

  const updatePos = useCallback((next: { x: number; y: number }, persist = false) => {
    posRef.current = next;
    setPos(next);
    if (persist) {
      try { localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(next)); } catch {}
      try { sessionStorage.setItem(POS_STORAGE_KEY, JSON.stringify(next)); } catch {}
    }
  }, []);

  const setMinWithPersist = useCallback((nextMin: boolean) => {
    minRef.current = nextMin;
    setMinimized(nextMin);
    try { sessionStorage.setItem(MIN_STORAGE_KEY, nextMin ? '1' : '0'); } catch {}
  }, []);

  const syncFromStore = useCallback(() => {
    const enabled = isSearchDebugEnabled();
    setActive(enabled);
    if (!enabled) return;
    setLogs(readSearchDebugEntries());
  }, []);

  useEffect(() => {
    window.addEventListener(MB_DEBUG_CONFIG_EVENT, syncFromStore);
    return () => window.removeEventListener(MB_DEBUG_CONFIG_EVENT, syncFromStore);
  }, [syncFromStore]);

  useEffect(() => {
    syncFromStore();
    const currentPath = pathname || '';
    if (
      prevPathRef.current !== currentPath &&
      currentPath === '/checkout' &&
      !minRef.current
    ) {
      setMinWithPersist(true);
    }
    prevPathRef.current = currentPath;
  }, [pathname, syncFromStore, setMinWithPersist]);

  useEffect(() => {
    if (!active) return;
    try {
      const savedMin = sessionStorage.getItem(MIN_STORAGE_KEY);
      if (savedMin === '0' && pathname !== '/checkout') {
        minRef.current = false;
        setMinimized(false);
      }
    } catch {}
    try {
      const savedPos = localStorage.getItem(POS_STORAGE_KEY) || sessionStorage.getItem(POS_STORAGE_KEY);
      if (savedPos) {
        const p = JSON.parse(savedPos);
        if (typeof p?.x === 'number' && typeof p?.y === 'number') {
          updatePos(clampPos(p.x, p.y, minRef.current), false);
        }
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const raf = window.requestAnimationFrame(() => {
      updatePos(clampPos(posRef.current.x, posRef.current.y, minimized), false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [active, minimized, copyState, pathname, clampPos, updatePos]);

  // Lightweight live fetch observer ONLY when Search Debug is enabled
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;

    const origFetch = window.fetch.bind(window);
    rawFetchRef.current = origFetch;

    const wrappedFetch: typeof fetch = async (input, init) => {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;

      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(rawUrl, window.location.origin);
      } catch {
        parsedUrl = null;
      }

      const isSearchApi =
        parsedUrl &&
        parsedUrl.origin === window.location.origin &&
        parsedUrl.pathname.startsWith('/api/search');

      if (!isSearchApi || !parsedUrl) {
        return origFetch(input, init);
      }

      const startedAt = performance.now();
      try {
        const res = await origFetch(input, init);
        const durationMs = Math.round(performance.now() - startedAt);
        const searchSource = res.headers.get('X-Search-Source') || undefined;
        const searchCache = res.headers.get('X-Search-Cache') || undefined;
        const pathName = parsedUrl.pathname;

        const cloned = res.clone();
        void cloned
          .json()
          .then((data: any) => {
            if (pathName === '/api/search/suggestions') {
              const list = Array.isArray(data?.suggestions) ? data.suggestions : [];
              const products = list.filter((s: any) => s?.type === 'product');
              const withSku = products.filter((p: any) => Boolean(p?.sku)).length;
              const withVariants = products.filter((p: any) => Boolean(p?.hasVariants)).length;
              const q = parsedUrl.searchParams.get('q') || '(trending)';
              const health: SearchDebugHealth = !res.ok ? 'err' : list.length > 0 ? 'ok' : 'warn';
              recordSearchDebugEntry({
                kind: 'SUGGEST',
                query: q,
                status: `${res.status} ${res.ok ? 'OK' : 'ERR'}`,
                health,
                source: data?.source || searchSource,
                cache: searchCache || 'NONE',
                durationMs,
                returned: list.length,
                withSku,
                withVariants,
                detail: `prods=${products.length} chips=${list.length - products.length}`,
              });
            } else if (pathName === '/api/search') {
              const prods = Array.isArray(data?.products) ? data.products : [];
              const withSku = prods.filter((p: any) => Boolean(p?.sku)).length;
              const withVariants = prods.filter((p: any) => Boolean(p?.hasVariants)).length;
              const src = searchSource || data?.source || 'unknown';
              const isFallback = src === 'database_fallback' || res.headers.get('X-Elasticsearch-Fallback') === 'true';
              const q = parsedUrl.searchParams.get('q') || '(browse)';
              const page = parsedUrl.searchParams.get('page') || '1';
              const health: SearchDebugHealth = !res.ok ? 'err' : isFallback ? 'warn' : 'ok';
              recordSearchDebugEntry({
                kind: 'SEARCH',
                query: `${q} [p${page}]`,
                status: `${res.status} ${res.ok ? 'OK' : 'ERR'}`,
                health,
                source: src,
                cache: searchCache || (isFallback ? 'FALLBACK' : 'NONE'),
                durationMs,
                total: Number(data?.total ?? 0),
                returned: prods.length,
                withSku,
                withVariants,
                detail: data?.spellSuggestion
                  ? `didYouMean="${data.spellSuggestion}"`
                  : data?.fallback?.strategy
                    ? `fallback=${data.fallback.strategy}`
                    : `facets(cat=${data?.facets?.categories?.length ?? 0},brand=${data?.facets?.brands?.length ?? 0})`,
              });
            } else if (pathName === '/api/search/clicks') {
              const method = (init?.method || 'GET').toUpperCase();
              if (method === 'POST') {
                recordSearchDebugEntry({
                  kind: 'CLICK',
                  query: data?.data?.query || '(click)',
                  status: `${res.status} ${data?.deduped ? 'DEDUPED' : res.ok ? 'OK' : 'ERR'}`,
                  health: res.ok ? 'ok' : 'err',
                  durationMs,
                  detail: `productId=${data?.data?.productId || '?'} pos=${data?.data?.position ?? '?'}`,
                });
              }
            } else if (pathName === '/api/search/trending') {
              recordSearchDebugEntry({
                kind: 'TRENDING',
                query: '(trending-api)',
                status: `${res.status} ${res.ok ? 'OK' : 'ERR'}`,
                health: res.ok ? 'ok' : 'err',
                source: data?.source,
                durationMs,
                returned: (data?.trendingQueries?.length ?? 0) + (data?.trendingProducts?.length ?? 0),
                detail: `queries=${data?.trendingQueries?.length ?? 0} prods=${data?.trendingProducts?.length ?? 0}`,
              });
            }
          })
          .catch(() => {});

        return res;
      } catch (err) {
        recordSearchDebugEntry({
          kind: 'SEARCH',
          query: parsedUrl.searchParams.get('q') || parsedUrl.pathname,
          status: 'NET_ERR',
          health: 'err',
          durationMs: Math.round(performance.now() - startedAt),
          detail: err instanceof Error ? err.message : 'Network error',
        });
        throw err;
      }
    };

    window.fetch = wrappedFetch;

    const onEvent = () => setLogs(readSearchDebugEntries());
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<SearchDebugEntry[]>).detail;
      setLogs(Array.isArray(detail) ? detail : readSearchDebugEntries());
    };
    const onResize = () => {
      updatePos(clampPos(posRef.current.x, posRef.current.y, minRef.current), false);
    };

    window.addEventListener(SEARCH_DEBUG_EVENT, onEvent);
    window.addEventListener(SEARCH_DEBUG_SYNC_EVENT, onSync);
    window.addEventListener('pageshow', syncFromStore);
    window.addEventListener('storage', syncFromStore);
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);

    return () => {
      if (window.fetch === wrappedFetch) {
        window.fetch = origFetch;
      }
      rawFetchRef.current = null;
      window.removeEventListener(SEARCH_DEBUG_EVENT, onEvent);
      window.removeEventListener(SEARCH_DEBUG_SYNC_EVENT, onSync);
      window.removeEventListener('pageshow', syncFromStore);
      window.removeEventListener('storage', syncFromStore);
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, [active, clampPos, syncFromStore, updatePos]);

  const beginDrag = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement)?.closest('button, textarea, input, a')) return;

    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: posRef.current.x,
      origY: posRef.current.y,
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!dragRef.current.active) return;
      if (dragRef.current.pointerId !== null && ev.pointerId !== dragRef.current.pointerId) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) dragRef.current.moved = true;
      if (dragRef.current.moved) {
        ev.preventDefault();
        updatePos(clampPos(dragRef.current.origX + dx, dragRef.current.origY + dy, minRef.current), false);
      }
    };

    const onPointerEnd = (ev: PointerEvent) => {
      if (!dragRef.current.active) return;
      if (dragRef.current.pointerId !== null && ev.pointerId !== dragRef.current.pointerId) return;
      dragRef.current.active = false;
      dragRef.current.pointerId = null;
      if (dragRef.current.moved) {
        updatePos(clampPos(posRef.current.x, posRef.current.y, minRef.current), true);
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
  };

  // Compute 6-step Search Proof Status
  const stepStatus = useMemo(() => {
    const searchLogs = logs.filter((l) => l.kind === 'SEARCH' || l.kind === 'HEALTH');
    const suggLogs = logs.filter((l) => l.kind === 'SUGGEST');
    const clickLogs = logs.filter((l) => l.kind === 'CLICK');
    const trackLogs = logs.filter((l) => l.kind === 'ANALYTICS');

    const esStatus: StepStatus = searchLogs.some((l) => l.source === 'elasticsearch' || l.source === 'redis-cache' || (l.kind === 'HEALTH' && l.health === 'ok'))
      ? 'ok'
      : searchLogs.some((l) => l.source === 'database_fallback')
        ? 'warn'
        : searchLogs.length > 0
          ? 'err'
          : 'idle';

    const cacheStatus: StepStatus = logs.some((l) => l.cache === 'HIT-REDIS' || l.cache === 'HIT-L1' || l.cache === 'HIT-L2')
      ? 'ok'
      : logs.some((l) => l.cache === 'MISS-ES')
        ? 'warn'
        : 'idle';

    const suggStatus: StepStatus = suggLogs.some((l) => l.health === 'ok')
      ? 'ok'
      : suggLogs.length > 0
        ? 'warn'
        : 'idle';

    const varStatus: StepStatus = logs.some((l) => (l.withSku ?? 0) > 0)
      ? 'ok'
      : logs.some((l) => (l.returned ?? 0) > 0)
        ? 'warn'
        : 'idle';

    const clickStatus: StepStatus = clickLogs.some((l) => l.health === 'ok')
      ? 'ok'
      : clickLogs.length > 0
        ? 'err'
        : 'idle';

    const trackStatus: StepStatus = trackLogs.length > 0 ? 'ok' : 'idle';

    return {
      es: esStatus,
      cache: cacheStatus,
      sugg: suggStatus,
      var: varStatus,
      click: clickStatus,
      track: trackStatus,
    };
  }, [logs]);

  const passedSteps = Object.values(stepStatus).filter((s) => s === 'ok').length;

  // 1-Tap Full Proof Runner directly from iPhone or Desktop panel
  const runSelfProof = async () => {
    if (runningProof) return;
    setRunningProof(true);
    const f = rawFetchRef.current || window.fetch.bind(window);
    const proof: Record<string, unknown> = { ranAt: new Date().toISOString() };

    try {
      // 1. ES Browse + Cache MISS -> HIT check
      const t1 = performance.now();
      const r1 = await f('/api/search?page=1&limit=4');
      const d1 = await r1.json().catch(() => null);
      const ms1 = Math.round(performance.now() - t1);

      const t2 = performance.now();
      const r2 = await f('/api/search?page=1&limit=4');
      const ms2 = Math.round(performance.now() - t2);

      const firstProd = d1?.products?.[0];
      const withSku = (d1?.products || []).filter((p: any) => Boolean(p?.sku)).length;
      const withVariants = (d1?.products || []).filter((p: any) => Boolean(p?.hasVariants)).length;
      const src1 = r1.headers.get('X-Search-Source') || d1?.source || 'unknown';
      const cache2 = r2.headers.get('X-Search-Cache') || 'NONE';

      proof.esBrowse = {
        status: r1.status,
        source: src1,
        cache1: r1.headers.get('X-Search-Cache'),
        cache2,
        ms1,
        ms2,
        total: d1?.total ?? 0,
        returned: d1?.products?.length ?? 0,
        withSku,
        withVariants,
      };

      recordSearchDebugEntry({
        kind: 'SEARCH',
        query: '(proof:browse+cache)',
        status: `${r1.status} OK`,
        health: src1 === 'database_fallback' ? 'warn' : r1.ok ? 'ok' : 'err',
        source: src1,
        cache: cache2,
        durationMs: ms2,
        total: d1?.total ?? 0,
        returned: d1?.products?.length ?? 0,
        withSku,
        withVariants,
        detail: `1st=${ms1}ms(${r1.headers.get('X-Search-Cache') || '-'}) -> 2nd=${ms2}ms(${cache2})`,
      });

      // 2. Autocomplete + Banglish / Typo test
      const sampleWord =
        typeof firstProd?.name === 'string' && firstProd.name.split(/\s+/).find((w: string) => w.length >= 4)
          ? firstProd.name.split(/\s+/).find((w: string) => w.length >= 4)
          : 'serum';
      const ts1 = performance.now();
      const rs = await f(`/api/search/suggestions?q=${encodeURIComponent(sampleWord)}&limit=6`);
      const ds = await rs.json().catch(() => null);
      const msSugg = Math.round(performance.now() - ts1);

      const rt = await f('/api/search/suggestions?q=sanskrin&limit=6');
      const dt = await rt.json().catch(() => null);

      proof.suggestions = {
        sampleWord,
        count: ds?.suggestions?.length ?? 0,
        cache: rs.headers.get('X-Search-Cache'),
        ms: msSugg,
        banglishCount: dt?.suggestions?.length ?? 0,
      };

      recordSearchDebugEntry({
        kind: 'SUGGEST',
        query: `${sampleWord} + sanskrin`,
        status: `${rs.status} OK`,
        health: (ds?.suggestions?.length ?? 0) > 0 ? 'ok' : 'warn',
        source: ds?.source,
        cache: rs.headers.get('X-Search-Cache') || 'NONE',
        durationMs: msSugg,
        returned: ds?.suggestions?.length ?? 0,
        detail: `banglish("sanskrin")=${dt?.suggestions?.length ?? 0} items`,
      });

      // 3. Pagination test (page 1 vs page 2)
      const rp2 = await f('/api/search?page=2&limit=2');
      const dp2 = await rp2.json().catch(() => null);
      const p1Ids = (d1?.products || []).slice(0, 2).map((p: any) => p.id);
      const p2Ids = (dp2?.products || []).map((p: any) => p.id);
      const paginationDistinct = p2Ids.length === 0 || p2Ids.some((id: string) => !p1Ids.includes(id));
      proof.pagination = { page1Ids: p1Ids, page2Ids: p2Ids, distinct: paginationDistinct };

      // 4. Click tracking test (if we have a real product)
      if (firstProd?.id) {
        const tc = performance.now();
        const rc = await f('/api/search/clicks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: sampleWord,
            productId: firstProd.id,
            productName: firstProd.name,
            position: 1,
            resultCount: Math.max(1, d1?.total ?? 1),
          }),
        });
        const dc = await rc.json().catch(() => null);
        proof.clickTracking = { status: rc.status, success: dc?.success, deduped: dc?.deduped };
        recordSearchDebugEntry({
          kind: 'CLICK',
          query: sampleWord,
          status: `${rc.status} ${dc?.deduped ? 'DEDUPED' : rc.ok ? 'OK' : 'ERR'}`,
          health: rc.ok ? 'ok' : 'err',
          durationMs: Math.round(performance.now() - tc),
          detail: `productId=${firstProd.id}`,
        });
      }

      // 5. Optional Admin Health & Sync check (succeeds automatically when Super Admin cookie exists)
      const rh = await f('/api/search/health?details=true');
      if (rh.ok) {
        const dh = await rh.json().catch(() => null);
        const ra = await f('/api/admin/elasticsearch?action=status');
        const da = ra.ok ? await ra.json().catch(() => null) : null;
        proof.adminHealth = {
          status: dh?.status,
          esVersion: dh?.elasticsearch?.version,
          clusterHealth: dh?.elasticsearch?.clusterHealth,
          sizeInBytes: dh?.index?.sizeInBytes,
          docCount: dh?.index?.documentCount,
          dbSynced: da?.status?.synced,
          dbCount: da?.status?.productsInDatabase,
        };
        recordSearchDebugEntry({
          kind: 'HEALTH',
          query: 'ADMIN ES 9.2',
          status: `${dh?.status || 'ok'} v${dh?.elasticsearch?.version || '?'}`,
          health: dh?.status === 'healthy' ? 'ok' : 'warn',
          source: dh?.search?.source,
          total: dh?.index?.documentCount ?? 0,
          detail: `size=${dh?.index?.sizeInBytes ?? 0}B synced=${String(da?.status?.synced ?? '?')} db=${da?.status?.productsInDatabase ?? '?'}`,
        });
      } else {
        proof.adminHealth = { skipped: `HTTP ${rh.status} (User mode)` };
      }

      setLastProofSummary(proof);
    } catch (err) {
      recordSearchDebugEntry({
        kind: 'PROOF',
        query: 'SELF_PROOF',
        status: 'ERROR',
        health: 'err',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRunningProof(false);
    }
  };

  if (!active) return null;

  const stopBtnDrag = (e: React.PointerEvent) => e.stopPropagation();

  const buildReportText = () => {
    const win = window as Window & {
      __mbGa4InitReady?: boolean;
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
    };
    const report = {
      timestamp: new Date().toISOString(),
      platform: detectPlatformLabel(),
      path: pathname || window.location.pathname,
      url: window.location.href,
      proofProgress: `${passedSteps}/${PROOF_STEPS.length}`,
      steps: stepStatus,
      tracking: {
        ga4Ready: Boolean(win.__mbGa4InitReady),
        gtagLoaded: typeof win.gtag === 'function',
        dataLayerEvents: Array.isArray(win.dataLayer) ? win.dataLayer.length : 0,
      },
      lastProofSummary,
      totalLogs: logs.length,
      logs,
    };
    return JSON.stringify(report, null, 2);
  };

  const handleCopyReport = async () => {
    const text = buildReportText();
    setRawReportText(text);
    const ok = await copyTextReliable(text);
    if (ok) {
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2200);
    } else {
      setCopyState('fallback');
    }
  };

  const hasErr = logs.some((l) => l.health === 'err');
  const hasWarn = logs.some((l) => l.health === 'warn');
  const pillColor = hasErr ? '#F87171' : hasWarn ? '#FBBF24' : '#38BDF8';

  if (minimized) {
    return (
      <div
        ref={panelRef}
        onPointerDown={beginDrag}
        onClick={() => {
          if (dragRef.current.moved) {
            dragRef.current.moved = false;
            return;
          }
          setMinWithPersist(false);
        }}
        role="button"
        aria-label="Open Search Debug Panel"
        style={{
          position: 'fixed',
          left: pos.x,
          top: pos.y,
          zIndex: 2147482999,
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          cursor: 'grab',
          background: hasErr ? 'rgba(127,29,29,0.95)' : 'rgba(6,36,2,0.94)',
          color: '#F9FAFB',
          border: `1.5px solid ${pillColor}`,
          borderRadius: 999,
          padding: '6px 10px',
          boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontSize: 10.5,
          fontWeight: 700,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          lineHeight: 1,
        }}
      >
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            background: pillColor,
            flexShrink: 0,
          }}
        />
        <span>SRCH {logs.length}</span>
        <span style={{ color: '#D4F6A2', fontSize: 9.5 }}>
          ({passedSteps}/{PROOF_STEPS.length})
        </span>
      </div>
    );
  }

  return (
    <div
      ref={panelRef}
      style={{
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        width: 'min(350px, calc(100vw - 12px))',
        maxHeight: '62dvh',
        zIndex: 2147482999,
        display: 'flex',
        flexDirection: 'column',
        background: 'rgba(10, 20, 14, 0.96)',
        color: '#F8FAFC',
        border: `1.5px solid ${pillColor}`,
        borderRadius: 14,
        boxShadow: '0 12px 32px rgba(0,0,0,0.58)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11,
        overflow: 'hidden',
      }}
    >
      {/* Draggable Header */}
      <div
        onPointerDown={beginDrag}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          padding: '8px 10px',
          background: 'rgba(6, 36, 2, 0.95)',
          borderBottom: '1px solid rgba(212,246,162,0.18)',
          cursor: 'grab',
          touchAction: 'none',
          userSelect: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: pillColor }} />
          <span style={{ fontWeight: 800, color: '#D4F6A2', fontSize: 11 }}>
            MB SEARCH DEBUG
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={() => void runSelfProof()}
            disabled={runningProof}
            style={{
              background: '#D4F6A2',
              color: '#062402',
              border: 0,
              borderRadius: 6,
              padding: '3px 7px',
              fontSize: 10,
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {runningProof ? 'Testing…' : 'Run Proof'}
          </button>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={() => setMinWithPersist(true)}
            style={{
              background: 'rgba(255,255,255,0.12)',
              color: '#fff',
              border: 0,
              borderRadius: 6,
              padding: '3px 7px',
              fontSize: 10,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            _
          </button>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={() => {
              setSearchDebugEnabled(false);
              setActive(false);
            }}
            style={{
              background: 'rgba(239,68,68,0.22)',
              color: '#FCA5A5',
              border: 0,
              borderRadius: 6,
              padding: '3px 7px',
              fontSize: 10,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Off
          </button>
        </div>
      </div>

      {/* 6-Step Search Proof Bar */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(6, 1fr)',
          gap: 4,
          padding: '6px 8px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          background: 'rgba(255,255,255,0.03)',
        }}
      >
        {PROOF_STEPS.map((step) => {
          const st = stepStatus[step.key];
          const bg =
            st === 'ok'
              ? 'rgba(16,185,129,0.22)'
              : st === 'warn'
                ? 'rgba(245,158,11,0.22)'
                : st === 'err'
                  ? 'rgba(239,68,68,0.25)'
                  : 'rgba(255,255,255,0.06)';
          const fg =
            st === 'ok'
              ? '#6EE7B7'
              : st === 'warn'
                ? '#FCD34D'
                : st === 'err'
                  ? '#FCA5A5'
                  : '#94A3B8';
          return (
            <div
              key={step.key}
              style={{
                textAlign: 'center',
                borderRadius: 6,
                padding: '3px 2px',
                background: bg,
                color: fg,
                fontSize: 9,
                fontWeight: 800,
              }}
            >
              {step.label}
            </div>
          );
        })}
      </div>

      {/* Action Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          padding: '6px 8px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <span style={{ fontSize: 10, color: '#94A3B8' }}>
          {detectPlatformLabel()} • {logs.length} logs
        </span>
        <div style={{ display: 'flex', gap: 5 }}>
          <button
            type="button"
            onClick={() => void handleCopyReport()}
            style={{
              background: copyState === 'copied' ? '#10B981' : 'rgba(56,189,248,0.2)',
              color: copyState === 'copied' ? '#042F2E' : '#7DD3FC',
              border: 0,
              borderRadius: 6,
              padding: '3px 8px',
              fontSize: 10,
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {copyState === 'copied' ? 'Copied!' : 'Copy JSON'}
          </button>
          <button
            type="button"
            onClick={() => {
              clearSearchDebugEntries();
              setLogs([]);
              setCopyState('idle');
              setRawReportText('');
            }}
            style={{
              background: 'rgba(255,255,255,0.1)',
              color: '#CBD5E1',
              border: 0,
              borderRadius: 6,
              padding: '3px 8px',
              fontSize: 10,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Clear
          </button>
        </div>
      </div>

      {/* Copy Fallback Textarea for iOS Safari */}
      {copyState === 'fallback' && rawReportText && (
        <div style={{ padding: 8, borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
          <textarea
            readOnly
            value={rawReportText}
            onFocus={(e) => e.currentTarget.select()}
            style={{
              width: '100%',
              height: 84,
              fontSize: 16,
              background: '#020617',
              color: '#D4F6A2',
              border: '1px solid #334155',
              borderRadius: 8,
              padding: 6,
            }}
          />
        </div>
      )}

      {/* Live Scrollable Logs */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          padding: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        {logs.length === 0 ? (
          <div style={{ color: '#94A3B8', textAlign: 'center', padding: '14px 8px', fontSize: 10.5 }}>
            Type in Search Bar or tap <strong style={{ color: '#D4F6A2' }}>Run Proof</strong> to verify ES 9.2 + Redis + CTR + GA4/PostHog.
          </div>
        ) : (
          logs.map((entry) => {
            const borderCol =
              entry.health === 'ok'
                ? 'rgba(16,185,129,0.45)'
                : entry.health === 'warn'
                  ? 'rgba(245,158,11,0.5)'
                  : 'rgba(239,68,68,0.6)';
            return (
              <div
                key={entry.id}
                style={{
                  border: `1px solid ${borderCol}`,
                  background: 'rgba(15,23,42,0.72)',
                  borderRadius: 8,
                  padding: '6px 8px',
                  lineHeight: 1.35,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontWeight: 800, color: '#D4F6A2' }}>
                    {entry.kind} · {entry.query}
                  </span>
                  <span style={{ color: '#94A3B8', fontSize: 9.5, flexShrink: 0 }}>
                    {entry.durationMs != null ? `${entry.durationMs}ms` : entry.time}
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 3, fontSize: 10, color: '#E2E8F0' }}>
                  <span>{entry.status}</span>
                  {entry.source && <span style={{ color: '#7DD3FC' }}>src:{entry.source}</span>}
                  {entry.cache && <span style={{ color: '#FCD34D' }}>cache:{entry.cache}</span>}
                  {entry.total != null && <span>tot:{entry.total}</span>}
                  {entry.returned != null && <span>ret:{entry.returned}</span>}
                  {entry.withSku != null && <span>sku:{entry.withSku}</span>}
                  {entry.withVariants != null && <span>var:{entry.withVariants}</span>}
                </div>
                {entry.detail && (
                  <div style={{ marginTop: 2, fontSize: 9.5, color: '#94A3B8', wordBreak: 'break-word' }}>
                    {entry.detail}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
