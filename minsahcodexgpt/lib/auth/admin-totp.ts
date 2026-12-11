import 'server-only';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import prisma from '@/lib/prisma';
import { redis } from '@/lib/cache/redis';
import { toPrismaInputJson } from '@/lib/prisma-json';
import { getDomainSecretKey } from '@/lib/security/domain-secrets';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const CHALLENGE_TTL_SECONDS = 5 * 60; // 5 minutes
const ADMIN_2FA_CONFIG_PREFIX = 'admin_2fa:';

// In-memory replay guard fallback when Redis is unavailable
const memoryUsedSteps = new Map<string, number>();

export interface StoredAdminTwoFactorConfig {
  enabled: boolean;
  encryptedSecret?: string | null;
  pendingEncryptedSecret?: string | null;
  backupCodeHashes?: string[];
  enrolledAt?: string | null;
  updatedAt: string;
}

export interface EffectiveAdminTwoFactorState {
  enabled: boolean;
  envEnforced: boolean;
  enrolledAt: string | null;
  backupCodesRemaining: number;
  hasPendingSetup: boolean;
}

function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/g, '').replace(/[\s-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error('INVALID_BASE32_SECRET');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generates a cryptographically strong 160-bit Base32 TOTP secret (RFC 6238).
 */
export function generateTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

/**
 * Computes a 6-digit RFC 6238 / RFC 4226 TOTP code for a given Base32 secret and timestamp.
 */
export function generateTotpCode(
  secretBase32: string,
  timestampMs: number = Date.now(),
): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);

  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

function safeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Verifies a 6-digit TOTP code across [-windowSteps, +windowSteps] (default +/-30s clock drift).
 */
export function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  windowSteps = 1,
  timestampMs: number = Date.now(),
): { valid: true; step: number } | { valid: false } {
  const normalized = rawCode.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false };
  }

  const baseStep = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const step = baseStep + delta;
    const expected = generateTotpCode(secretBase32, step * TOTP_PERIOD_SECONDS * 1000);
    if (safeStringEqual(normalized, expected)) {
      return { valid: true, step };
    }
  }

  return { valid: false };
}

export function buildTotpOtpAuthUri(params: {
  email: string;
  secret: string;
  issuer?: string;
}): string {
  const issuer = params.issuer || 'Minsah Beauty Admin';
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(params.email.trim().toLowerCase())}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

