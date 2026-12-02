'use client';

import { isClientDebugChannelAllowed } from '@/lib/tracking/debug-config';

export type SearchDebugKind =
  | 'SEARCH'
  | 'SUGGEST'
  | 'CLICK'
  | 'TRENDING'
  | 'ANALYTICS'
  | 'HEALTH'
  | 'PROOF';

export type SearchDebugHealth = 'ok' | 'warn' | 'err';

export interface SearchDebugEntry {
  id: string;
  ts: number;
  time: string;
  path: string;
  kind: SearchDebugKind;
  query: string;
  status: string;
  health: SearchDebugHealth;
  source?: string;
  cache?: string;
  durationMs?: number;
  total?: number;
  returned?: number;
  withSku?: number;
  withVariants?: number;
  detail?: string;
}

type SearchDebugWindow = Window & {
  __mbSearchDebugQueue?: SearchDebugEntry[];
  __mbSearchDebugEnabled?: boolean;
};

export const SEARCH_DEBUG_EVENT = 'mb:search-debug';
export const SEARCH_DEBUG_SYNC_EVENT = 'mb:search-debug-sync';

const ENABLED_SESSION_KEY = 'mb_search_debug_enabled';
const ENABLED_LOCAL_KEY = 'mb_search_debug_enabled_until';
const LOGS_SESSION_KEY = 'mb_search_debug_logs';
const LOGS_LOCAL_KEY = 'mb_search_debug_logs_v1';
const DEBUG_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_ENTRIES = 60;

function safeParseEntries(raw: string | null): SearchDebugEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((x) => x && typeof x.id === 'string' && typeof x.kind === 'string');
    }
    if (parsed && Array.isArray(parsed.entries)) {
      const expiresAt = typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0;
      if (expiresAt > 0 && Date.now() > expiresAt) return [];
      return parsed.entries.filter((x: unknown) => {
        const row = x as Partial<SearchDebugEntry>;
        return Boolean(row && typeof row.id === 'string' && typeof row.kind === 'string');
      });
    }
  } catch {}
  return [];
}

function mergeEntries(lists: SearchDebugEntry[][]): SearchDebugEntry[] {
  const byId = new Map<string, SearchDebugEntry>();
  for (const list of lists) {
    for (const item of list) {
      if (!item || !item.id) continue;
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, MAX_ENTRIES);
}

export function isSearchDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as SearchDebugWindow;
  if (!isClientDebugChannelAllowed('search')) {
    win.__mbSearchDebugEnabled = false;
    try { sessionStorage.removeItem(ENABLED_SESSION_KEY); } catch {}
    try { localStorage.removeItem(ENABLED_LOCAL_KEY); } catch {}
    return false;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('mb_search_debug') ?? params.get('search_debug');
    if (flag === '1') {
      setSearchDebugEnabled(true);
      return true;
    }
    if (flag === '0') {
      setSearchDebugEnabled(false);
      return false;
    }
  } catch {}

  if (win.__mbSearchDebugEnabled === true) return true;
  if (win.__mbSearchDebugEnabled === false) return false;

  try {
    if (sessionStorage.getItem(ENABLED_SESSION_KEY) === '1') {
      win.__mbSearchDebugEnabled = true;
      return true;
    }
  } catch {}

  try {
    const until = Number(localStorage.getItem(ENABLED_LOCAL_KEY) || '0');
    if (until > Date.now()) {
      win.__mbSearchDebugEnabled = true;
      try { sessionStorage.setItem(ENABLED_SESSION_KEY, '1'); } catch {}
      return true;
    }
    if (until > 0) {
      localStorage.removeItem(ENABLED_LOCAL_KEY);
    }
  } catch {}

  return false;
}

export function setSearchDebugEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  const win = window as SearchDebugWindow;
  const allowedEnabled = enabled && isClientDebugChannelAllowed('search');
  win.__mbSearchDebugEnabled = allowedEnabled;
  if (allowedEnabled) {
    try { sessionStorage.setItem(ENABLED_SESSION_KEY, '1'); } catch {}
    try { localStorage.setItem(ENABLED_LOCAL_KEY, String(Date.now() + DEBUG_TTL_MS)); } catch {}
  } else {
    try { sessionStorage.removeItem(ENABLED_SESSION_KEY); } catch {}
    try { localStorage.removeItem(ENABLED_LOCAL_KEY); } catch {}
  }
}

export function readSearchDebugEntries(): SearchDebugEntry[] {
  if (typeof window === 'undefined') return [];
  const win = window as SearchDebugWindow;
  const mem = Array.isArray(win.__mbSearchDebugQueue) ? win.__mbSearchDebugQueue : [];
  let sess: SearchDebugEntry[] = [];
  let loc: SearchDebugEntry[] = [];
  try { sess = safeParseEntries(sessionStorage.getItem(LOGS_SESSION_KEY)); } catch {}
  try { loc = safeParseEntries(localStorage.getItem(LOGS_LOCAL_KEY)); } catch {}
  const merged = mergeEntries([mem, sess, loc]);
  win.__mbSearchDebugQueue = merged;
  return merged;
}

function writeSearchDebugEntries(entries: SearchDebugEntry[]): void {
  if (typeof window === 'undefined') return;
  const win = window as SearchDebugWindow;
  const trimmed = entries.slice(0, MAX_ENTRIES);
  win.__mbSearchDebugQueue = trimmed;
  try { sessionStorage.setItem(LOGS_SESSION_KEY, JSON.stringify(trimmed)); } catch {}
  try {
    localStorage.setItem(
      LOGS_LOCAL_KEY,
      JSON.stringify({ expiresAt: Date.now() + DEBUG_TTL_MS, entries: trimmed })
    );
  } catch {}
}

export function recordSearchDebugEntry(
  input: Omit<SearchDebugEntry, 'id' | 'ts' | 'time' | 'path'> & { id?: string; path?: string }
): string {
  const id = input.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (typeof window === 'undefined' || !isSearchDebugEnabled()) return id;
  try {
    const entry: SearchDebugEntry = {
      ...input,
      id,
      ts: Date.now(),
      time: new Date().toLocaleTimeString(),
      path: input.path || window.location.pathname || '/',
    };
    const next = mergeEntries([[entry], readSearchDebugEntries()]);
    writeSearchDebugEntries(next);
    window.dispatchEvent(new CustomEvent(SEARCH_DEBUG_EVENT, { detail: entry }));
    window.dispatchEvent(new CustomEvent(SEARCH_DEBUG_SYNC_EVENT, { detail: next }));
  } catch {}
  return id;
}

export function clearSearchDebugEntries(): void {
  if (typeof window === 'undefined') return;
  const win = window as SearchDebugWindow;
  win.__mbSearchDebugQueue = [];
  try { sessionStorage.removeItem(LOGS_SESSION_KEY); } catch {}
  try { localStorage.removeItem(LOGS_LOCAL_KEY); } catch {}
  window.dispatchEvent(new CustomEvent(SEARCH_DEBUG_SYNC_EVENT, { detail: [] }));
}
