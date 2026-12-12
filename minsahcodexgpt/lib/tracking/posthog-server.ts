import 'server-only';
import crypto from 'node:crypto';
import { PostHog } from 'posthog-node';
import { redactPiiString } from '@/lib/privacy/pii-redaction';
import {
  getServerTrackingConsentFromCookie,
  isConsentDenied,
  TRACKING_CONSENT_COOKIE,
} from '@/lib/tracking/tracking-consent';

type HeaderMap =
  | Headers
  | Readonly<Record<string, string | string[] | undefined>>;

const globalForPostHog = globalThis as unknown as {
  minsahPostHogServer?: PostHog | null;
  minsahPostHogServerKey?: string;
  minsahPostHogShutdownHooked?: boolean;
};

export function getServerPostHogConfig() {
  const rawServerKey = (process.env.POSTHOG_KEY || '').trim();
  const rawPublicKey = (process.env.NEXT_PUBLIC_POSTHOG_KEY || '').trim();
  // Only public project tokens (phc_) are valid for PostHog capture; reject personal phx_/phs_ keys consistently with browser config
  const key = rawServerKey.startsWith('phc_')
    ? rawServerKey
    : rawPublicKey.startsWith('phc_')
      ? rawPublicKey
      : '';
  const hostCandidates = [
    process.env.POSTHOG_HOST,
    process.env.NEXT_PUBLIC_POSTHOG_HOST,
  ]
    .map((v) => (v || '').trim().replace(/\/$/, ''))
    .filter(Boolean);
  const rawHost =
    hostCandidates.find((h) => /^https?:\/\//i.test(h)) ||
    hostCandidates[0] ||
    'https://us.i.posthog.com';
  // Server-side posthog-node must always hit an absolute https:// PostHog ingestion host (never a relative browser proxy path)
  const host = /^https?:\/\//i.test(rawHost) ? rawHost : 'https://us.i.posthog.com';
  const enabled = process.env.NEXT_PUBLIC_POSTHOG_ENABLED !== 'false' && Boolean(key);
  return { enabled, key, host };
}

export async function flushPostHogServer(): Promise<void> {
  const client = globalForPostHog.minsahPostHogServer;
  if (!client) return;
  try {
    await client.flush();
  } catch (err) {
    console.warn(
      '[PostHogServer] flush warning:',
      redactPiiString(err instanceof Error ? err.message : String(err))
    );
  }
}

export async function shutdownPostHogServer() {
  const client = globalForPostHog.minsahPostHogServer;
  if (!client) return;
  globalForPostHog.minsahPostHogServer = null;
  try {
    await client.shutdown();
  } catch (err) {
    console.warn(
      '[PostHogServer] shutdown warning:',
      redactPiiString(err instanceof Error ? err.message : String(err))
    );
  }
}

function registerProcessShutdownHooks() {
  if (globalForPostHog.minsahPostHogShutdownHooked || typeof process === 'undefined') return;
  globalForPostHog.minsahPostHogShutdownHooked = true;
  const onShutdown = () => {
    void shutdownPostHogServer();
  };
  process.once('SIGTERM', onShutdown);
  process.once('SIGINT', onShutdown);
  process.once('beforeExit', onShutdown);
}

export function getPostHogServer(): PostHog | null {
  const { enabled, key, host } = getServerPostHogConfig();
  if (!enabled || !key) return null;

  if (globalForPostHog.minsahPostHogServer && globalForPostHog.minsahPostHogServerKey === key) {
    return globalForPostHog.minsahPostHogServer;
  }

  const client = new PostHog(key, {
    host,
    flushAt: 1,
    flushInterval: 0,
    enableExceptionAutocapture: process.env.NEXT_RUNTIME === 'nodejs',
  });

  client.on('error', (err: unknown) => {
    console.warn(
      '[PostHogServer] delivery error:',
      redactPiiString(err instanceof Error ? err.message : String(err))
    );
  });

  globalForPostHog.minsahPostHogServer = client;
  globalForPostHog.minsahPostHogServerKey = key;
  registerProcessShutdownHooks();
  return client;
}

export function buildDeterministicPostHogUuid(seed: string): string {
  const hash = crypto.createHash('sha256').update(seed).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function sanitizeIdentity(value?: string | null): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return cleaned ? cleaned.slice(0, 200) : undefined;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function readHeaderValue(headers: HeaderMap | null | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name) ?? undefined;
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v.join('; ') : v;
    }
  }
  return undefined;
}

