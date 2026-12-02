'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  clearCommerceDebugEntries,
  COMMERCE_DEBUG_EVENT,
  COMMERCE_DEBUG_KEYS,
  COMMERCE_DEBUG_SNAPSHOT_EVENT,
  isAnyCommerceDebugEnabled,
  isCommerceDebugChannelEnabled,
  readCommerceDebugEntries,
  readCommerceDebugSnapshots,
  recordCommerceDebugEntry,
  setCommerceDebugChannelEnabled,
  type CommerceDebugChannel,
  type CommerceDebugEntry,
  type CommerceDebugHealth,
  type CommerceDebugSnapshots,
} from '@/lib/tracking/commerce-debug-store';
import { getPostHogBrowserIdentity } from '@/lib/tracking/posthog-client';
import { MB_DEBUG_CONFIG_EVENT } from '@/lib/tracking/debug-config';

type StepStatus = 'idle' | 'ok' | 'warn' | 'err';

const CHANNEL_META: Record<
  CommerceDebugChannel,
  {
    shortLabel: string;
    title: string;
    accent: string;
    defaultPos: { x: number; y: number };
    steps: Array<{ key: string; label: string; match: (e: CommerceDebugEntry) => boolean }>;
  }
> = {
  pdp: {
    shortLabel: 'PDP',
    title: 'PDP GA4 + PostHog',
    accent: '#10B981',
    defaultPos: { x: 8, y: 144 },
    steps: [
      { key: 'pv', label: 'PV', match: (e) => ['page_view', '$pageview', 'pageview'].includes(e.eventName.toLowerCase()) },
      { key: 'vc', label: 'VC', match: (e) => /^(view_item|product_viewed|ViewContent)$/i.test(e.eventName) },
      { key: 'atc', label: 'ATC', match: (e) => /^(add_to_cart|AddToCart)$/i.test(e.eventName) },
      { key: 'bdl', label: 'BDL', match: (e) => /bundle/i.test(e.eventName) || /bundle-quote/i.test(e.detail || '') },
      { key: 'ofr', label: 'OFFER', match: (e) => /offer-engine|delivery_message/i.test(e.eventName + ' ' + (e.detail || '')) },
      { key: 'ga4', label: 'GA4', match: (e) => e.source === 'GA4' },
      { key: 'ph', label: 'PH', match: (e) => e.source === 'POSTHOG' },
    ],
  },
  checkout: {
    shortLabel: 'CHK',
    title: 'Checkout GA4 + PostHog',
    accent: '#38BDF8',
    defaultPos: { x: 8, y: 184 },
    steps: [
      { key: 'cart', label: 'CART', match: (e) => /^(view_cart|ViewCart|cart_viewed)$/i.test(e.eventName) },
      { key: 'ic', label: 'IC', match: (e) => /^(begin_checkout|checkout_started|InitiateCheckout)$/i.test(e.eventName) },
      { key: 'ship', label: 'SHIP', match: (e) => /^(add_shipping_info|checkout_shipping_info_added|AddShippingInfo)$/i.test(e.eventName) },
      { key: 'pay', label: 'PAY', match: (e) => /^(add_payment_info|checkout_payment_info_added|AddPaymentInfo)$/i.test(e.eventName) },
      { key: 'ord', label: 'ORD', match: (e) => { const s = (e.eventName + ' ' + (e.detail || '')).toLowerCase(); return s.includes('/api/orders') || s.includes('order_created') || s.includes('payment-summary'); } },
      { key: 'ga4', label: 'GA4', match: (e) => e.source === 'GA4' },
      { key: 'ph', label: 'PH', match: (e) => e.source === 'POSTHOG' },
    ],
  },
  funnel: {
    shortLabel: 'FNL',
    title: 'PostHog 3-Funnel',
    accent: '#A78BFA',
    defaultPos: { x: 8, y: 224 },
    steps: [
      { key: 'exp', label: 'FLAG', match: (e) => /feature_flag|funnel_variant|experiment/i.test(e.eventName) },
      { key: 'vc', label: 'PDP', match: (e) => /^(product_viewed|view_item|ViewContent)$/i.test(e.eventName) },
      { key: 'act', label: 'ACT', match: (e) => /^(add_to_cart|buy_now_clicked|AddToCart)$/i.test(e.eventName) },
      { key: 'ic', label: 'IC', match: (e) => /^(checkout_started|begin_checkout|InitiateCheckout)$/i.test(e.eventName) },
      { key: 'ship', label: 'SHIP', match: (e) => /shipping/i.test(e.eventName) },
      { key: 'pay', label: 'PAY', match: (e) => /payment/i.test(e.eventName) },
      { key: 'st', label: 'STCH', match: (e) => e.eventName.toUpperCase().includes('POST /API/ORDERS') && Boolean(e.distinctId) },
    ],
  },
};

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

