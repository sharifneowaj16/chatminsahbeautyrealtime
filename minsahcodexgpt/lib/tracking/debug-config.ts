export type MbDebugPanelKey = 'meta' | 'search' | 'pdp' | 'checkout' | 'funnel';

export interface MbDebugRuntimeConfig {
  masterEnabled: boolean;
  meta: boolean;
  search: boolean;
  pdp: boolean;
  checkout: boolean;
  funnel: boolean;
  ga4DebugMode: boolean;
  posthogDebugMode: boolean;
}

export const MB_DEBUG_CONFIG_EVENT = 'mb:debug-config-updated';

export const DEFAULT_MB_DEBUG_RUNTIME_CONFIG: MbDebugRuntimeConfig = {
  masterEnabled: false,
  meta: false,
  search: false,
  pdp: false,
  checkout: false,
  funnel: false,
  ga4DebugMode: false,
  posthogDebugMode: false,
};

function parseOptionalBool(value: string | undefined): boolean | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return undefined;
}

/**
 * Resolves all mb_*_debug panel switches and official GA4/PostHog SDK debug flags
 * from environment variables with strict fail-closed defaults.
 *
 * Rules:
 * - MB_DEBUG_PANELS_ENABLED=false (or unset) disables ALL 5 mb_*_debug panels.
 * - MB_DEBUG_PANELS_ENABLED=true enables each panel unless its specific flag is explicitly false.
 * - GA4_DEBUG_MODE=true enables official GA4 DebugView (debug_mode: true).
 * - POSTHOG_DEBUG_MODE=true enables official PostHog SDK console debug (posthog.debug(true)).
 */
export function resolveMbDebugRuntimeConfig(
  env: Record<string, string | undefined>,
): MbDebugRuntimeConfig {
  const master =
    parseOptionalBool(env.MB_DEBUG_PANELS_ENABLED) ??
    parseOptionalBool(env.NEXT_PUBLIC_MB_DEBUG_PANELS_ENABLED) ??
    false;

  const resolvePanel = (serverKey: string, publicKey: string): boolean => {
    if (!master) return false;
    const explicit = parseOptionalBool(env[serverKey]) ?? parseOptionalBool(env[publicKey]);
    return explicit !== false;
  };

  const ga4DebugMode =
    parseOptionalBool(env.GA4_DEBUG_MODE) ??
    parseOptionalBool(env.NEXT_PUBLIC_GA4_DEBUG_MODE) ??
    false;

  const posthogDebugMode =
    parseOptionalBool(env.POSTHOG_DEBUG_MODE) ??
    parseOptionalBool(env.NEXT_PUBLIC_POSTHOG_DEBUG_MODE) ??
    false;

  return {
    masterEnabled: master,
    meta: resolvePanel('MB_DEBUG_META_ENABLED', 'NEXT_PUBLIC_MB_DEBUG_META_ENABLED'),
    search: resolvePanel('MB_DEBUG_SEARCH_ENABLED', 'NEXT_PUBLIC_MB_DEBUG_SEARCH_ENABLED'),
    pdp: resolvePanel('MB_DEBUG_PDP_ENABLED', 'NEXT_PUBLIC_MB_DEBUG_PDP_ENABLED'),
    checkout: resolvePanel('MB_DEBUG_CHECKOUT_ENABLED', 'NEXT_PUBLIC_MB_DEBUG_CHECKOUT_ENABLED'),
    funnel: resolvePanel('MB_DEBUG_FUNNEL_ENABLED', 'NEXT_PUBLIC_MB_DEBUG_FUNNEL_ENABLED'),
    ga4DebugMode,
    posthogDebugMode,
  };
}

type MbDebugConfigWindow = Window & {
  __mbDebugRuntimeConfig?: MbDebugRuntimeConfig;
};

const BUILD_TIME_DEBUG_CONFIG: MbDebugRuntimeConfig = resolveMbDebugRuntimeConfig({
  NEXT_PUBLIC_MB_DEBUG_PANELS_ENABLED: process.env.NEXT_PUBLIC_MB_DEBUG_PANELS_ENABLED,
  NEXT_PUBLIC_MB_DEBUG_META_ENABLED: process.env.NEXT_PUBLIC_MB_DEBUG_META_ENABLED,
  NEXT_PUBLIC_MB_DEBUG_SEARCH_ENABLED: process.env.NEXT_PUBLIC_MB_DEBUG_SEARCH_ENABLED,
  NEXT_PUBLIC_MB_DEBUG_PDP_ENABLED: process.env.NEXT_PUBLIC_MB_DEBUG_PDP_ENABLED,
  NEXT_PUBLIC_MB_DEBUG_CHECKOUT_ENABLED: process.env.NEXT_PUBLIC_MB_DEBUG_CHECKOUT_ENABLED,
  NEXT_PUBLIC_MB_DEBUG_FUNNEL_ENABLED: process.env.NEXT_PUBLIC_MB_DEBUG_FUNNEL_ENABLED,
  NEXT_PUBLIC_GA4_DEBUG_MODE: process.env.NEXT_PUBLIC_GA4_DEBUG_MODE,
  NEXT_PUBLIC_POSTHOG_DEBUG_MODE: process.env.NEXT_PUBLIC_POSTHOG_DEBUG_MODE,
});

export function getClientMbDebugConfig(): MbDebugRuntimeConfig {
  if (typeof window === 'undefined') return BUILD_TIME_DEBUG_CONFIG;
  const win = window as MbDebugConfigWindow;
  return win.__mbDebugRuntimeConfig ?? BUILD_TIME_DEBUG_CONFIG;
}

export function setClientMbDebugConfig(config: MbDebugRuntimeConfig): void {
  if (typeof window === 'undefined') return;
  const win = window as MbDebugConfigWindow;
  win.__mbDebugRuntimeConfig = {
    masterEnabled: Boolean(config.masterEnabled),
    meta: Boolean(config.masterEnabled && config.meta),
    search: Boolean(config.masterEnabled && config.search),
    pdp: Boolean(config.masterEnabled && config.pdp),
    checkout: Boolean(config.masterEnabled && config.checkout),
    funnel: Boolean(config.masterEnabled && config.funnel),
    ga4DebugMode: Boolean(config.ga4DebugMode),
    posthogDebugMode: Boolean(config.posthogDebugMode),
  };
  try {
    window.dispatchEvent(
      new CustomEvent(MB_DEBUG_CONFIG_EVENT, { detail: win.__mbDebugRuntimeConfig }),
    );
  } catch {}
}

export function isClientDebugChannelAllowed(channel: MbDebugPanelKey): boolean {
  const cfg = getClientMbDebugConfig();
  return Boolean(cfg.masterEnabled && cfg[channel]);
}
