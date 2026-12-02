import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { resolvePaymentOwnerUserId } from '@/lib/payments/guest-payment-session';
import {
  getOwnerBoundPaymentSummary,
  normalizePaymentSummaryGateway,
} from '@/lib/payments/payment-summary';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const orderId = id.trim();
  const gateway = normalizePaymentSummaryGateway(request.nextUrl.searchParams.get('gateway'));

  if (!orderId) {
    return NextResponse.json(
      {
        success: false,
        code: 'ORDER_ID_REQUIRED',
        message: 'Order ID is required.',
      },
      { status: 400 },
    );
  }

  const userId = (await getAuthenticatedUserId(request)) ?? (await resolvePaymentOwnerUserId(request, orderId));
  if (!userId) {
    return NextResponse.json(
      {
        success: false,
        code: 'AUTH_REQUIRED',
        message: 'Please log in or restart checkout to continue payment.',
      },
      { status: 401 },
    );
  }

  if (!gateway) {
    return NextResponse.json(
      {
        success: false,
        code: 'PAYMENT_GATEWAY_REQUIRED',
        message: 'A valid payment gateway is required.',
      },
      { status: 400 },
    );
  }

  const result = await getOwnerBoundPaymentSummary({ orderId, userId, gateway });
  if (!result.ok) {
    return NextResponse.json(result.body, { status: result.status });
  }

  return NextResponse.json(result.summary, {
    headers: {
      'Cache-Control': 'no-store, private',
    },
  });
}
