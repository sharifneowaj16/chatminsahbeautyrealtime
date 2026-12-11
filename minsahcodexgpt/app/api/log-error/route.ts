import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/cache/redis';
import { getTrustedClientIp } from '@/lib/security/client-ip';

const logger = createLogger('client-error');
const MAX_BODY_BYTES = 16 * 1024; // 16KB

function sanitizeLogField(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen) || undefined;
}

export async function POST(request: NextRequest) {
  try {
    const ip = getTrustedClientIp(request);
    const rateLimit = await checkRateLimit(`log-error:ip:${ip}`, 20, 60);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { received: false, error: 'Too many error reports' },
        { status: 429, headers: { 'Retry-After': String(rateLimit.resetIn) } }
      );
    }

    const declaredLen = Number.parseInt(request.headers.get('content-length') || '0', 10);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
      return NextResponse.json({ received: false, error: 'Payload too large' }, { status: 413 });
    }

    const rawText = await request.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ received: false, error: 'Payload too large' }, { status: 413 });
    }

    const body = JSON.parse(rawText) as Record<string, unknown>;

    logger.error('Client-side error', {
      message: sanitizeLogField(body?.message, 500),
      stack: sanitizeLogField(body?.stack, 2000),
      componentStack: sanitizeLogField(body?.componentStack, 1500),
      timestamp: sanitizeLogField(body?.timestamp, 64),
      url: sanitizeLogField(body?.url, 500),
      userAgent: sanitizeLogField(request.headers.get('user-agent'), 300),
    });

    return NextResponse.json({ received: true }, { status: 200 });
  } catch {
    return NextResponse.json({ received: false }, { status: 400 });
  }
}
