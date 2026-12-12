import { NextRequest, NextResponse, after } from 'next/server';
import prisma from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
import { createHash } from 'node:crypto';
import { getPathaoWebhookIntegrationSecret } from '@/lib/pathao-webhook';
import { secureCompareText } from '@/lib/security/request-secret';
import { isPrismaUniqueConstraintError } from '@/lib/prisma-errors';
import { recordProductLifecycleTransitionInTransaction } from '@/lib/analytics/product-metrics';
import { captureOrderLifecycleToPostHog } from '@/lib/tracking/posthog-order-events';
import { isCodPaymentMethod } from '@/lib/payments/canonical-payment-contract';
import {
  calculateCourierSendAccounting,
  extractCourierResponseCharge,
} from '@/lib/courier-send-accounting';
import {
  awardLoyaltyPointsForOrder,
  clawbackLoyaltyPointsForOrder,
} from '@/lib/loyalty';

export const dynamic = 'force-dynamic';

const PATHAO_STATUS_EVENTS = new Set([
  'Order Created',
  'Order Updated',
  'Pickup Requested',
  'Assigned For Pickup',
  'Pickup',
  'Pickup Failed',
  'Pickup Cancelled',
  'At the Sorting Hub',
  'In Transit',
  'Received at Last Mile Hub',
  'Assigned for Delivery',
  'Delivered',
  'Partial Delivery',
  'Return',
  'Delivery Failed',
  'On Hold',
  'Payment Invoice',
  'Paid Return',
  'Exchange',
  'Return Id Created',
  'Return In Transit',
  'Returned To Merchant',
]);

const IGNORE_ONLY_EVENTS = new Set(['Store Created', 'Store Updated']);

function extractString(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
    if (typeof value === 'number') {
      return String(value);
    }
  }
  return null;
}

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return (value ?? {}) as Prisma.InputJsonValue;
}

function mapPathaoEventToOrderStatus(
  eventName: string
): 'CONFIRMED' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | null {
  switch (eventName) {
    case 'Order Created':
      return 'CONFIRMED';
    case 'Order Updated':
    case 'Pickup Requested':
    case 'Assigned For Pickup':
    case 'Pickup':
    case 'At the Sorting Hub':
    case 'In Transit':
    case 'Received at Last Mile Hub':
    case 'Assigned for Delivery':
    case 'On Hold':
      return 'SHIPPED';
    case 'Delivered':
    case 'Partial Delivery':
      return 'DELIVERED';
    case 'Pickup Failed':
    case 'Pickup Cancelled':
    case 'Delivery Failed':
    case 'Return':
    case 'Paid Return':
    case 'Exchange':
    case 'Return Id Created':
    case 'Return In Transit':
    case 'Returned To Merchant':
      return 'CANCELLED';
    case 'Payment Invoice':
      // Post-delivery settlement notification; keep pathaoStatus updated without changing order.status.
      return null;
    default:
      return null;
  }
}

