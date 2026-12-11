import { NextRequest, NextResponse } from 'next/server';
import { requireAdminMutationPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { sendMetaCapiRefund } from '@/lib/tracking/meta-capi-refund';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const { response } = await requireAdminMutationPermission(
    request,
    ADMIN_PERMISSIONS.ORDERS_REFUND
  );
  if (response) return response;

  try {
    const body = await request.json();
    const orderId = String(body.orderId || '').trim();
    if (!orderId) {
      return NextResponse.json({ error: 'orderId is required' }, { status: 400 });
    }

    const result = await sendMetaCapiRefund({
      orderId,
      source: 'manual_admin',
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          success: false,
          reason: result.reason || 'Failed to emit Meta CAPI refund',
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      skipped: result.skipped ?? false,
      reason: result.reason,
      eventId: result.eventId,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown server error',
      },
      { status: 500 }
    );
  }
}
