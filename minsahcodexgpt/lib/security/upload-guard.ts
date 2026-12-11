import 'server-only';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { checkRateLimit } from '@/lib/cache/redis';
import { getTrustedClientIp } from '@/lib/security/client-ip';

const MULTIPART_OVERHEAD_BYTES = 512 * 1024; // 512KB boundary/field overhead

export async function enforceUploadPreconditions(
  request: NextRequest,
  options: {
    scope: string;
    actorKey?: string;
    maxFileBytes: number;
    maxRequests?: number;
    windowSeconds?: number;
  }
): Promise<NextResponse | null> {
  const ip = getTrustedClientIp(request);
  const key = options.actorKey
    ? `upload:${options.scope}:actor:${options.actorKey}`
    : `upload:${options.scope}:ip:${ip}`;

  const rateLimit = await checkRateLimit(
    key,
    options.maxRequests ?? 30,
    options.windowSeconds ?? 300
  );
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many upload requests. Please try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.resetIn) } }
    );
  }

  const contentLengthRaw = request.headers.get('content-length');
  if (contentLengthRaw) {
    const contentLength = Number.parseInt(contentLengthRaw, 10);
    if (
      Number.isFinite(contentLength) &&
      contentLength > options.maxFileBytes + MULTIPART_OVERHEAD_BYTES
    ) {
      const maxMb = Math.max(1, Math.round(options.maxFileBytes / (1024 * 1024)));
      return NextResponse.json(
        { error: `Upload payload exceeds maximum size of ${maxMb}MB` },
        { status: 413 }
      );
    }
  }

  return null;
}

export function detectRasterImageMime(buffer: Buffer): string | null {
  if (buffer.length < 4) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // GIF87a / GIF89a
  if (buffer.length >= 6) {
    const gifHeader = buffer.subarray(0, 6).toString('ascii');
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
      return 'image/gif';
    }
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // AVIF / HEIF container: ....ftypavif | avis | mif1
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return 'image/avif';
    }
  }

  return null;
}

export function validateImageBuffer(
  buffer: Buffer,
  maxSizeMB = 10
): { valid: true; mimeType: string } | { valid: false; error: string } {
  const maxBytes = maxSizeMB * 1024 * 1024;
  if (!buffer.length) {
    return { valid: false, error: 'Uploaded file is empty' };
  }
  if (buffer.length > maxBytes) {
    return { valid: false, error: `Image must be ${maxSizeMB}MB or smaller` };
  }

  const detected = detectRasterImageMime(buffer);
  if (!detected) {
    return {
      valid: false,
      error: 'Invalid image file signature. Only real JPEG, PNG, WebP, AVIF, and GIF files are allowed',
    };
  }

  return { valid: true, mimeType: detected };
}

export function validateSocialMediaBuffer(
  buffer: Buffer,
  declaredMime: string,
  maxBytes: number
): { valid: true; mimeType: string } | { valid: false; error: string } {
  const normalizedDeclared = String(declaredMime || '').trim().toLowerCase();
  if (!buffer.length) {
    return { valid: false, error: 'Uploaded file is empty' };
  }
  if (buffer.length > maxBytes) {
    return { valid: false, error: 'File exceeds maximum allowed size' };
  }

  // Explicitly block SVG, HTML, scripts and active documents
  if (
    normalizedDeclared.includes('svg') ||
    normalizedDeclared.includes('html') ||
    normalizedDeclared.includes('javascript') ||
    normalizedDeclared.includes('xml')
  ) {
    return { valid: false, error: 'SVG and active document uploads are not allowed' };
  }

  // Check raster image magic bytes first
  const rasterImage = detectRasterImageMime(buffer);
  if (rasterImage) {
    return { valid: true, mimeType: rasterImage };
  }

  // ISO BMFF (MP4 / MOV / M4A)
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'M4A ' || normalizedDeclared.startsWith('audio/')) {
      return { valid: true, mimeType: 'audio/mp4' };
    }
    if (brand === 'qt  ') {
      return { valid: true, mimeType: 'video/quicktime' };
    }
    return { valid: true, mimeType: 'video/mp4' };
  }

  // WebM / Matroska (EBML header: 1A 45 DF A3)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return {
      valid: true,
      mimeType: normalizedDeclared.startsWith('audio/') ? 'audio/webm' : 'video/webm',
    };
  }

  // OGG
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return { valid: true, mimeType: 'audio/ogg' };
  }

  // WAV: RIFF....WAVE
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return { valid: true, mimeType: 'audio/wav' };
  }

  // FLAC
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'fLaC') {
    return { valid: true, mimeType: 'audio/flac' };
  }

  // MP3 (ID3 tag or MPEG audio frame sync)
  if (
    (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3') ||
    (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
  ) {
    return { valid: true, mimeType: 'audio/mpeg' };
  }

  return {
    valid: false,
    error: 'Unsupported or invalid media file signature. Only raster images, video, and audio files are allowed',
  };
}

const ALLOWED_UPLOAD_ROOTS = new Set([
  'products',
  'categories',
  'brands',
  'avatars',
  'banners',
  'blog',
  'media',
  'uploads',
  'hero',
  'home-sections',
  'flash-deals',
  'combos',
  'deals',
  'returns',
]);

export function sanitizeUploadId(raw: string | null | undefined, fallback = 'general'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

export function sanitizeAdminUploadFolder(raw: string | null | undefined): string | null {
  const normalized = String(raw ?? 'uploads')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');

  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    return null;
  }

  const segments = normalized
    .split('/')
    .map((seg) => seg.trim())
    .filter(Boolean);

  if (segments.length === 0 || segments.length > 4) {
    return null;
  }

  const root = segments[0].toLowerCase();
  if (!ALLOWED_UPLOAD_ROOTS.has(root)) {
    return null;
  }

  const safeSegments = segments.map((seg) =>
    seg.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  );
  if (safeSegments.some((s) => !s)) {
    return null;
  }

  return safeSegments.join('/');
}

export function isAllowedManagedMediaKey(key: string): boolean {
  const normalized = key.trim().replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('..') || normalized.includes('\0')) {
    return false;
  }
  const root = normalized.split('/')[0]?.toLowerCase() ?? '';
  return ALLOWED_UPLOAD_ROOTS.has(root);
}
