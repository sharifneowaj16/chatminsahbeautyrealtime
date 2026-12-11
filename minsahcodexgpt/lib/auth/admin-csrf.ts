import type { NextRequest } from 'next/server';

export type AdminCsrfDecision = Readonly<{
  allowed: boolean;
  reasonCode: string;
}>;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function normalizeOrigin(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return null;
  }
}

function getConfiguredOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawAllowed = process.env.ALLOWED_ORIGINS?.trim();
  if (rawAllowed) {
    for (const part of rawAllowed.split(',')) {
      const normalized = normalizeOrigin(part);
      if (normalized) origins.add(normalized);
    }
  }
  for (const candidate of [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXTAUTH_URL,
  ]) {
    const normalized = normalizeOrigin(candidate);
    if (normalized) origins.add(normalized);
  }
  return origins;
}

function expectedRequestOrigins(request: NextRequest): Set<string> {
  const expected = new Set<string>();
  const nextOrigin = normalizeOrigin(request.nextUrl?.origin);
  if (nextOrigin) expected.add(nextOrigin);

  const configured = getConfiguredOrigins();

  // Behind a TLS-terminating reverse proxy (Traefik / Dokploy / Nginx),
  // Next.js standalone sees an internal http://...:3000 nextUrl.origin
  // while the browser sends the public https://<host> Origin header.
  const rawHost = (
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (rawHost && !rawHost.includes('/') && !rawHost.includes('@') && !/\s/.test(rawHost)) {
    const rawProto = (request.headers.get('x-forwarded-proto') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const proto =
      rawProto === 'https' || rawProto === 'http'
        ? rawProto
        : nextOrigin?.startsWith('https://')
          ? 'https'
          : 'http';

    const cleanHost =
      proto === 'https'
        ? rawHost.replace(/:(443|3000)$/, '')
        : rawHost.replace(/:80$/, '');

    const proxyOrigin = normalizeOrigin(`${proto}://${cleanHost}`);
    if (proxyOrigin && (configured.size === 0 || configured.has(proxyOrigin))) {
      expected.add(proxyOrigin);
    }

    if (!rawProto && configured.size > 0) {
      const httpsOrigin = normalizeOrigin(`https://${rawHost.replace(/:(443|3000)$/, '')}`);
      if (httpsOrigin && configured.has(httpsOrigin)) {
        expected.add(httpsOrigin);
      }
    }
  }

  return expected;
}

export function evaluateAdminCsrf(request: NextRequest): AdminCsrfDecision {
  const method = request.method.toUpperCase();
  if (SAFE_METHODS.has(method)) return Object.freeze({ allowed: true, reasonCode: 'SAFE_METHOD' });

  const authorization = request.headers.get('authorization')?.trim() ?? '';
  if (/^Bearer\s+\S+$/i.test(authorization)) {
    return Object.freeze({ allowed: true, reasonCode: 'BEARER_AUTH' });
  }

  const marker = request.headers.get('x-admin-request');
  if (marker !== '1') return Object.freeze({ allowed: false, reasonCode: 'ADMIN_CSRF_HEADER_REQUIRED' });

  const directOrigin = normalizeOrigin(request.headers.get('origin')) ?? '';
  const referer = request.headers.get('referer')?.trim() ?? '';
  const refererOrigin = normalizeOrigin(referer) ?? '';
  const origin = directOrigin || refererOrigin;
  if (!origin || !expectedRequestOrigins(request).has(origin)) {
    return Object.freeze({ allowed: false, reasonCode: 'ADMIN_CSRF_ORIGIN_MISMATCH' });
  }

  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return Object.freeze({ allowed: false, reasonCode: 'ADMIN_CSRF_FETCH_SITE_BLOCKED' });
  }

  return Object.freeze({ allowed: true, reasonCode: 'SAME_ORIGIN_ADMIN_REQUEST' });
}