function readCookieFromHeader(cookieHeader: string, name: string): string | undefined {
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escapeRegExp(name)}=([^;]+)`));
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function extractPostHogIdentityFromCookieHeader(cookieHeader?: string | null): {
  distinctId?: string;
  sessionId?: string;
  optedOut?: boolean;
} {
  if (!cookieHeader) return {};

  const consentCookie = readCookieFromHeader(cookieHeader, TRACKING_CONSENT_COOKIE);
  if (isConsentDenied(getServerTrackingConsentFromCookie(consentCookie))) {
    return { optedOut: true };
  }

  const { key } = getServerPostHogConfig();
  let match: RegExpMatchArray | null = null;
  if (key) {
    match = cookieHeader.match(new RegExp(`(?:^|;\\s*)ph_${escapeRegExp(key)}_posthog=([^;]+)`));
  }
  if (!match) {
    match = cookieHeader.match(/(?:^|;\s*)ph_[^=]+_posthog=([^;]+)/);
  }
  if (!match) return {};

  try {
    const parsed = JSON.parse(decodeURIComponent(match[1])) as Record<string, unknown>;
    const distinctId =
      typeof parsed.distinct_id === 'string' ? sanitizeIdentity(parsed.distinct_id) : undefined;
    const sesid = parsed.$sesid;
    const sessionId =
      Array.isArray(sesid) && typeof sesid[1] === 'string' ? sanitizeIdentity(sesid[1]) : undefined;
    return { distinctId, sessionId, optedOut: false };
  } catch {
    return {};
  }
}

export function extractPostHogIdentityFromHeaders(headers: HeaderMap | null | undefined): {
  distinctId?: string;
  sessionId?: string;
  optedOut?: boolean;
} {
  if (!headers) return {};
  const cookieHeader = readHeaderValue(headers, 'cookie');
  const fromCookie = extractPostHogIdentityFromCookieHeader(cookieHeader);
  if (fromCookie.optedOut) return { optedOut: true };

  // Official PostHog tracing_headers take priority over cookie fallback
  const headerDistinctId = sanitizeIdentity(readHeaderValue(headers, 'x-posthog-distinct-id'));
  const headerSessionId = sanitizeIdentity(readHeaderValue(headers, 'x-posthog-session-id'));

  return {
    distinctId: headerDistinctId ?? fromCookie.distinctId,
    sessionId: headerSessionId ?? fromCookie.sessionId,
    optedOut: false,
  };
}

export function captureServerPostHogEvent(input: {
  distinctId: string;
  event: string;
  uuid?: string;
  properties?: Record<string, unknown>;
  timestamp?: Date;
}) {
  const client = getPostHogServer();
  const distinctId = sanitizeIdentity(input.distinctId);
  if (!client || !distinctId) return;

  try {
    client.capture({
      distinctId,
      event: input.event,
      ...(input.uuid ? { uuid: input.uuid } : {}),
      properties: input.properties,
      ...(input.timestamp ? { timestamp: input.timestamp } : {}),
    });
  } catch (err) {
    console.warn(
      '[PostHogServer] capture skipped:',
      redactPiiString(err instanceof Error ? err.message : 'Unknown error')
    );
  }
}

export async function captureServerPostHogException(
  error: unknown,
  distinctId?: string,
  additionalProperties?: Record<string, unknown>
) {
  const client = getPostHogServer();
  if (!client) return;

  const resolvedDistinctId =
    sanitizeIdentity(distinctId) || `server:anon:${crypto.randomUUID()}`;

  try {
    await client.captureExceptionImmediate(error, {
      distinctId: resolvedDistinctId,
      properties: additionalProperties,
    });
  } catch (err) {
    console.warn(
      '[PostHogServer] captureExceptionImmediate skipped:',
      redactPiiString(err instanceof Error ? err.message : 'Unknown error')
    );
  }
}