async function processPathaoEvent(payload: Record<string, unknown>, eventId: string) {
  const eventName = extractString(payload, ['event', 'event_name', 'status']) ?? '';

  if (!eventName || IGNORE_ONLY_EVENTS.has(eventName) || !PATHAO_STATUS_EVENTS.has(eventName)) {
    if (eventName) {
      console.log('Pathao webhook ignored event:', eventName);
    }
    await prisma.pathaoWebhookEvent.update({
      where: { id: eventId },
      data: {
        processingStatus: 'IGNORED',
        processedAt: new Date(),
      },
    });
    return;
  }

  const data =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : {};

  const orderNumber =
    extractString(data, ['order_id', 'merchant_order_id', 'invoice']) ??
    extractString(payload, ['order_id', 'merchant_order_id', 'invoice']);

  const consignmentId =
    extractString(data, ['consignment_id', 'consignmentId']) ??
    extractString(payload, ['consignment_id', 'consignmentId']);
  const trackingCode =
    extractString(data, ['tracking_number', 'tracking_no']) ??
    extractString(payload, ['tracking_number', 'tracking_no']);

  if (!orderNumber && !trackingCode && !consignmentId) {
    console.log('Pathao webhook missing order identifiers');
    await prisma.pathaoWebhookEvent.update({
      where: { id: eventId },
      data: {
        processingStatus: 'NO_ORDER_REF',
        processedAt: new Date(),
        error: 'Missing order_id/merchant_order_id/invoice, tracking identifiers, and consignment_id',
      },
    });
    return;
  }

  const whereConditions = [
    ...(orderNumber ? [{ orderNumber }, { id: orderNumber }] : []),
    ...(trackingCode ? [{ trackingNumber: trackingCode }] : []),
    ...(consignmentId ? [{ pathaoConsignmentId: consignmentId }] : []),
    ...(trackingCode ? [{ pathaoTrackingCode: trackingCode }] : []),
  ];

  const order = await prisma.order.findFirst({
    where: { OR: whereConditions },
    select: {
      id: true,
      createdAt: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      isTest: true,
      phoneConfirmedAt: true,
      paymentPaidAt: true,
      paidAt: true,
      deliveredAt: true,
      cancelledAt: true,
      returnedAt: true,
      refundedAt: true,
      courierDeliveredAt: true,
      courierReturnedAt: true,
      shippingCost: true,
      courierDeliveryCharge: true,
      deliveryDiscountAmount: true,
      trackingNumber: true,
      pathaoStatus: true,
      pathaoTrackingCode: true,
      pathaoConsignmentId: true,
      metaPurchaseSent: true,
      gaPurchaseSent: true,
      gaRefundSent: true,
    },
  });

  if (!order) {
    console.log('Pathao webhook order not found', { orderNumber, trackingCode, consignmentId, eventName });
    await prisma.pathaoWebhookEvent.update({
      where: { id: eventId },
      data: {
        processingStatus: 'NO_ORDER_FOUND',
        processedAt: new Date(),
      },
    });
    return;
  }

  const mappedStatus = mapPathaoEventToOrderStatus(eventName);
  const now = new Date();

  const updateData: Record<string, unknown> = {
    shippingMethod: 'pathao',
    pathaoStatus: eventName,
    pathaoSentAt: now,
  };

  const webhookCourierCharge = extractCourierResponseCharge(data) ?? extractCourierResponseCharge(payload);
  if (webhookCourierCharge !== null) {
    const courierAccounting = calculateCourierSendAccounting({
      customerShippingCost: order.shippingCost,
      currentCourierDeliveryCharge: order.courierDeliveryCharge,
      currentDeliveryDiscountAmount: order.deliveryDiscountAmount,
      courierResponseCharge: webhookCourierCharge,
    });

    if (courierAccounting.courierDeliveryCharge !== null) {
      updateData.courierDeliveryCharge = courierAccounting.courierDeliveryCharge;
      updateData.deliveryDiscountAmount = courierAccounting.deliveryDiscountAmount;
    }
  }

  if (trackingCode && trackingCode !== order.trackingNumber) {
    updateData.trackingNumber = trackingCode;
  }
  if (consignmentId && consignmentId !== order.pathaoConsignmentId) {
    updateData.pathaoConsignmentId = consignmentId;
  }
  if (trackingCode && trackingCode !== order.pathaoTrackingCode) {
    updateData.pathaoTrackingCode = trackingCode;
  }
  const isDowngradeFromDelivered =
    order.status === 'DELIVERED' && mappedStatus !== 'CANCELLED';
  const isDowngradeFromTerminalCancel =
    (order.status === 'CANCELLED' || order.status === 'REFUNDED') &&
    mappedStatus !== 'CANCELLED';
  const shouldUpdateOrderStatus =
    Boolean(mappedStatus) &&
    mappedStatus !== order.status &&
    !isDowngradeFromDelivered &&
    !isDowngradeFromTerminalCancel;

  if (shouldUpdateOrderStatus && mappedStatus) {
    updateData.status = mappedStatus;
    if (mappedStatus === 'SHIPPED') {
      updateData.shippedAt = now;
    }
    if (mappedStatus === 'DELIVERED') {
      if (!order.deliveredAt) updateData.deliveredAt = now;
      if (isCodPaymentMethod(order.paymentMethod) && order.paymentStatus !== 'COMPLETED') {
        updateData.paymentStatus = 'COMPLETED';
        if (!order.paidAt) updateData.paidAt = now;
        if (!order.paymentPaidAt) updateData.paymentPaidAt = now;
      }
    }
    if (mappedStatus === 'CANCELLED' && !order.cancelledAt) {
      updateData.cancelledAt = now;
    }
  }

  await prisma.$transaction(async (tx) => {
    const updatedOrder = await tx.order.update({
      where: { id: order.id },
      data: updateData,
    });

    await recordProductLifecycleTransitionInTransaction(tx, order, updatedOrder);

    if (order.status !== 'DELIVERED' && updatedOrder.status === 'DELIVERED') {
      await awardLoyaltyPointsForOrder(tx, updatedOrder, order.status);
    } else if (order.status === 'DELIVERED' && updatedOrder.status === 'CANCELLED') {
      await clawbackLoyaltyPointsForOrder(tx, order, { previousStatus: order.status, forceClawback: true });
    }

    await tx.pathaoWebhookEvent.update({
      where: { id: eventId },
      data: {
        orderId: order.id,
        processingStatus: 'PROCESSED',
        processedAt: new Date(),
      },
    });
  });

  if (shouldUpdateOrderStatus && order.status !== 'DELIVERED' && mappedStatus === 'DELIVERED') {
    after(() =>
      captureOrderLifecycleToPostHog({
        orderId: order.id,
        event: 'order_delivered',
        source: 'pathao_delivered',
      })
    );
  } else if (shouldUpdateOrderStatus && order.status !== 'CANCELLED' && mappedStatus === 'CANCELLED') {
    after(() =>
      captureOrderLifecycleToPostHog({
        orderId: order.id,
        event: 'order_cancelled',
        source: 'pathao_return',
      })
    );
  }

  if (shouldUpdateOrderStatus && order.status !== 'CANCELLED' && mappedStatus === 'CANCELLED' && !order.isTest) {
    if (order.metaPurchaseSent) {
      try {
        const { enqueueMetaCapiRefund } = await import('@/lib/queue/metaCapiQueue');
        await enqueueMetaCapiRefund(
          { orderId: order.id, source: 'pathao_return' },
          { jobId: `pathao_return:meta_refund:${order.id}:${Date.now()}` }
        );
      } catch (error) {
        console.error('Pathao return Meta Refund enqueue failed:', error);
      }
    }
    if (order.gaPurchaseSent && !order.gaRefundSent) {
      try {
        const { enqueueGa4Refund } = await import('@/lib/queue/metaCapiQueue');
        await enqueueGa4Refund(
          { orderId: order.id, source: 'return_completed' },
          { jobId: `pathao_return:ga4_refund:${order.id}:${Date.now()}` }
        );
      } catch (error) {
        console.error('Pathao return GA4 Refund enqueue failed:', error);
      }
    }
  }
}

