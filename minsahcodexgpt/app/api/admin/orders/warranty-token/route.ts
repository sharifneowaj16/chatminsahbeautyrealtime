import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { requireAdminPermission } from '@/app/api/admin/_utils';
import {
  generateOrderWarrantyToken,
  getOrderWarrantyUrl,
  getWarrantyTokenCurrentVersion,
  getWarrantyTokenDefaultTtlSeconds,
} from '@/lib/warranty/qr-token';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/orders/warranty-token?orderId=...&orderNumber=...&itemId=...
 * Generates a server-signed, expiring v2 warranty QR token so server secrets never touch client code.
 */
export async function GET(request: NextRequest) {
  const { response } = await requireAdminPermission(
    request,
    ADMIN_PERMISSIONS.ORDERS_VIEW,
  );
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const orderId = searchParams.get('orderId')?.trim() || '';
  const orderNumber = searchParams.get('orderNumber')?.trim() || '';
  const itemId = searchParams.get('itemId')?.trim() || 'all';

  if (!orderId || !orderNumber) {
    return NextResponse.json(
      { error: 'orderId and orderNumber are required' },
      { status: 400 },
    );
  }

  const ttlSeconds = getWarrantyTokenDefaultTtlSeconds();
  const token = generateOrderWarrantyToken({
    orderId,
    orderNumber,
    itemId,
    ttlSeconds,
  });
  const qrUrl = getOrderWarrantyUrl(token);

  return NextResponse.json(
    {
      token,
      qrUrl,
      version: getWarrantyTokenCurrentVersion(),
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}
