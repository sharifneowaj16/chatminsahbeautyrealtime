import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { buildCatalogCsv } from '@/lib/meta-business/catalog';
import { getMetaBusinessConfig } from '@/lib/meta-business/config';
import { getVerifiedAdmin } from '@/lib/auth/admin-request';
import { cacheGetOrSet } from '@/lib/cache/redis';

export const dynamic = 'force-dynamic';

const CATALOG_FEED_CACHE_KEY = 'meta:catalog:feed:csv';
const CATALOG_FEED_CACHE_TTL = 1800; // 30 minutes

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export async function GET(request: NextRequest) {
  const config = getMetaBusinessConfig();
  const token = request.nextUrl.searchParams.get('token') ?? '';
  const hasValidToken = Boolean(config.catalogFeedToken && safeEqual(token, config.catalogFeedToken));
  const admin = hasValidToken ? null : await getVerifiedAdmin(request).catch(() => null);
  const isAuthorized = hasValidToken || Boolean(admin);

  if (!config.catalogFeedToken && !admin) {
    if (process.env.META_CATALOG_FEED_REQUIRE_TOKEN === 'true') {
      return NextResponse.json(
        { error: 'META_CATALOG_FEED_TOKEN is required' },
        { status: 503 }
      );
    }
    if (process.env.NODE_ENV === 'production') {
      console.warn('[MetaCatalogFeed] META_CATALOG_FEED_TOKEN is unset; set it to enforce token-protected feed access.');
    }
  }

  if (config.catalogFeedToken && !isAuthorized) {
    return NextResponse.json({ error: 'Invalid catalog feed token' }, { status: 401 });
  }

  const refresh = request.nextUrl.searchParams.get('refresh') === 'true' && isAuthorized;
  const csv = refresh
    ? await buildCatalogCsv()
    : await cacheGetOrSet(CATALOG_FEED_CACHE_KEY, () => buildCatalogCsv(), CATALOG_FEED_CACHE_TTL);

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'inline; filename="minsah-meta-catalog.csv"',
      'Cache-Control': config.catalogFeedToken
        ? 'private, no-store'
        : 'public, max-age=900, stale-while-revalidate=1800',
    },
  });
}
