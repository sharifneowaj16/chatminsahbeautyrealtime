import { NextResponse, type NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { checkRateLimit } from '@/lib/cache/redis';
import { getTrustedClientIp } from '@/lib/security/client-ip';
import {
  getBangladeshPhoneVariations,
  normalizeBangladeshPhoneNumber,
} from '@/lib/phone';
import { consumePhoneOtpProof } from '@/lib/auth/phone-otp';

const COD_PAYMENT_METHOD_VALUES = [
  'cod',
  'COD',
  'cash_on_delivery',
  'CASH_ON_DELIVERY',
];

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export type OrderGuardResult =
  | {
      allowed: true;
      ip: string;
    }
  | {
      allowed: false;
      ip: string;
      status: number;
      code:
        | 'ORDER_RATE_LIMITED'
        | 'GUEST_COD_RATE_LIMITED'
        | 'COD_VELOCITY_LIMIT'
        | 'COD_OTP_REQUIRED'
        | 'COD_OTP_INVALID';
      error: string;
      retryAfter?: number;
    };

/**
 * Coarse per-IP burst limiter for order creation endpoints.
 * Must run before guest user creation so scripted floods cannot pollute the User table.
 */
export async function checkOrderCreationIpRateLimit(
  request: NextRequest,
): Promise<OrderGuardResult> {
  const ip = getTrustedClientIp(request);
  const ipLimit15m = readPositiveIntEnv('ORDER_CREATE_IP_LIMIT_15M', 12);

  const ipRate = await checkRateLimit(`order-create:ip:15m:${ip}`, ipLimit15m, 900);
  if (!ipRate.allowed) {
    const retryAfter = Math.max(1, Math.ceil(ipRate.resetIn));
    return {
      allowed: false,
      ip,
      status: 429,
      code: 'ORDER_RATE_LIMITED',
      error:
        'Too many order attempts from your network. Please wait a few minutes and try again.',
      retryAfter,
    };
  }

  return { allowed: true, ip };
}

/**
 * Multi-layer anti-abuse guard for Guest COD orders:
 * 1. Tight per-IP rate limits (15m & 24h) via Redis with in-memory fallback.
 * 2. Per-normalized-phone rate limits (15m & 24h).
 * 3. DB-backed active PENDING COD velocity guard (survives restarts & Redis outages).
 * 4. Optional strict OTP enforcement when REQUIRE_GUEST_COD_OTP=true.
 */
export async function enforceGuestCodOrderGuard(params: {
  ip: string;
  isAuthenticated: boolean;
  isCodOrder: boolean;
  phone?: string | null;
  otpProof?: string | null;
}): Promise<OrderGuardResult> {
  const { ip, isAuthenticated, isCodOrder, phone, otpProof } = params;

  if (!isCodOrder) {
    return { allowed: true, ip };
  }

  const normalizedPhone = normalizeBangladeshPhoneNumber(phone);

  // Unauthenticated Guest COD checks
  if (!isAuthenticated) {
    const guestIpLimit15m = readPositiveIntEnv('GUEST_COD_IP_LIMIT_15M', 5);
    const guestIpLimit24h = readPositiveIntEnv('GUEST_COD_IP_LIMIT_24H', 15);
    const guestPhoneLimit15m = readPositiveIntEnv('GUEST_COD_PHONE_LIMIT_15M', 3);
    const guestPhoneLimit24h = readPositiveIntEnv('GUEST_COD_PHONE_LIMIT_24H', 6);

    const [ip15m, ip24h] = await Promise.all([
      checkRateLimit(`guest-cod:ip:15m:${ip}`, guestIpLimit15m, 900),
      checkRateLimit(`guest-cod:ip:24h:${ip}`, guestIpLimit24h, 86400),
    ]);

    if (!ip15m.allowed || !ip24h.allowed) {
      const retryAfter = Math.max(1, Math.ceil(!ip15m.allowed ? ip15m.resetIn : ip24h.resetIn));
      return {
        allowed: false,
        ip,
        status: 429,
        code: 'GUEST_COD_RATE_LIMITED',
        error:
          'Too many Cash on Delivery orders from your network. Please wait before placing another COD order, or pay online via bKash/Nagad.',
        retryAfter,
      };
    }

    if (normalizedPhone) {
      const [phone15m, phone24h] = await Promise.all([
        checkRateLimit(`guest-cod:phone:15m:${normalizedPhone}`, guestPhoneLimit15m, 900),
        checkRateLimit(`guest-cod:phone:24h:${normalizedPhone}`, guestPhoneLimit24h, 86400),
      ]);

      if (!phone15m.allowed || !phone24h.allowed) {
        const retryAfter = Math.max(
          1,
          Math.ceil(!phone15m.allowed ? phone15m.resetIn : phone24h.resetIn),
        );
        return {
          allowed: false,
          ip,
          status: 429,
          code: 'GUEST_COD_RATE_LIMITED',
          error:
            'Too many Cash on Delivery orders for this phone number. Please wait before placing another order, or pay online via bKash/Nagad.',
          retryAfter,
        };
      }
    }

    // Optional strict OTP mode (env-gated so existing guest checkout UX stays intact unless enabled)
    if (process.env.REQUIRE_GUEST_COD_OTP === 'true') {
      const trimmedProof = typeof otpProof === 'string' ? otpProof.trim() : '';
      if (!normalizedPhone || !trimmedProof) {
        return {
          allowed: false,
          ip,
          status: 403,
          code: 'COD_OTP_REQUIRED',
          error:
            'Phone OTP verification is required for guest Cash on Delivery orders.',
        };
      }

      const verifiedProof = await consumePhoneOtpProof(normalizedPhone, trimmedProof);
      if (!verifiedProof) {
        return {
          allowed: false,
          ip,
          status: 403,
          code: 'COD_OTP_INVALID',
          error:
            'Phone verification expired or invalid. Please verify your phone number again.',
        };
      }
    }
  }

  // DB-backed active PENDING COD velocity guard (applies to guests strictly, and higher ceiling for logged-in users)
  if (normalizedPhone) {
    const phoneVariations = getBangladeshPhoneVariations(normalizedPhone);
    const maxPending30m = isAuthenticated
      ? readPositiveIntEnv('AUTH_COD_PENDING_30M_MAX', 4)
      : readPositiveIntEnv('GUEST_COD_PENDING_30M_MAX', 2);
    const maxPending24h = isAuthenticated
      ? readPositiveIntEnv('AUTH_COD_PENDING_24H_MAX', 6)
      : readPositiveIntEnv('GUEST_COD_PENDING_24H_MAX', 3);

    const nowMs = Date.now();
    const thirtyMinAgo = new Date(nowMs - 30 * 60 * 1000);
    const twentyFourHoursAgo = new Date(nowMs - 24 * 60 * 60 * 1000);

    const baseWhere = {
      status: 'PENDING' as const,
      paymentMethod: { in: COD_PAYMENT_METHOD_VALUES },
      OR: [
        { shippingAddress: { phone: { in: phoneVariations } } },
        { user: { phone: { in: phoneVariations } } },
      ],
    };

    try {
      const [pendingLast30m, pendingLast24h] = await Promise.all([
        prisma.order.count({
          where: { ...baseWhere, createdAt: { gte: thirtyMinAgo } },
        }),
        prisma.order.count({
          where: { ...baseWhere, createdAt: { gte: twentyFourHoursAgo } },
        }),
      ]);

      if (pendingLast30m >= maxPending30m || pendingLast24h >= maxPending24h) {
        return {
          allowed: false,
          ip,
          status: 429,
          code: 'COD_VELOCITY_LIMIT',
          error:
            'You already have multiple pending Cash on Delivery orders on this phone number. Please wait for confirmation or complete checkout with bKash/Nagad.',
          retryAfter: pendingLast30m >= maxPending30m ? 1800 : 3600,
        };
      }
    } catch (err) {
      // Fail open on unexpected DB count error only after rate limiters have passed
      console.error('[CodOrderGuard] Pending COD velocity check failed:', err);
    }
  }

  return { allowed: true, ip };
}

export function buildOrderGuardErrorResponse(
  result: Extract<OrderGuardResult, { allowed: false }>,
): NextResponse {
  const headers: Record<string, string> = {};
  if (result.retryAfter && result.retryAfter > 0) {
    headers['Retry-After'] = String(result.retryAfter);
  }

  return NextResponse.json(
    {
      error: result.error,
      code: result.code,
      ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}),
    },
    {
      status: result.status,
      headers,
    },
  );
}
