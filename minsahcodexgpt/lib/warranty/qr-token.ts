import 'server-only';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { getDomainSecretKey } from '@/lib/security/domain-secrets';

const DEFAULT_WARRANTY_TTL_DAYS = 365;
const MIN_WARRANTY_TTL_DAYS = 1;
const MAX_WARRANTY_TTL_DAYS = 1825; // 5 years max

export interface WarrantyTokenPayload {
  orderId: string;
  orderNumber: string;
  itemId?: string;
  version?: number;
  expiresAt?: number;
}

export interface WarrantyTokenVerificationResult {
  valid: boolean;
  orderId?: string;
  orderNumber?: string;
  itemId?: string;
  version?: number;
  expiresAt?: string;
  expired?: boolean;
  revoked?: boolean;
  error?: string;
}

function readBoundedPositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getWarrantyTokenCurrentVersion(): number {
  return readBoundedPositiveInt(process.env.WARRANTY_QR_CURRENT_VERSION, 1, 1, 999999);
}

export function getWarrantyTokenMinVersion(): number {
  return readBoundedPositiveInt(process.env.WARRANTY_QR_MIN_VERSION, 1, 1, 999999);
}

export function getWarrantyTokenDefaultTtlSeconds(): number {
  const days = readBoundedPositiveInt(
    process.env.WARRANTY_QR_TTL_DAYS,
    DEFAULT_WARRANTY_TTL_DAYS,
    MIN_WARRANTY_TTL_DAYS,
    MAX_WARRANTY_TTL_DAYS,
  );
  return days * 24 * 60 * 60;
}

function hmacV2(value: string): string {
  return crypto
    .createHmac('sha256', getDomainSecretKey('warranty-qr'))
    .update(value)
    .digest('base64url')
    .slice(0, 32);
}

function hmacLegacyV1(value: string): string | null {
  const legacySecret =
    process.env.WARRANTY_QR_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim();
  if (!legacySecret) return null;
  return crypto
    .createHmac('sha256', legacySecret)
    .update(value)
    .digest('base64url')
    .slice(0, 16);
}

function constantTimeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Generates a tamper-proof, expiring, versioned v2 token for Order Slip + Warranty QR access.
 * Format: base64url("v2:<version>:<orderId>:<orderNumber>:<itemId>:<expUnixSec>").<32-char HMAC>
 */
export function generateOrderWarrantyToken({
  orderId,
  orderNumber,
  itemId = 'all',
  ttlSeconds,
  version,
}: {
  orderId: string;
  orderNumber: string;
  itemId?: string;
  ttlSeconds?: number;
  version?: number;
}): string {
  const cleanOrderId = String(orderId || '').trim().replace(/:/g, '');
  const cleanOrderNumber = String(orderNumber || '').trim().replace(/:/g, '');
  const cleanItemId = String(itemId || 'all').trim().replace(/:/g, '') || 'all';

  const effectiveVersion =
    typeof version === 'number' && Number.isInteger(version) && version >= 1
      ? version
      : getWarrantyTokenCurrentVersion();
  const effectiveTtlSeconds =
    typeof ttlSeconds === 'number' && Number.isFinite(ttlSeconds) && ttlSeconds > 0
      ? Math.trunc(ttlSeconds)
      : getWarrantyTokenDefaultTtlSeconds();
  const expUnixSec = Math.floor(Date.now() / 1000) + effectiveTtlSeconds;

  const payloadString = `v2:${effectiveVersion}:${cleanOrderId}:${cleanOrderNumber}:${cleanItemId}:${expUnixSec}`;
  const encodedPayload = Buffer.from(payloadString, 'utf-8').toString('base64url');
  const signature = hmacV2(payloadString);

  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies a warranty QR token, enforcing HMAC integrity, revocation version, and expiry timestamp.
 */
export function verifyOrderWarrantyToken(
  token: string,
  nowMs: number = Date.now(),
): WarrantyTokenVerificationResult {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Token is missing' };
  }

  const parts = token.split('.');
  const [encodedPayload, signature] = parts;
  if (parts.length !== 2 || !encodedPayload || !signature) {
    return { valid: false, error: 'Malformed token structure' };
  }

  try {
    const payloadString = Buffer.from(encodedPayload, 'base64url').toString('utf-8');

    // v2 format: v2:<version>:<orderId>:<orderNumber>:<itemId>:<expUnixSec>
    if (payloadString.startsWith('v2:')) {
      const expectedSignature = hmacV2(payloadString);
      if (!constantTimeEqual(signature, expectedSignature)) {
        return { valid: false, error: 'Invalid or tampered token' };
      }

      const segments = payloadString.split(':');
      if (segments.length !== 6) {
        return { valid: false, error: 'Malformed v2 token payload' };
      }

      const [, versionStr, orderId, orderNumber, itemId, expStr] = segments;
      const version = Number.parseInt(versionStr, 10);
      const expUnixSec = Number.parseInt(expStr, 10);

      if (!orderId || !orderNumber || !Number.isFinite(version) || !Number.isFinite(expUnixSec)) {
        return { valid: false, error: 'Token missing required order references or expiry' };
      }

      const minVersion = getWarrantyTokenMinVersion();
      if (version < minVersion) {
        return {
          valid: false,
          revoked: true,
          version,
          error: 'QR verification token has been revoked',
        };
      }

      const nowSec = Math.floor(nowMs / 1000);
      if (nowSec > expUnixSec) {
        return {
          valid: false,
          expired: true,
          version,
          expiresAt: new Date(expUnixSec * 1000).toISOString(),
          error: 'QR verification token has expired',
        };
      }

      return {
        valid: true,
        orderId,
        orderNumber,
        itemId: itemId === 'all' ? undefined : itemId,
        version,
        expiresAt: new Date(expUnixSec * 1000).toISOString(),
      };
    }

    // Legacy v1 tokens have no expiry and are rejected by default.
    // Set ALLOW_LEGACY_WARRANTY_QR=true only during a temporary grace window for already-printed labels.
    if (process.env.ALLOW_LEGACY_WARRANTY_QR === 'true') {
      const expectedLegacy = hmacLegacyV1(payloadString);
      if (!expectedLegacy || !constantTimeEqual(signature, expectedLegacy)) {
        return { valid: false, error: 'Invalid or tampered token' };
      }

      const [orderId, orderNumber, itemId] = payloadString.split(':');
      if (!orderId || !orderNumber) {
        return { valid: false, error: 'Token missing required order references' };
      }

      return {
        valid: true,
        orderId,
        orderNumber,
        itemId: itemId === 'all' ? undefined : itemId,
        version: 0,
      };
    }

    return {
      valid: false,
      expired: true,
      error: 'Legacy non-expiring QR token is no longer accepted. Please request a fresh verification slip.',
    };
  } catch {
    return { valid: false, error: 'Failed to decode token payload' };
  }
}

/**
 * Returns the full scannable URL pointing to minsahbeauty.cloud/q/<token>
 */
export function getOrderWarrantyUrl(token: string): string {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://minsahbeauty.cloud').replace(/\/$/, '');
  return `${baseUrl}/q/${token}`;
}

/**
 * Generates base64 data URL for QR Code (Thermal-friendly, high-contrast, pure black/white)
 */
export async function generateQrDataUrl(text: string, size = 180): Promise<string> {
  return QRCode.toDataURL(text, {
    margin: 1,
    width: size,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#ffffff',
    },
  });
}
