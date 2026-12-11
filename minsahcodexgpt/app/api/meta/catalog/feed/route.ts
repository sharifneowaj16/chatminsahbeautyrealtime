import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { buildCatalogCsv } from '@/lib/meta-business/catalog';
import { getMetaBusinessConfig } from '@/lib/meta-business/config';
import { getVerifiedAdmin } from '@/lib/auth/admin-request';
import { cacheGetOrSet, checkRateLimit } from '@/lib/cache/redis';
import { getTrustedClientIp } from '@/lib/security/client-ip';

export const dynamic = 'force-dynamic';

const CATALOG_FEED_CACHE_KEY = 'meta:catalog:feed:csv';
const CATALOG_FEED_CACHE_TTL = 1800; // 30 minutes

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function readCandidateFeedToken(request: NextRequest): string {
  const queryToken = request.nextUrl.searchParams.get('token')?.trim();
  if (queryToken) return queryToken;

  const headerToken = request.headers.get('x-catalog-feed-token')?.trim();
  if (headerToken) return headerToken;

  const authHeader = request.headers.get('authorization')?.trim() || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  return '';
}

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';
}

export async function GET(request: NextRequest) {
  const config = getMetaBusinessConfig();
  const token = readCandidateFeedToken(request);
  const hasValidToken = Boolean(config.catalogFeedToken && safeEqual(token, config.catalogFeedToken));
  const admin = hasValidToken ? null : await getVerifiedAdmin(request).catch(() => null);
  const isAuthorized = hasValidToken || Boolean(admin);

  // Security (#13): Fail closed in production by default when META_CATALOG_FEED_TOKEN is unset.
  // Operators can explicitly opt out ONLY by setting META_CATALOG_FEED_REQUIRE_TOKEN=false.
  const requireToken =
    process.env.META_CATALOG_FEED_REQUIRE_TOKEN === 'true' ||
    (isProductionRuntime() && process.env.META_CATALOG_FEED_REQUIRE_TOKEN !== 'false');

  if (!config.catalogFeedToken && !admin) {
    if (requireToken) {
      return NextResponse.json(
        { error: 'META_CATALOG_FEED_TOKEN is required' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    console.warn('[MetaCatalogFeed] META_CATALOG_FEED_TOKEN is unset; feed is running in non-strict mode.');
  }

  if (config.catalogFeedToken && !isAuthorized) {
    const ip = getTrustedClientIp(request);
    const rateLimit = await checkRateLimit(`meta-catalog-feed-fail:ip:${ip}`, 15, 900);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many invalid catalog feed token attempts' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.max(1, Math.ceil(rateLimit.resetIn))),
            'Cache-Control': 'no-store',
          },
        }
      );
    }
    return NextResponse.json(
      { error: 'Invalid catalog feed token' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const refresh = request.nextUrl.searchParams.get('refresh') === 'true' && isAuthorized;
  const csv = refresh
    ? await buildCatalogCsv()
    : await cacheGetOrSet(CATALOG_FEED_CACHE_KEY, () => buildCatalogCsv(), CATALOG_FEED_CACHE_TTL);

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'inline; filename="minsah-meta-catalog.csv"',
      'Cache-Control': 'private, no-store',
    },
  });
}
