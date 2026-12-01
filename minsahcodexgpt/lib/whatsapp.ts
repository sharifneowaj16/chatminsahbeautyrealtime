/**
 * Canonical WhatsApp URL builder.
 * Supports NEXT_PUBLIC_WHATSAPP_NUMBER / NEXT_PUBLIC_WHATSAPP / WHATSAPP_NUMBER / WHATSAPP / whatsapp.
 * Never falls back to fake placeholder numbers.
 */

const BLOCKED_PLACEHOLDER_NUMBERS = new Set([
  '8801700000000',
  '01700000000',
  '8801712345678',
  '01712345678',
  '8801700646724',
  '01700646724',
]);

let runtimeCachedNumber: string | null | undefined = undefined;
let runtimeFetchPromise: Promise<string | null> | null = null;

export function normalizeBangladeshWhatsAppNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits || digits.length < 10) return null;

  let normalized = digits;
  if (normalized.length === 11 && normalized.startsWith('01')) {
    normalized = `88${normalized}`;
  } else if (normalized.length === 10 && normalized.startsWith('1')) {
    normalized = `880${normalized}`;
  }

  if (BLOCKED_PLACEHOLDER_NUMBERS.has(normalized) || normalized.length < 11) {
    return null;
  }

  return normalized;
}

export function getWhatsAppNumber(override?: string | null): string | null {
  const candidates = [
    override,
    process.env.NEXT_PUBLIC_WHATSAPP_NUMBER,
    process.env.NEXT_PUBLIC_WHATSAPP,
    process.env.WHATSAPP_NUMBER,
    process.env.WHATSAPP,
    process.env.whatsapp,
    runtimeCachedNumber,
  ];

  for (const candidate of candidates) {
    const clean = normalizeBangladeshWhatsAppNumber(candidate);
    if (clean) return clean;
  }
  return null;
}

/**
 * Resolves runtime-only env `whatsapp=` on the client if build-time NEXT_PUBLIC_* was empty.
 */
export async function resolveClientWhatsAppNumber(): Promise<string | null> {
  const immediate = getWhatsAppNumber();
  if (immediate) return immediate;
  if (typeof window === 'undefined') return null;
  if (runtimeCachedNumber !== undefined) return runtimeCachedNumber;

  if (!runtimeFetchPromise) {
    runtimeFetchPromise = fetch('/api/public/whatsapp', { cache: 'force-cache' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { number?: string | null } | null) => {
        const clean = normalizeBangladeshWhatsAppNumber(data?.number);
        runtimeCachedNumber = clean;
        return clean;
      })
      .catch(() => {
        runtimeCachedNumber = null;
        return null;
      })
      .finally(() => {
        runtimeFetchPromise = null;
      });
  }

  return runtimeFetchPromise;
}

export function buildWhatsAppUrl(message?: string, overrideNumber?: string | null): string | null {
  const number = getWhatsAppNumber(overrideNumber);
  if (!number) return null;

  const trimmed = message?.trim();
  if (!trimmed) {
    return `https://wa.me/${number}`;
  }
  return `https://wa.me/${number}?text=${encodeURIComponent(trimmed)}`;
}

export function buildProductWhatsAppUrl(params: {
  productName: string;
  variantName?: string | null;
  price?: number | null;
  productUrl?: string | null;
  overrideNumber?: string | null;
}): string | null {
  const parts = [
    `Assalamu Alaikum Minsah Beauty, I want to order/ask about:`,
    params.productName.trim(),
    params.variantName ? `Option: ${params.variantName}` : null,
    params.price && params.price > 0 ? `Price: ৳${Math.round(params.price).toLocaleString('en-US')}` : null,
    params.productUrl ? `Link: ${params.productUrl}` : null,
  ].filter(Boolean);

  return buildWhatsAppUrl(parts.join('\n'), params.overrideNumber);
}
