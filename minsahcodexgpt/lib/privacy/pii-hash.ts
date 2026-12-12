import crypto from 'node:crypto';
import {
  normalizePiiCity,
  normalizePiiEmail,
  normalizePiiName,
  normalizePiiPhone,
  normalizePiiState,
  normalizePiiText,
  normalizePiiZip,
} from './pii-normalize';

export const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i;

export function isSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_PATTERN.test(value);
}

export function hashNormalizedPii(value?: string | null) {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  if (isSha256Hex(normalized)) return normalized.toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

export function hashPiiEmail(value?: string | null) {
  return hashNormalizedPii(normalizePiiEmail(value));
}

export function hashPiiPhone(value?: string | null) {
  return hashNormalizedPii(normalizePiiPhone(value));
}

export function hashPiiText(value?: string | null) {
  return hashNormalizedPii(normalizePiiText(value));
}

export function hashPiiName(value?: string | null) {
  return hashNormalizedPii(normalizePiiName(value));
}

export function hashPiiCity(value?: string | null) {
  return hashNormalizedPii(normalizePiiCity(value));
}

export function hashPiiState(value?: string | null) {
  return hashNormalizedPii(normalizePiiState(value));
}

export function hashPiiZip(value?: string | null) {
  return hashNormalizedPii(normalizePiiZip(value));
}
