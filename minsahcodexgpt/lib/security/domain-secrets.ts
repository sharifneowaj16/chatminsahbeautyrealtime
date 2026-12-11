import 'server-only';
import crypto from 'node:crypto';

export type SecuritySecretDomain =
  | 'phone-otp'
  | 'password-reset'
  | 'warranty-qr'
  | 'guest-payment-session'
  | 'admin-2fa-encryption'
  | 'admin-2fa-challenge';

const DOMAIN_ENV_MAP: Record<SecuritySecretDomain, readonly string[]> = {
  'phone-otp': ['OTP_TOKEN_SECRET'],
  'password-reset': ['PASSWORD_RESET_TOKEN_SECRET'],
  'warranty-qr': ['WARRANTY_QR_SECRET'],
  'guest-payment-session': ['GUEST_PAYMENT_SESSION_SECRET', 'PAYMENT_WEBHOOK_SECRET'],
  'admin-2fa-encryption': ['ADMIN_2FA_SECRET_KEY'],
  'admin-2fa-challenge': ['ADMIN_2FA_CHALLENGE_SECRET', 'ADMIN_2FA_SECRET_KEY'],
};

const warnedDomains = new Set<string>();

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';
}

function deriveDomainKey(ikm: string, salt: string, domain: SecuritySecretDomain): Buffer {
  return Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(ikm, 'utf8'), Buffer.from(salt, 'utf8'), Buffer.from(`minsah:${domain}:v1`, 'utf8'), 32),
  );
}

/**
 * Returns an isolated 32-byte cryptographic key for a specific security domain.
 *
 * Security guarantees:
 * 1. Prefers the domain's dedicated environment variable (e.g. OTP_TOKEN_SECRET, WARRANTY_QR_SECRET).
 * 2. Even when falling back to a shared master secret (unless STRICT_DOMAIN_SECRETS=true),
 *    derives an independent key via HKDF-SHA256 so two subsystems NEVER share the same HMAC/AES key
 *    and a signature from one domain can never forge tokens in another domain.
 * 3. When STRICT_DOMAIN_SECRETS=true in production, refuses fallback and throws if dedicated env var is missing.
 */
export function getDomainSecretKey(domain: SecuritySecretDomain): Buffer {
  const dedicatedNames = DOMAIN_ENV_MAP[domain];

  for (const envName of dedicatedNames) {
    const val = process.env[envName]?.trim();
    if (val) {
      return deriveDomainKey(val, 'minsah-dedicated-domain-key-v1', domain);
    }
  }

  const strictMode = process.env.STRICT_DOMAIN_SECRETS === 'true';
  if (isProductionRuntime() && strictMode) {
    throw new Error(
      `DOMAIN_SECRET_MISSING: ${dedicatedNames[0]} must be explicitly configured when STRICT_DOMAIN_SECRETS=true`,
    );
  }

  const masterFallback =
    process.env.AUTH_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim();

  if (masterFallback) {
    if (isProductionRuntime() && !warnedDomains.has(domain)) {
      warnedDomains.add(domain);
      console.warn(
        `[Security] ${dedicatedNames[0]} is not set; using HKDF domain-separated key derived for "${domain}". Configure ${dedicatedNames[0]} in production for full key isolation.`,
      );
    }
    return deriveDomainKey(masterFallback, 'minsah-hkdf-domain-fallback-v1', domain);
  }

  if (isProductionRuntime()) {
    throw new Error(
      `DOMAIN_SECRET_MISSING: Configure ${dedicatedNames[0]} in production environment variables.`,
    );
  }

  return deriveDomainKey(
    `dev-only-minsah-${domain}-ephemeral-secret`,
    'minsah-dev-domain-key-v1',
    domain,
  );
}

/**
 * Same as getDomainSecretKey, returning null instead of throwing when no secret is configured in production.
 */
export function tryGetDomainSecretKey(domain: SecuritySecretDomain): Buffer | null {
  try {
    return getDomainSecretKey(domain);
  } catch {
    return null;
  }
}