function encryptTotpSecret(secretBase32: string): string {
  const key = getDomainSecretKey('admin-2fa-encryption');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptTotpSecret(stored: string): string | null {
  try {
    const parts = stored.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const [, ivB64, tagB64, dataB64] = parts;
    const key = getDomainSecretKey('admin-2fa-encryption');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivB64, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

function hashBackupCode(adminId: string, rawCode: string): string {
  const normalized = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return crypto
    .createHmac('sha256', getDomainSecretKey('admin-2fa-encryption'))
    .update(`backup:${adminId}:${normalized}`)
    .digest('hex');
}

function generateBackupCodes(count = 8): string[] {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    let part1 = '';
    let part2 = '';
    for (let j = 0; j < 4; j++) {
      part1 += chars[crypto.randomInt(0, chars.length)];
      part2 += chars[crypto.randomInt(0, chars.length)];
    }
    codes.push(`${part1}-${part2}`);
  }
  return codes;
}

async function consumeTotpReplayStep(adminId: string, step: number): Promise<boolean> {
  const key = `admin-totp:used:${adminId}:${step}`;
  const ttlSeconds = TOTP_PERIOD_SECONDS * 3; // 90s covers +/-1 step window

  if (redis) {
    try {
      const result = await redis.set(key, '1', 'EX', ttlSeconds, 'NX');
      return result === 'OK';
    } catch {
      // Fall through to in-memory replay guard
    }
  }

  const now = Date.now();
  for (const [k, exp] of memoryUsedSteps.entries()) {
    if (exp <= now) memoryUsedSteps.delete(k);
  }
  if (memoryUsedSteps.has(key)) {
    return false;
  }
  memoryUsedSteps.set(key, now + ttlSeconds * 1000);
  return true;
}

function getEnvOwnerTotpSecret(adminRole?: string | null): string | null {
  if (String(adminRole || '').toUpperCase() !== 'SUPER_ADMIN') return null;
  const envSecret = process.env.ADMIN_OWNER_TOTP_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : null;
}

async function readStoredConfig(adminId: string): Promise<StoredAdminTwoFactorConfig | null> {
  const record = await prisma.siteConfig.findUnique({
    where: { key: `${ADMIN_2FA_CONFIG_PREFIX}${adminId}` },
  });
  if (!record?.value || typeof record.value !== 'object') return null;
  return record.value as unknown as StoredAdminTwoFactorConfig;
}

async function writeStoredConfig(adminId: string, config: StoredAdminTwoFactorConfig): Promise<void> {
  const key = `${ADMIN_2FA_CONFIG_PREFIX}${adminId}`;
  await prisma.siteConfig.upsert({
    where: { key },
    create: { key, value: toPrismaInputJson(config) },
    update: { value: toPrismaInputJson(config) },
  });
}

export async function getAdminTwoFactorState(
  adminId: string,
  adminRole?: string | null,
): Promise<EffectiveAdminTwoFactorState> {
  const envSecret = getEnvOwnerTotpSecret(adminRole);
  const stored = await readStoredConfig(adminId);

  const dbEnabled = Boolean(stored?.enabled && stored?.encryptedSecret);
  return {
    enabled: Boolean(dbEnabled || envSecret),
    envEnforced: Boolean(envSecret),
    enrolledAt: stored?.enrolledAt || null,
    backupCodesRemaining: Array.isArray(stored?.backupCodeHashes) ? stored.backupCodeHashes.length : 0,
    hasPendingSetup: Boolean(stored?.pendingEncryptedSecret),
  };
}

export async function beginAdminTwoFactorEnrollment(params: {
  adminId: string;
  email: string;
}): Promise<{
  manualSecret: string;
  otpAuthUri: string;
  qrDataUrl: string;
}> {
  const existing = await readStoredConfig(params.adminId);
  const secret = generateTotpSecret();
  const otpAuthUri = buildTotpOtpAuthUri({
    email: params.email,
    secret,
  });
  const qrDataUrl = await QRCode.toDataURL(otpAuthUri, {
    margin: 1,
    width: 220,
    errorCorrectionLevel: 'M',
  });

  await writeStoredConfig(params.adminId, {
    enabled: existing?.enabled ?? false,
    encryptedSecret: existing?.encryptedSecret ?? null,
    pendingEncryptedSecret: encryptTotpSecret(secret),
    backupCodeHashes: existing?.backupCodeHashes ?? [],
    enrolledAt: existing?.enrolledAt ?? null,
    updatedAt: new Date().toISOString(),
  });

  return {
    manualSecret: secret,
    otpAuthUri,
    qrDataUrl,
  };
}

export async function confirmAdminTwoFactorEnrollment(params: {
  adminId: string;
  totpCode: string;
}): Promise<
  | { ok: true; backupCodes: string[]; enrolledAt: string }
  | { ok: false; error: string }
> {
  const existing = await readStoredConfig(params.adminId);
  if (!existing?.pendingEncryptedSecret) {
    return { ok: false, error: 'No pending 2FA setup found. Start setup again.' };
  }

  const secret = decryptTotpSecret(existing.pendingEncryptedSecret);
  if (!secret) {
    return { ok: false, error: 'Unable to decrypt pending 2FA secret. Start setup again.' };
  }

  const check = verifyTotpCode(secret, params.totpCode);
  if (!check.valid) {
    return { ok: false, error: 'Invalid 6-digit authenticator code. Check your device clock and try again.' };
  }

  const fresh = await consumeTotpReplayStep(params.adminId, check.step);
  if (!fresh) {
    return { ok: false, error: 'This code was already used. Wait for the next 6-digit code.' };
  }

  const backupCodes = generateBackupCodes(8);
  const backupCodeHashes = backupCodes.map((code) => hashBackupCode(params.adminId, code));
  const enrolledAt = new Date().toISOString();

  await writeStoredConfig(params.adminId, {
    enabled: true,
    encryptedSecret: existing.pendingEncryptedSecret,
    pendingEncryptedSecret: null,
    backupCodeHashes,
    enrolledAt,
    updatedAt: enrolledAt,
  });

  return {
    ok: true,
    backupCodes,
    enrolledAt,
  };
}

export async function verifyAdminTwoFactorCode(params: {
  adminId: string;
  adminRole?: string | null;
  code: string;
}): Promise<{ ok: true; method: 'totp' | 'backup_code' } | { ok: false; error: string }> {
  const raw = typeof params.code === 'string' ? params.code.trim() : '';
  if (!raw) {
    return { ok: false, error: 'Authenticator code is required.' };
  }

  const stored = await readStoredConfig(params.adminId);
  const envSecret = getEnvOwnerTotpSecret(params.adminRole);
  const dbSecret = stored?.enabled && stored?.encryptedSecret
    ? decryptTotpSecret(stored.encryptedSecret)
    : null;

  const activeSecret = dbSecret || envSecret;
  if (!activeSecret) {
    return { ok: false, error: 'Two-factor authentication is not configured for this account.' };
  }

  // 1. Check 6-digit TOTP code
  if (/^\d{6}$/.test(raw.replace(/\s+/g, ''))) {
    const totpCheck = verifyTotpCode(activeSecret, raw);
    if (totpCheck.valid) {
      const fresh = await consumeTotpReplayStep(params.adminId, totpCheck.step);
      if (!fresh) {
        return { ok: false, error: 'This authenticator code was already used. Please wait for the next code.' };
      }
      return { ok: true, method: 'totp' };
    }
    return { ok: false, error: 'Invalid authenticator code.' };
  }

  // 2. Check single-use backup recovery code
  if (stored?.enabled && Array.isArray(stored.backupCodeHashes) && stored.backupCodeHashes.length > 0) {
    const candidateHash = hashBackupCode(params.adminId, raw);
    const matchedIdx = stored.backupCodeHashes.findIndex((h) => safeStringEqual(h, candidateHash));
    if (matchedIdx !== -1) {
      const remaining = stored.backupCodeHashes.filter((_, idx) => idx !== matchedIdx);
      await writeStoredConfig(params.adminId, {
        ...stored,
        backupCodeHashes: remaining,
        updatedAt: new Date().toISOString(),
      });
      return { ok: true, method: 'backup_code' };
    }
  }

  return { ok: false, error: 'Invalid authenticator or backup code.' };
}

export async function disableAdminTwoFactor(adminId: string): Promise<void> {
  await writeStoredConfig(adminId, {
    enabled: false,
    encryptedSecret: null,
    pendingEncryptedSecret: null,
    backupCodeHashes: [],
    enrolledAt: null,
    updatedAt: new Date().toISOString(),
  });
}

interface AdminTwoFactorChallengePayload {
  v: 'v1';
  purpose: 'admin_2fa_challenge';
  adminId: string;
  email: string;
  ip: string;
  exp: number;
}

export function createAdminTwoFactorChallengeToken(params: {
  adminId: string;
  email: string;
  ip: string;
}): string {
  const payload: AdminTwoFactorChallengePayload = {
    v: 'v1',
    purpose: 'admin_2fa_challenge',
    adminId: params.adminId,
    email: params.email.toLowerCase().trim(),
    ip: params.ip,
    exp: Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getDomainSecretKey('admin-2fa-challenge'))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminTwoFactorChallengeToken(params: {
  token: string;
  ip: string;
}): { ok: true; adminId: string; email: string } | { ok: false; error: string } {
  if (!params.token || typeof params.token !== 'string') {
    return { ok: false, error: 'Missing 2FA challenge token.' };
  }

  const parts = params.token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: 'Malformed 2FA challenge token.' };
  }

  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getDomainSecretKey('admin-2fa-challenge'))
    .update(encoded)
    .digest('base64url');

  if (!safeStringEqual(sig, expectedSig)) {
    return { ok: false, error: 'Invalid 2FA challenge token.' };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as AdminTwoFactorChallengePayload;

    if (
      parsed.v !== 'v1' ||
      parsed.purpose !== 'admin_2fa_challenge' ||
      !parsed.adminId ||
      !parsed.email
    ) {
      return { ok: false, error: 'Invalid 2FA challenge payload.' };
    }

    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return { ok: false, error: 'Verification session expired. Please sign in again.' };
    }

    if (parsed.ip !== params.ip) {
      return { ok: false, error: 'Network changed during login verification. Please sign in again.' };
    }

    return { ok: true, adminId: parsed.adminId, email: parsed.email };
  } catch {
    return { ok: false, error: 'Unable to parse 2FA challenge token.' };
  }
}