export async function POST(request: NextRequest) {
  const signature = request.headers.get('X-PATHAO-Signature')?.trim() ?? null;

  let payload: Record<string, unknown> = {};
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  const incomingSignature = signature;
  const expectedSignature = process.env.PATHAO_WEBHOOK_SECRET?.trim();
  const hasValidSignature = secureCompareText(incomingSignature, expectedSignature);

  const eventName = extractString(payload, ['event', 'event_name', 'status']);
  if (eventName === 'webhook_integration') {
    const integrationSecret = getPathaoWebhookIntegrationSecret();
    if (!integrationSecret) {
      return NextResponse.json(
        { error: 'PATHAO_WEBHOOK_INTEGRATION_SECRET is not configured.' },
        { status: 503 }
      );
    }

    if (expectedSignature && secureCompareText(integrationSecret, expectedSignature)) {
      console.error('[PathaoWebhook] Refusing handshake: PATHAO_WEBHOOK_INTEGRATION_SECRET equals PATHAO_WEBHOOK_SECRET.');
      return NextResponse.json(
        { error: 'Pathao webhook secrets must be distinct.' },
        { status: 500 }
      );
    }

    const handshakeOpen = process.env.PATHAO_WEBHOOK_HANDSHAKE_OPEN === 'true';
    if (!hasValidSignature && !handshakeOpen) {
      return NextResponse.json(
        { error: 'Unauthorized webhook handshake.' },
        { status: 401 }
      );
    }

    const response = NextResponse.json({ accepted: true }, { status: 202 });
    response.headers.set(
      'X-Pathao-Merchant-Webhook-Integration-Secret',
      integrationSecret
    );
    return response;
  }

  if (!hasValidSignature) {
    return NextResponse.json({ error: 'Unauthorized webhook request.' }, { status: 401 });
  }

  const data =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : {};
  const eventKey = createHash('sha256')
    .update(
      JSON.stringify({
        event: extractString(payload, ['event', 'event_name', 'status']),
        orderRef:
          extractString(data, ['order_id', 'merchant_order_id', 'invoice']) ??
          extractString(payload, ['order_id', 'merchant_order_id', 'invoice']),
        consignmentId:
          extractString(data, ['consignment_id', 'tracking_number', 'tracking_no']) ??
          extractString(payload, ['consignment_id', 'tracking_number', 'tracking_no']),
        updatedAt:
          extractString(data, ['updated_at', 'updatedAt']) ??
          extractString(payload, ['updated_at', 'updatedAt']),
        payload,
      })
    )
    .digest('hex');

  const existing = await prisma.pathaoWebhookEvent.findUnique({
    where: { eventKey },
    select: { id: true },
  });

  if (existing) {
    return NextResponse.json({ accepted: true, duplicate: true }, { status: 202 });
  }

  let event: { id: string };
  try {
    event = await prisma.pathaoWebhookEvent.create({
      data: {
        eventKey,
        eventType: extractString(payload, ['event', 'event_name', 'status']) ?? 'unknown',
        orderRef:
          extractString(data, ['order_id', 'merchant_order_id', 'invoice']) ??
          extractString(payload, ['order_id', 'merchant_order_id', 'invoice']),
        consignmentId:
          extractString(data, ['consignment_id', 'tracking_number', 'tracking_no']) ??
          extractString(payload, ['consignment_id', 'tracking_number', 'tracking_no']),
        signature: incomingSignature,
        payload: toJsonInput(payload),
        processingStatus: 'RECEIVED',
      },
      select: { id: true },
    });
  } catch (error) {
    if (isPrismaUniqueConstraintError(error)) {
      return NextResponse.json({ accepted: true, duplicate: true }, { status: 202 });
    }
    throw error;
  }

  void processPathaoEvent(payload, event.id).catch(async (error) => {
    console.error('Pathao webhook async processing failed:', error);
    await prisma.pathaoWebhookEvent.update({
      where: { id: event.id },
      data: {
        processingStatus: 'FAILED',
        processedAt: new Date(),
        error: error instanceof Error ? error.message : 'Unknown error',
      },
    });
  });

  return NextResponse.json({ accepted: true }, { status: 202 });
}
