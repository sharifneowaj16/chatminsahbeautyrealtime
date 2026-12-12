export function normalizePiiEmail(value?: string | null) {
  const normalized = value?.trim().toLowerCase().replace(/\s+/g, '');
  return normalized || undefined;
}

export function normalizePiiPhone(value?: string | null) {
  if (!value) return undefined;
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('00880')) digits = digits.slice(2);
  if (digits.startsWith('8801') && digits.length === 13) return digits;
  if (digits.startsWith('01') && digits.length === 11) return `88${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `880${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : undefined;
}

export function normalizePiiText(value?: string | null) {
  const normalized = value?.trim().toLowerCase().replace(/\s+/g, ' ');
  return normalized || undefined;
}

/**
 * Meta CAPI official fn/ln normalization: lowercase letters only, no spaces or punctuation.
 * Example: "Md. Sharif" -> "mdsharif", "Al-Amin" -> "alamin".
 */
export function normalizePiiName(value?: string | null) {
  const cleaned = value?.trim().toLowerCase();
  if (!cleaned) return undefined;
  const compact = cleaned.replace(/[\s\p{P}\p{S}\d]+/gu, '');
  return compact || undefined;
}

export function normalizePiiCity(value?: string | null) {
  const cleaned = value?.trim().toLowerCase();
  if (!cleaned) return undefined;
  const compact = cleaned.replace(/[^a-z0-9]/g, '');
  if (compact) return compact;
  const fallback = cleaned.replace(/[\s\p{P}\p{S}]+/gu, '');
  return fallback || undefined;
}

export function normalizePiiState(value?: string | null) {
  const cleaned = value?.trim().toLowerCase();
  if (!cleaned) return undefined;
  const letters = cleaned.replace(/[^a-z]/g, '');
  if (letters) return letters;
  const fallback = cleaned.replace(/[\s\p{P}\p{S}\d]+/gu, '');
  return fallback || undefined;
}

export function normalizePiiZip(value?: string | null) {
  const cleaned = value?.trim().toLowerCase().replace(/[\s-]+/g, '');
  return cleaned || undefined;
}
