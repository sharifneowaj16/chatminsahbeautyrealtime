// app/api/img/route.ts
//
// MinIO image proxy — serves verified raster images with strict SSRF, timeout, and size caps.

import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

const CACHE_TTL = 60 * 60 * 24 * 365;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15MB cap
const UPSTREAM_TIMEOUT_MS = 10_000;

const ALLOWED_HOSTS = new Set([
  'minio.minsahbeauty.cloud',
  'storage.minsahbeauty.cloud',
  'minsahbeauty.cloud',
]);

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

function isAllowedImageUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function readBoundedResponse(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declaredLength = Number.parseInt(response.headers.get('content-length') || '0', 10);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return null;
  }
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    return buf.length <= maxBytes ? buf : null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks);
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const imageUrl = searchParams.get('url');

  if (!imageUrl) {
    return new NextResponse('Missing url param', { status: 400 });
  }

  const parsed = isAllowedImageUrl(imageUrl);
  if (!parsed) {
    return new NextResponse('Forbidden or invalid image URL', { status: 403 });
  }

  try {
    let currentUrl = parsed;
    let upstream: Response | null = null;

    // Follow at most 1 redirect, re-validating the target against ALLOWED_HOSTS + https:
    for (let hop = 0; hop < 2; hop++) {
      const res = await fetch(currentUrl.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        next: { revalidate: 60 },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === 1) {
          return new NextResponse('Redirect blocked', { status: 403 });
        }
        let nextRaw: string;
        try {
          nextRaw = new URL(location, currentUrl).toString();
        } catch {
          return new NextResponse('Invalid redirect URL', { status: 403 });
        }
        const nextAllowed = isAllowedImageUrl(nextRaw);
        if (!nextAllowed) {
          return new NextResponse('Forbidden redirect host', { status: 403 });
        }
        currentUrl = nextAllowed;
        continue;
      }

      upstream = res;
      break;
    }

    if (!upstream) {
      return new NextResponse('Upstream error', { status: 502 });
    }

    if (!upstream.ok) {
      return new NextResponse('Upstream error', { status: upstream.status });
    }

    const rawContentType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIME.has(rawContentType)) {
      return new NextResponse('Unsupported upstream media type', { status: 415 });
    }

    const buffer = await readBoundedResponse(upstream, MAX_IMAGE_BYTES);
    if (!buffer) {
      return new NextResponse('Image too large', { status: 413 });
    }

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': rawContentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': `public, max-age=${CACHE_TTL}, immutable`,
        'Surrogate-Control': `max-age=${CACHE_TTL}`,
        'ETag': upstream.headers.get('etag') || `"${Date.now()}"`,
        'Vary': 'Accept',
      },
    });
  } catch (err) {
    console.error('[img proxy] fetch error:', err);
    return new NextResponse('Proxy error', { status: 502 });
  }
}
