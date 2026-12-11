import 'server-only';
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import {
  cacheDelete,
  cacheDeletePattern,
  checkRateLimit,
} from '@/lib/cache/redis';
import { toPrismaInputJson } from '@/lib/prisma-json';

export type AdminProductRateAction =
  | 'list'
  | 'create'
  | 'update'
  | 'delete'
  | 'search'
  | 'ai_generate';

const RATE_LIMIT_RULES: Record<
  AdminProductRateAction,
  { max: number; windowSec: number; label: string }
> = {
  list: { max: 120, windowSec: 60, label: 'product list requests' },
  search: { max: 120, windowSec: 60, label: 'product search requests' },
  create: { max: 20, windowSec: 60, label: 'product create requests' },
  update: { max: 40, windowSec: 60, label: 'product update requests' },
  delete: { max: 15, windowSec: 60, label: 'product delete requests' },
  ai_generate: { max: 10, windowSec: 600, label: 'AI generation requests' },
};

function hashMetaValue(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return null;
  return crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 32);
}

/**
 * Enforces per-admin rate limiting on admin product routes using Redis with in-memory fallback.
 * Returns a 429 NextResponse when rate-limited, or null when allowed.
 */
export async function enforceAdminProductRateLimit(params: {
  adminId: string;
  ip: string;
  action: AdminProductRateAction;
}): Promise<NextResponse | null> {
  const rule = RATE_LIMIT_RULES[params.action];
  const actorKey = params.adminId || params.ip || 'unknown';
  const result = await checkRateLimit(
    `admin-product:${params.action}:${actorKey}`,
    rule.max,
    rule.windowSec,
  );

  if (!result.allowed) {
    const retryAfter = Math.max(1, Math.ceil(result.resetIn));
    return NextResponse.json(
      {
        error: `Too many ${rule.label}. Please wait and try again.`,
        code: 'ADMIN_PRODUCT_RATE_LIMITED',
        retryAfter,
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(retryAfter),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  return null;
}

/**
 * Invalidates storefront Redis product, listing, and search caches after any admin product mutation.
 */
export async function invalidateStorefrontProductCaches(params?: {
  id?: string | null;
  slug?: string | null;
  previousSlug?: string | null;
}): Promise<void> {
  const keys: Array<Promise<unknown>> = [
    cacheDeletePattern('shop:v1:products:*'),
    cacheDeletePattern('cache:search:p1:*'),
    cacheDeletePattern('cache:suggest:*'),
    cacheDeletePattern('search:v1:trending:*'),
  ];

  const identifiers = new Set<string>();
  if (params?.id) identifiers.add(params.id);
  if (params?.slug) identifiers.add(params.slug);
  if (params?.previousSlug) identifiers.add(params.previousSlug);

  for (const ident of identifiers) {
    keys.push(cacheDelete(`shop:v1:product:${encodeURIComponent(ident)}`));
  }

  await Promise.allSettled(keys);
}

/**
 * Persists an admin product audit trail entry into MetaAdminAudit (surfaced in /api/admin/audit-logs).
 * Non-fatal so audit DB issues never block legitimate catalog operations.
 */
export async function recordAdminProductAudit(params: {
  actorId: string;
  actionKey:
    | 'ADMIN_PRODUCT_CREATE'
    | 'ADMIN_PRODUCT_UPDATE'
    | 'ADMIN_PRODUCT_PATCH'
    | 'ADMIN_PRODUCT_SOFT_DELETE'
    | 'ADMIN_PRODUCT_HARD_DELETE';
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  resourceId?: string | null;
  outcome?: 'SUCCEEDED' | 'FAILED';
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  reason?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  try {
    await prisma.metaAdminAudit.create({
      data: {
        actorId: params.actorId,
        actionKey: params.actionKey,
        risk: params.risk,
        resourceType: 'PRODUCT',
        resourceId: params.resourceId ?? null,
        outcome: params.outcome ?? 'SUCCEEDED',
        beforeData: params.beforeData ? toPrismaInputJson(params.beforeData) : undefined,
        afterData: params.afterData ? toPrismaInputJson(params.afterData) : undefined,
        reason: params.reason ?? null,
        ipHash: hashMetaValue(params.ip),
        userAgentHash: hashMetaValue(params.userAgent),
      },
    });
  } catch (err) {
    console.warn('[AdminProductAudit] Failed to write audit log:', err);
  }
}
