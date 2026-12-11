import type { NextRequest } from 'next/server';

type HeaderLike =
  | Headers
  | Record<string, string | string[] | undefined | unknown>
  | undefined;

function readHeader(headers: HeaderLike, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    const val = (headers as Headers).get(name);
    return val ? val.trim() : null;
  }
  const rec = headers as Record<string, unknown>;
  const raw = rec[name] ?? rec[name.toLowerCase()];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0].trim()) {
    return raw[0].trim();
  }
  return null;
}

function sanitizeIp(raw: string | null): string | null {
  if (!raw) return null;
  let cleaned = raw.trim().replace(/^[|]$/g, '');
  if (cleaned.includes('.') && cleaned.includes(':')) {
    cleaned = cleaned.split(':')[0];
  }
  if (!cleaned || cleaned.length > 64) return null;
  if (!/^[a-fA-F0-9:.]+$/.test(cleaned)) return null;
  return cleaned.toLowerCase();
}

export function getTrustedClientIpFromHeaders(headers: HeaderLike): string {
  const trustCloudflare =
    process.env.TRUST_CLOUDFLARE_HEADERS === 'true' ||
    Boolean(readHeader(headers, 'cf-ray'));

  if (trustCloudflare) {
    const cfIp = sanitizeIp(readHeader(headers, 'cf-connecting-ip'));
    if (cfIp) return cfIp;
  }

  const realIp = sanitizeIp(readHeader(headers, 'x-real-ip'));
  if (realIp) return realIp;

  const xff = readHeader(headers, 'x-forwarded-for');
  if (xff) {
    const hops = xff
      .split(',')
      .map((part) => sanitizeIp(part))
      .filter((v): v is string => Boolean(v));
    if (hops.length > 0) {
      const parsedHops = Number.parseInt(process.env.TRUSTED_PROXY_HOPS || '1', 10);
      const trustedHops = Number.isFinite(parsedHops) && parsedHops >= 1 ? parsedHops : 1;
      const idx = Math.max(0, hops.length - trustedHops);
      return hops[idx];
    }
  }

  return 'unknown';
}

export function getTrustedClientIp(request: NextRequest): string {
  return getTrustedClientIpFromHeaders(request.headers);
}
