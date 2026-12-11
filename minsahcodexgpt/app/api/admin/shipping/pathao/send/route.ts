import { NextRequest, NextResponse } from 'next/server';
import { requireAdminMutationPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { createPathaoDeliveryForOrder } from '@/lib/pathao-delivery';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const { admin: payload, response } = await requireAdminMutationPermission(
    request,
    ADMIN_PERMISSIONS.ORDERS_PROCESS
  );
  if (response) return response;

  const { orderId } = (await request.json()) as { orderId?: string };
  if (!orderId) {
    return NextResponse.json({ error: 'orderId is required' }, { status: 400 });
  }

  const result = await createPathaoDeliveryForOrder(orderId, {
    preserveOrderStatus: false,
    saveFailureStatus: false,
    actorId: payload.email || payload.adminId || 'admin',
  });

  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 502 });
  }

  return NextResponse.json({
    success: true,
    alreadyDispatched: result.alreadyDispatched,
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    pathaoStatus: result.pathaoStatus,
    consignmentId: result.consignmentId,
    trackingCode: result.trackingCode,
    // shippingCost is kept for backward-compatible admin UI state.
    // It is the customer-facing delivery charge, not the courier actual fee.
    shippingCost: result.shippingCost,
    customerDeliveryCharge: result.customerDeliveryCharge,
    courierDeliveryCharge: result.courierDeliveryCharge,
    deliveryDiscountAmount: result.deliveryDiscountAmount,
  });
}
