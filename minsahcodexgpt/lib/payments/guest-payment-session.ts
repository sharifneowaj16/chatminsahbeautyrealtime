import 'server-only';
import crypto from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { tryGetDomainSecretKey } from '@/lib/security/domain-secrets';

export const GUEST_PAYMENT_SESSION_COOKIE = 'mb_guest_pay_session';
export const GUEST_PAYMENT_SESSION_TTL_SECONDS = 30 * 60; // 30 min (covers 15-min payment window + retries)

type GuestPaymentSessionPayload = {
  v: 'v1';
  purpose: 'guest_payment_session';
  orderId: string;
  userId: string;
  exp: number;
};

function getGuestPaymentSecret(): Buffer | null {
  return tryGetDomainSecretKey('guest-payment-session');
}

function sign(encoded: string, secret: Buffer): string {
  return crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function createGuestPaymentSessionToken(params: {
  orderId: string;
  userId: string;
  ttlSeconds?: number;
}): string | null {
  const secret = getGuestPaymentSecret();
  if (!secret || !params.orderId || !params.userId) return null;

  const payload: GuestPaymentSessionPayload = {
    v: 'v1',
    purpose: 'guest_payment_session',
    orderId: params.orderId,
    userId: params.userId,
    exp: Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? GUEST_PAYMENT_SESSION_TTL_SECONDS),
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = sign(encoded, secret);
  return `${encoded}.${signature}`;
}

export function verifyGuestPaymentSessionToken(params: {
  token: string | null | undefined;
  orderId: string;
}): { ok: true; userId: string } | { ok: false } {
  const secret = getGuestPaymentSecret();
  if (!secret || !params.token || !params.orderId) return { ok: false };

  const [encoded, signature] = params.token.split('.');
  if (!encoded || !signature) return { ok: false };

  const expected = sign(encoded, secret);
  if (!safeEqual(signature, expected)) return { ok: false };

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as GuestPaymentSessionPayload;
    if (
      payload.v !== 'v1' ||
      payload.purpose !== 'guest_payment_session' ||
      payload.orderId !== params.orderId ||
      !payload.userId ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      return { ok: false };
    }
    return { ok: true, userId: payload.userId };
  } catch {
    return { ok: false };
  }
}

export function attachGuestPaymentSessionCookie(
  response: NextResponse,
  params: { orderId: string; userId: string },
): NextResponse {
  const token = createGuestPaymentSessionToken(params);
  if (!token) return response;

  response.cookies.set(GUEST_PAYMENT_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: GUEST_PAYMENT_SESSION_TTL_SECONDS,
  });
  return response;
}

/**
 * Resolves the authorized owner userId for online payment summary/create routes.
 * Prefers authenticated session; falls back to an order-bound HttpOnly guest payment cookie
 * issued by POST /api/orders when a guest selects bKash or Nagad.
 */
export async function resolvePaymentOwnerUserId(
  request: NextRequest,
  orderId: string,
): Promise<string | null> {
  const { getAuthenticatedUserId } = await import('@/app/api/auth/_utils');
  const authUserId = await getAuthenticatedUserId(request);
  if (authUserId) return authUserId;

  const cookieToken = request.cookies.get(GUEST_PAYMENT_SESSION_COOKIE)?.value;
  const verified = verifyGuestPaymentSessionToken({ token: cookieToken, orderId });
  return verified.ok ? verified.userId : null;
}