async function copyTextReliable(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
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

function SingleCommerceDebugPanel({
  channel,
  entries,
  snapshots,
  pathname,
  onClose,
}: {
  channel: CommerceDebugChannel;
  entries: CommerceDebugEntry[];
  snapshots: CommerceDebugSnapshots;
  pathname: string;
  onClose: () => void;
}) {
  const meta = CHANNEL_META[channel];
  const posKey = `${COMMERCE_DEBUG_KEYS[channel]}_pos_v1`;
  const minKey = `${COMMERCE_DEBUG_KEYS[channel]}_min_v1`;

  const [minimized, setMinimized] = useState(true);
  const [pos, setPos] = useState(meta.defaultPos);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'fallback'>('idle');
  const [rawReportText, setRawReportText] = useState('');
  const [proofResult, setProofResult] = useState<string | null>(null);
  const [runningProof, setRunningProof] = useState(false);

  const posRef = useRef(meta.defaultPos);
  const minRef = useRef(true);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef({
    active: false,
    moved: false,
    pointerId: null as number | null,
    startX: 0,
    startY: 0,
    origX: meta.defaultPos.x,
    origY: meta.defaultPos.y,
  });

  const clampPos = useCallback((x: number, y: number, isMin: boolean) => {
    if (typeof window === 'undefined') return { x, y };
    const vw = window.visualViewport?.width || window.innerWidth;
    const vh = window.visualViewport?.height || window.innerHeight;
    const elW = panelRef.current?.offsetWidth || (isMin ? 116 : Math.min(vw - 16, 344));
    const elH = panelRef.current?.offsetHeight || (isMin ? 30 : 280);
    return {
      x: Math.min(Math.max(6, Math.round(x)), Math.max(6, vw - elW - 6)),
      y: Math.min(Math.max(6, Math.round(y)), Math.max(6, vh - elH - 6)),
    };
  }, []);

  const updatePos = useCallback(
    (next: { x: number; y: number }, persist = false) => {
      posRef.current = next;
      setPos(next);
      if (persist) {
        try {
          localStorage.setItem(posKey, JSON.stringify(next));
        } catch {}
      }
    },
    [posKey],
  );

  const setMinWithPersist = useCallback(
    (nextMin: boolean) => {
      minRef.current = nextMin;
      setMinimized(nextMin);
      try {
        sessionStorage.setItem(minKey, nextMin ? '1' : '0');
      } catch {}
    },
    [minKey],
  );

  useEffect(() => {
    try {
      const savedMin = sessionStorage.getItem(minKey);
      if (savedMin === '0' && pathname !== '/checkout') {
        minRef.current = false;
        setMinimized(false);
      }
      const savedPos = localStorage.getItem(posKey);
      if (savedPos) {
        const parsed = JSON.parse(savedPos);
        if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
          updatePos(clampPos(parsed.x, parsed.y, minRef.current), false);
        }
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      updatePos(clampPos(posRef.current.x, posRef.current.y, minimized), false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [minimized, copyState, pathname, clampPos, updatePos]);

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

    const onMove = (ev: PointerEvent) => {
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

    const onEnd = (ev: PointerEvent) => {
      if (!dragRef.current.active) return;
      if (dragRef.current.pointerId !== null && ev.pointerId !== dragRef.current.pointerId) return;
      dragRef.current.active = false;
      dragRef.current.pointerId = null;
      if (dragRef.current.moved) {
        updatePos(clampPos(posRef.current.x, posRef.current.y, minRef.current), true);
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const filteredEntries = useMemo(() => {
    if (channel === 'funnel') {
      return entries.filter((e) => e.source === 'POSTHOG' || e.source === 'FUNNEL' || /orders|checkout|funnel|flag/i.test(e.eventName));
    }
    return entries;
  }, [channel, entries]);

  const stepStatuses = useMemo(() => {
    return meta.steps.map((step) => {
      const matched = filteredEntries.filter(step.match);
      if (matched.length === 0) return { ...step, status: 'idle' as StepStatus, count: 0 };
      const hasErr = matched.some((m) => m.health === 'err');
      const hasOk = matched.some((m) => m.health === 'ok');
      const status: StepStatus = hasOk ? 'ok' : hasErr ? 'err' : 'warn';
      return { ...step, status, count: matched.length };
    });
  }, [filteredEntries, meta.steps]);

  const doneCount = stepStatuses.filter((s) => s.status === 'ok' || s.status === 'warn').length;
  const hasErr = filteredEntries.some((e) => e.health === 'err');

  const runLiveProof = async () => {
    setRunningProof(true);
    setProofResult(null);
    try {
      const ph = getPostHogBrowserIdentity();
      const win = window as Window & {
        gtag?: unknown;
        fbq?: unknown;
        __MB_GA4_PURCHASE_MP_ONLY__?: boolean;
      };
      const results: string[] = [];
      results.push(`GA4:${typeof win.gtag === 'function' ? 'OK' : 'NO'}`);
      results.push(`MPOnly:${win.__MB_GA4_PURCHASE_MP_ONLY__ ? 'OK' : 'NO'}`);
      results.push(`PH:${ph.distinctId ? 'OK' : 'NO'}`);
      results.push(`Sess:${ph.sessionId ? 'OK' : 'NO'}`);
      results.push(`fbp:${readCookie('_fbp') ? 'OK' : 'NO'}`);

      if (channel === 'pdp' && snapshots.pdp?.productId) {
        const res = await fetch(`/api/products/${encodeURIComponent(snapshots.pdp.productId)}`, { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          const leakedCost =
            json?.product?.costPrice !== undefined ||
            (Array.isArray(json?.relatedProducts) && json.relatedProducts.some((r: any) => r?.costPrice !== undefined));
          results.push(`CostLeak:${leakedCost ? 'ERR!' : 'CLEAN'}`);
          recordCommerceDebugEntry({
            source: 'PDP',
            eventName: 'pdp_live_proof',
            health: leakedCost ? 'err' : 'ok',
            detail: results.join(' | '),
            distinctId: ph.distinctId ?? null,
            sessionId: ph.sessionId ?? null,
          });
        }
      } else {
        recordCommerceDebugEntry({
          source: channel === 'funnel' ? 'FUNNEL' : 'CHECKOUT',
          eventName: `${channel}_live_proof`,
          health: ph.distinctId && typeof win.gtag === 'function' ? 'ok' : 'warn',
          detail: results.join(' | '),
          distinctId: ph.distinctId ?? null,
          sessionId: ph.sessionId ?? null,
        });
      }
      setProofResult(results.join(' · '));
    } catch (err) {
      setProofResult('Proof error: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setRunningProof(false);
    }
  };

  const switchFunnelVariant = (target: 'add_to_cart' | 'buy_now_modal' | 'inline_checkout' | 'auto') => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set(COMMERCE_DEBUG_KEYS.funnel, '1');
    if (target === 'auto') {
      url.searchParams.delete('funnel');
    } else {
      url.searchParams.set('funnel', target);
    }
    window.location.assign(url.toString());
  };

  const buildReport = () => {
    const ph = getPostHogBrowserIdentity();
    const win = window as Window & {
      gtag?: unknown;
      fbq?: unknown;
      __MB_GA4_PURCHASE_MP_ONLY__?: boolean;
      __mbGa4Enabled?: boolean;
    };
    return JSON.stringify(
      {
        debugger: COMMERCE_DEBUG_KEYS[channel],
        timestamp: new Date().toISOString(),
        path: pathname,
        url: typeof window !== 'undefined' ? window.location.href : '',
        runtime: {
          ga4GtagLoaded: typeof win.gtag === 'function',
          ga4Enabled: win.__mbGa4Enabled ?? null,
          ga4PurchaseServerMpOnly: Boolean(win.__MB_GA4_PURCHASE_MP_ONLY__),
          fbqLoaded: typeof win.fbq === 'function',
          posthogDistinctId: ph.distinctId ?? null,
          posthogSessionId: ph.sessionId ?? null,
        },
        cookies: {
          _ga: readCookie('_ga'),
          _fbp: readCookie('_fbp'),
          _fbc: readCookie('_fbc'),
          mb_vid: readCookie('mb_vid'),
          mb_tracking_consent: readCookie('mb_tracking_consent'),
        },
        snapshots,
        checklist: stepStatuses.reduce<Record<string, { status: StepStatus; count: number }>>((acc, s) => {
          acc[s.label] = { status: s.status, count: s.count };
          return acc;
        }, {}),
        proofResult,
        totalEvents: filteredEntries.length,
        events: filteredEntries.slice(0, 50),
      },
      null,
      2,
    );
  };

  const handleCopy = async () => {
    const text = buildReport();
    setRawReportText(text);
    const ok = await copyTextReliable(text);
    if (ok) {
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2000);
    } else {
      setCopyState('fallback');
    }
  };

  const stopBtnDrag = (e: React.PointerEvent) => e.stopPropagation();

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
        aria-label={`Open ${meta.title} Debugger`}
        style={{
          position: 'fixed',
          left: pos.x,
          top: pos.y,
          zIndex: 2147482990,
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          cursor: 'grab',
          background: hasErr ? 'rgba(127,29,29,0.95)' : 'rgba(15,23,42,0.94)',
          color: '#F8FAFC',
          border: `1.5px solid ${hasErr ? '#F87171' : meta.accent}`,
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
            background: hasErr ? '#F87171' : meta.accent,
            flexShrink: 0,
          }}
        />
        <span>{meta.shortLabel} {filteredEntries.length}</span>
        <span style={{ color: '#94A3B8', fontSize: 9.5 }}>
          ({doneCount}/{meta.steps.length})
        </span>
      </div>
    );
  }

  const btnBase: React.CSSProperties = {
    border: 0,
    borderRadius: 6,
    minWidth: 26,
    minHeight: 24,
    padding: '0 6px',
    fontSize: 10,
    fontWeight: 700,
    color: '#fff',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    touchAction: 'manipulation',
  };

  const phNow = getPostHogBrowserIdentity();

  return (
    <div
      ref={panelRef}
      style={{
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        zIndex: 2147482990,
        width: 'min(calc(100vw - 16px), 352px)',
        background: 'rgba(15,23,42,0.97)',
        color: '#F8FAFC',
        borderRadius: 12,
        border: `1px solid ${hasErr ? '#F87171' : meta.accent}`,
        boxShadow: '0 12px 32px rgba(0,0,0,0.6)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 10,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          padding: '6px 8px',
          borderBottom: '1px solid #334155',
          background: '#1E293B',
          borderTopLeftRadius: 11,
          borderTopRightRadius: 11,
        }}
      >
        <div
          onPointerDown={beginDrag}
          style={{
            display: 'flex',
            gap: 5,
            alignItems: 'center',
            flex: 1,
            minWidth: 0,
            padding: '2px 0',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            cursor: 'grab',
          }}
        >
          <span style={{ color: '#94A3B8', fontWeight: 700 }}>::</span>
          <span style={{ color: meta.accent, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {meta.title}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={runLiveProof}
            disabled={runningProof}
            style={{ ...btnBase, background: '#0D9488' }}
          >
            {runningProof ? '...' : 'Proof'}
          </button>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={handleCopy}
            style={{ ...btnBase, background: copyState === 'copied' ? '#059669' : '#2563EB' }}
          >
            {copyState === 'copied' ? 'OK!' : 'Copy'}
          </button>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={() => clearCommerceDebugEntries()}
            style={{ ...btnBase, background: '#334155' }}
          >
            Clr
          </button>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={() => setMinWithPersist(true)}
            aria-label="Minimize Debugger"
            style={{ ...btnBase, background: '#475569', fontSize: 13 }}
          >
            -
          </button>
          <button
            type="button"
            onPointerDown={stopBtnDrag}
            onClick={onClose}
            aria-label="Close Debugger"
            style={{ ...btnBase, background: '#991B1B' }}
          >
            X
          </button>
        </div>
      </div>

      {/* 7-Step Checklist Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${meta.steps.length}, minmax(0, 1fr))`,
          gap: 3,
          padding: '5px 6px',
          borderBottom: '1px solid #1E293B',
          background: '#0F172A',
        }}
      >
        {stepStatuses.map((step) => {
          const bg =
            step.status === 'ok' ? '#064E3B' : step.status === 'warn' ? '#78350F' : step.status === 'err' ? '#7F1D1D' : '#1E293B';
          const fg =
            step.status === 'ok' ? '#6EE7B7' : step.status === 'warn' ? '#FDE68A' : step.status === 'err' ? '#FCA5A5' : '#64748B';
          return (
            <div
              key={step.key}
              style={{
                background: bg,
                color: fg,
                borderRadius: 4,
                padding: '3px 2px',
                textAlign: 'center',
                fontSize: 8.5,
                fontWeight: 700,
              }}
            >
              {step.label}
              {step.count > 1 ? '*' : ''}
            </div>
          );
        })}
      </div>

      {/* Live Snapshot Strip */}
      <div style={{ padding: '5px 8px', borderBottom: '1px solid #1E293B', background: '#0B1120', fontSize: 9.5, color: '#CBD5E1' }}>
        {channel === 'pdp' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px' }}>
            <span>SKU: <b>{snapshots.pdp?.variantSku || snapshots.pdp?.sku || '—'}</b></span>
            <span>Price: <b>৳{snapshots.pdp?.effectivePrice ?? '—'}</b></span>
            <span>Qty: <b>{snapshots.pdp?.quantity ?? 1}</b></span>
            <span>Sale: <b>{snapshots.pdp?.saleState ?? 'none'}</b></span>
            <span>FreeDel: <b>{snapshots.pdp?.hasFreeDelivery ? 'YES' : 'NO'}</b></span>
            <span>Flow: <b>{snapshots.pdp?.funnelMode || '—'}</b></span>
          </div>
        )}
        {channel === 'checkout' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px' }}>
            <span>Mode: <b>{snapshots.checkout?.mode || '—'}</b></span>
            <span>Sub: <b>৳{snapshots.checkout?.subtotal ?? 0}</b></span>
            <span>Cpn: <b>{snapshots.checkout?.couponCode || 'none'} (-৳{snapshots.checkout?.discount ?? 0})</b></span>
            <span>Ship: <b>৳{snapshots.checkout?.shippingCost ?? 0}</b></span>
            <span>Tot: <b>৳{snapshots.checkout?.finalTotal ?? 0}</b></span>
            <span>PH-Hdr: <b>{snapshots.checkout?.posthogHeadersAttached ? 'YES' : '—'}</b></span>
          </div>
        )}
        {channel === 'funnel' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px' }}>
              <span>Active: <b style={{ color: '#C4B5FD' }}>{snapshots.funnel?.activeFlow || snapshots.pdp?.funnelMode || '—'}</b></span>
              <span>Src: <b>{snapshots.funnel?.source || snapshots.pdp?.experimentSource || '—'}</b></span>
              <span>ID: <b>{(phNow.distinctId || 'none').slice(0, 12)}</b></span>
              <span>Sess: <b>{phNow.sessionId ? 'OK' : 'NO'}</b></span>
            </div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {(['add_to_cart', 'buy_now_modal', 'inline_checkout', 'auto'] as const).map((variant) => (
                <button
                  key={variant}
                  type="button"
                  onPointerDown={stopBtnDrag}
                  onClick={() => switchFunnelVariant(variant)}
                  style={{
                    border: '1px solid #475569',
                    borderRadius: 5,
                    background:
                      (snapshots.funnel?.activeFlow || snapshots.pdp?.funnelMode) === variant ? '#5B21B6' : '#1E293B',
                    color: '#F8FAFC',
                    padding: '2px 6px',
                    fontSize: 9,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {variant}
                </button>
              ))}
            </div>
          </div>
        )}
        {proofResult && (
          <div style={{ marginTop: 4, padding: '3px 6px', borderRadius: 5, background: '#064E3B', color: '#A7F3D0', fontSize: 9 }}>
            {proofResult}
          </div>
        )}
      </div>

      {/* Copy fallback for iOS / In-App browsers */}
      {copyState === 'fallback' && rawReportText && (
        <div style={{ padding: 6, borderBottom: '1px solid #334155', background: '#0B1120' }}>
          <textarea
            readOnly
            value={rawReportText}
            onFocus={(e) => e.currentTarget.select()}
            rows={4}
            style={{
              width: '100%',
              background: '#1E293B',
              color: '#E2E8F0',
              border: '1px solid #475569',
              borderRadius: 5,
              padding: 5,
              fontSize: 9.5,
              fontFamily: 'monospace',
            }}
          />
        </div>
      )}

      {/* Event Stream */}
      <div style={{ maxHeight: 165, overflowY: 'auto', padding: 6, WebkitOverflowScrolling: 'touch' }}>
        {filteredEntries.length === 0 ? (
          <div style={{ color: '#94A3B8', fontSize: 9.5, padding: '4px 2px' }}>
            Waiting for GA4 / PostHog / API events...
          </div>
        ) : (
          filteredEntries.slice(0, 35).map((item) => {
            const badgeColor =
              item.source === 'GA4'
                ? '#F59E0B'
                : item.source === 'POSTHOG'
                  ? '#A78BFA'
                  : item.source === 'META'
                    ? '#38BDF8'
                    : '#34D399';
            return (
              <div
                key={item.id}
                style={{
                  borderBottom: '1px solid #1E293B',
                  padding: '4px 0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 1.5,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                  <span>
                    <b style={{ color: badgeColor }}>[{item.source}]</b>{' '}
                    <strong style={{ color: item.health === 'err' ? '#FCA5A5' : '#F8FAFC' }}>
                      {item.eventName}
                    </strong>
                    {typeof item.value === 'number' ? ` (৳${item.value})` : ''}
                  </span>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>{item.time}</span>
                </div>
                {(item.itemIds?.length || item.checkoutFlow || item.status) && (
                  <div style={{ color: '#94A3B8', fontSize: 9, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {item.itemIds?.length ? <span>IDs: {item.itemIds.join(',')}</span> : null}
                    {item.checkoutFlow ? <span>flow: {item.checkoutFlow}</span> : null}
                    {item.status ? <span>st: {item.status}</span> : null}
                  </div>
                )}
                {item.detail && (
                  <div style={{ color: item.health === 'err' ? '#FCA5A5' : '#CBD5E1', fontSize: 9, wordBreak: 'break-word' }}>
                    {item.detail}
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

export default function CommerceDebugPanels() {
  const pathname = usePathname() || '/';
  const [activeChannels, setActiveChannels] = useState<CommerceDebugChannel[]>([]);
  const [entries, setEntries] = useState<CommerceDebugEntry[]>([]);
  const [snapshots, setSnapshots] = useState<CommerceDebugSnapshots>({});

  const refreshState = useCallback(() => {
    const enabled: CommerceDebugChannel[] = [];
    if (isCommerceDebugChannelEnabled('pdp')) enabled.push('pdp');
    if (isCommerceDebugChannelEnabled('checkout')) enabled.push('checkout');
    if (isCommerceDebugChannelEnabled('funnel')) enabled.push('funnel');
    setActiveChannels(enabled);
    if (enabled.length > 0) {
      setEntries(readCommerceDebugEntries());
      setSnapshots(readCommerceDebugSnapshots());
    }
  }, []);

  useEffect(() => {
    refreshState();
  }, [pathname, refreshState]);

  useEffect(() => {
    window.addEventListener(MB_DEBUG_CONFIG_EVENT, refreshState);
    return () => window.removeEventListener(MB_DEBUG_CONFIG_EVENT, refreshState);
  }, [refreshState]);

  useEffect(() => {
    if (activeChannels.length === 0) return;
    const onEntry = () => setEntries(readCommerceDebugEntries());
    const onSnap = () => {
      setSnapshots(readCommerceDebugSnapshots());
      refreshState();
    };
    window.addEventListener(COMMERCE_DEBUG_EVENT, onEntry);
    window.addEventListener(COMMERCE_DEBUG_SNAPSHOT_EVENT, onSnap);
    window.addEventListener('pageshow', refreshState);
    return () => {
      window.removeEventListener(COMMERCE_DEBUG_EVENT, onEntry);
      window.removeEventListener(COMMERCE_DEBUG_SNAPSHOT_EVENT, onSnap);
      window.removeEventListener('pageshow', refreshState);
    };
  }, [activeChannels.length, refreshState]);

  // Chained zero-conflict fetch observer ONLY when at least one commerce debug panel is active
  useEffect(() => {
    if (activeChannels.length === 0 || typeof window === 'undefined') return;
    const win = window as Window & { __mbCommerceFetchDebugWrapped?: boolean };
    if (win.__mbCommerceFetchDebugWrapped) return;

    const prevFetch = window.fetch.bind(window);
    win.__mbCommerceFetchDebugWrapped = true;

    const wrappedFetch: typeof fetch = async (input, init) => {
      if (!isAnyCommerceDebugEnabled()) return prevFetch(input, init);
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      let parsed: URL | null = null;
      try {
        parsed = new URL(rawUrl, window.location.origin);
      } catch {
        parsed = null;
      }

      const WATCHED_API_PREFIXES = [
        '/api/orders',
        '/api/offer-engine',
        '/api/delivery-message',
        '/api/shipping/delivery-charge',
        '/api/attribution/capture',
        '/api/product-analytics',
        '/api/facebook-capi',
      ];
      const interesting = Boolean(
        parsed &&
        parsed.origin === window.location.origin &&
        WATCHED_API_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix)),
      );

      if (!interesting || !parsed) return prevFetch(input, init);

      const method = (init?.method || 'GET').toUpperCase();
      const reqHeaders = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      const phDistinct = reqHeaders.get('X-POSTHOG-DISTINCT-ID');
      const phSession = reqHeaders.get('X-POSTHOG-SESSION-ID');
      const hasIdempotency = Boolean(reqHeaders.get('Idempotency-Key'));
      const t0 = performance.now();

      try {
        const res = await prevFetch(input, init);
        const ms = Math.round(performance.now() - t0);
        const health: CommerceDebugHealth = res.ok ? 'ok' : res.status === 409 ? 'warn' : 'err';
        recordCommerceDebugEntry({
          source: 'API',
          eventName: `${method} ${parsed.pathname}`,
          health,
          status: `${res.status} (${ms}ms)`,
          distinctId: phDistinct,
          sessionId: phSession,
          detail:
            parsed.pathname === '/api/orders'
              ? `idem=${hasIdempotency ? '1' : '0'} phHdr=${phDistinct ? '1' : '0'} phSess=${phSession ? '1' : '0'}`
              : undefined,
        });
        return res;
      } catch (err) {
        recordCommerceDebugEntry({
          source: 'API',
          eventName: `${method} ${parsed.pathname}`,
          health: 'err',
          status: 'NET_ERR',
          detail: err instanceof Error ? err.message : 'Network error',
        });
        throw err;
      }
    };

    window.fetch = wrappedFetch;
    return () => {
      if (window.fetch === wrappedFetch) {
        window.fetch = prevFetch;
      }
      win.__mbCommerceFetchDebugWrapped = false;
    };
  }, [activeChannels.length]);

  if (activeChannels.length === 0) return null;

  return (
    <>
      {activeChannels.map((channel) => (
        <SingleCommerceDebugPanel
          key={channel}
          channel={channel}
          entries={entries}
          snapshots={snapshots}
          pathname={pathname}
          onClose={() => {
            setCommerceDebugChannelEnabled(channel, false);
            refreshState();
          }}
        />
      ))}
    </>
  );
}
