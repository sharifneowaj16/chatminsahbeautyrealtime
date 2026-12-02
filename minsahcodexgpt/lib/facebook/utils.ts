/**
 * Facebook Tracking Utilities
 * Production-grade helper functions for CAPI & Pixel
 */

import crypto from 'crypto';

/**
 * Generate UUID v4 for event deduplication
 * CRITICAL: Same eventID must be used for Pixel (client) and CAPI (server)
 */
export function generateEventId(): string {
  return crypto.randomUUID();
}

/**
 * SHA-256 hash for PII (Personal Identifiable Information)
 * Meta requires all PII to be hashed before sending via CAPI
 *
 * @param value - Raw PII value (email, phone, name, etc.)
 * @returns Lowercase SHA-256 hash or undefined if input is invalid
 */
export function hashSHA256(value: string | undefined | null): string | undefined {
  if (!value || typeof value !== 'string') return undefined;

  // Normalize: trim whitespace, convert to lowercase
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;

  // Create SHA-256 hash
  return crypto
    .createHash('sha256')
    .update(normalized)
    .digest('hex')
    .toLowerCase();
}

/**
 * Normalize and hash email
 * Removes spaces, converts to lowercase, then hashes
 */
export function normalizeEmail(email: string | undefined | null): string | undefined {
  if (!email) return undefined;
  const normalized = email.trim().toLowerCase().replace(/\s/g, '');
  return normalized || undefined;
}

export function hashEmail(email: string | undefined | null): string | undefined {
  const normalized = normalizeEmail(email);
  return hashSHA256(normalized);
}

/**
 * Normalize and hash phone number.
 * Bangladesh numbers are normalized to E.164, for example 017... -> +88017...
 */
export function normalizeBangladeshPhone(phone: string | undefined | null): string | undefined {
  if (!phone) return undefined;
  let digits = phone.replace(/\D/g, '');
  if (!digits) return undefined;

  if (digits.startsWith('00880')) {
    digits = digits.slice(2);
  }

  if (digits.startsWith('8801') && digits.length === 13) {
    return `+${digits}`;
  }

  if (digits.startsWith('01') && digits.length === 11) {
    return `+88${digits}`;
  }

  if (digits.startsWith('1') && digits.length === 10) {
    return `+880${digits}`;
  }

  return digits;
}

export function hashPhone(phone: string | undefined | null): string | undefined {
  const normalized = normalizeBangladeshPhone(phone);
  const metaDigitsOnly = normalized ? normalized.replace(/^\+/, '') : undefined;
  return hashSHA256(metaDigitsOnly);
}

/**
 * Get Facebook click ID from _fbc cookie
 * Format: fb.{subdomain_index}.{creation_time}.{fbclid}
 */
export function extractFbc(cookies: string | undefined): string | undefined {
  if (!cookies) return undefined;
  const match = cookies.match(/_fbc=([^;]+)/);
  return match ? match[1] : undefined;
}

/**
 * Get Facebook browser ID from _fbp cookie
 * Format: fb.{subdomain_index}.{creation_time}.{random}
 */
export function extractFbp(cookies: string | undefined): string | undefined {
  if (!cookies) return undefined;
  const match = cookies.match(/_fbp=([^;]+)/);
  return match ? match[1] : undefined;
}

/**
 * Get client IP address from request headers
 * Handles proxies, load balancers, and Vercel deployment
 */
export function getClientIp(headers: Headers): string | undefined {
  // Check common proxy headers in order of precedence
  const forwardedFor = headers.get('x-forwarded-for');
  if (forwardedFor) {
    // x-forwarded-for may contain multiple IPs (client, proxy1, proxy2)
    // The first one is the original client IP
    return forwardedFor.split(',')[0].trim();
  }

  const cfIp = headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const trueClientIp = headers.get('true-client-ip')?.trim();
  if (trueClientIp) return trueClientIp;

  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  const vercelIp = headers.get('x-vercel-forwarded-for')?.trim();
  if (vercelIp) return vercelIp;

  // Fallback (should rarely be used in production)
  return undefined;
}

/**
 * Validate Facebook Pixel ID format
 * Should be a numeric string (e.g., "1234567890123456")
 */
export function validatePixelId(pixelId: string | undefined): boolean {
  if (!pixelId) return false;
  return /^\d{15,16}$/.test(pixelId);
}

/**
 * Validate Facebook Access Token format
 * Basic validation - real validation happens server-side with Meta API
 */
export function validateAccessToken(token: string | undefined): boolean {
  if (!token) return false;

  const normalized = token.trim();
  if (normalized.length < 30) return false;

  // Avoid false-blocking valid Meta system-user tokens. Meta tokens can include
  // punctuation such as dots/pipes/colons depending on token family, while real
  // validation still happens at Graph API send time. Keep this as a local
  // placeholder/shape guard only.
  if (/^(test|demo|placeholder|changeme|your[_-]?token|replace[_-]?me)$/i.test(normalized)) {
    return false;
  }

  return /^[A-Za-z0-9._|:-]+$/.test(normalized);
}

/**
 * Create idempotency key for preventing duplicate Purchase events
 * Combines order ID with timestamp to ensure uniqueness
 */
export function createIdempotencyKey(orderId: string): string {
  const timestamp = Date.now();
  return `${orderId}_${timestamp}`;
}

/**
 * Sanitize URL for event_source_url
 * Removes sensitive query parameters
 */
export function sanitizeUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    // Remove sensitive params like email, token, etc.
    const sensitiveParams = [
      'email',
      'phone',
      'token',
      'bpt',
      'access_token',
      'signature',
      'sig',
      'password',
      'key',
      'secret',
    ];
    sensitiveParams.forEach(param => {
      urlObj.searchParams.delete(param);
    });
    return urlObj.toString();
  } catch {
    return url;
  }
}

/**
 * Format currency to 2 decimal places for Meta
 * Ensures consistent formatting regardless of input
 */
export function formatCurrency(value: number | string | undefined): number | undefined {
  if (value === undefined || value === null) return undefined;
  const num = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(num)) return undefined;
  return Math.round(num * 100) / 100; // Round to 2 decimals
}

/**
 * Convert product data to Meta's contents format
 */
export function formatContents(
  items: Array<{ id: string; quantity: number; price: number }>
): Array<{ id: string; quantity: number; item_price: number }> {
  return items.map(item => ({
    id: item.id,
    quantity: item.quantity,
    item_price: formatCurrency(item.price) || 0,
  }));
}
