import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildUnifiedCourierTracking } from '@/lib/courier-tracking';
import { Prisma } from '@/generated/prisma/client';
import { checkRateLimit } from '@/lib/cache/redis';
import { getTrustedClientIp } from '@/lib/security/client-ip';

export const dynamic = 'force-dynamic';

function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

const trackingInclude = {
  shippingAddress: {
    select: { city: true, phone: true },
  },
  user: {
    select: { phone: true },
  },
  items: {
    select: { name: true, quantity: true },
    take: 5,
  },
  pathaoWebhookEvents: {
    orderBy: { receivedAt: 'desc' },
    select: {
      eventType: true,
      payload: true,
      processedAt: true,
      receivedAt: true,
    },
  },
  steadfastWebhookEvents: {
    orderBy: { receivedAt: 'desc' },
    select: {
      eventType: true,
      status: true,
      trackingMessage: true,
      processedAt: true,
      receivedAt: true,
    },
  },
} as const satisfies Prisma.OrderInclude;

async function findTrackingOrder(where: Prisma.OrderWhereInput) {
  return prisma.order.findFirst({
    where,
    include: trackingInclude,
  });
}

export async function GET(request: NextRequest) {
  const ip = getTrustedClientIp(request);
  const rateLimit = await checkRateLimit(`track:ip:${ip}`, 30, 300);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { found: false, error: 'Too many tracking requests. Please try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.resetIn) } }
    );
  }

  const { searchParams } = new URL(request.url);
  const trackingCode = searchParams.get('code')?.trim();
  const orderNumber = searchParams.get('order')?.trim();
  const phone = searchParams.get('phone')?.trim();

  if (!trackingCode && (!orderNumber || !phone)) {
    return NextResponse.json(
      { error: 'Provide either ?code= or ?order= with ?phone=' },
      { status: 400 }
    );
  }

  try {
    let order: Awaited<ReturnType<typeof findTrackingOrder>> | null = null;

    if (trackingCode) {
      if (trackingCode.length < 5) {
        return NextResponse.json({ found: false, error: 'Order not found' }, { status: 404 });
      }
      order = await findTrackingOrder({
        OR: [
          { trackingNumber: trackingCode },
          { steadfastTrackingCode: trackingCode },
          { steadfastConsignmentId: trackingCode },
          { pathaoTrackingCode: trackingCode },
          { pathaoConsignmentId: trackingCode },
        ],
      });
    } else if (orderNumber && phone) {
      const normalizedPhone = normalizePhone(phone);
      if (normalizedPhone.length < 10) {
        return NextResponse.json(
          { found: false, error: 'Provide a valid 10 or 11-digit phone number' },
          { status: 400 }
        );
      }
      const targetLast10 = normalizedPhone.slice(-10);
      order = await findTrackingOrder({ orderNumber });

      if (order) {
        const addressPhone = normalizePhone(order.shippingAddress?.phone ?? '');
        const userPhone = normalizePhone(order.user?.phone ?? '');
        const phoneMatches =
          (addressPhone.length >= 10 && addressPhone.slice(-10) === targetLast10) ||
          (userPhone.length >= 10 && userPhone.slice(-10) === targetLast10);

        if (!phoneMatches) {
          order = null;
        }
      }
    }

    if (!order) {
      return NextResponse.json({ found: false, error: 'Order not found' }, { status: 404 });
    }

    const tracking = buildUnifiedCourierTracking(order);

    return NextResponse.json({
      found: true,
      orderId: order.id,
      orderNumber: order.orderNumber,
      courier: tracking.courier,
      trackingId: tracking.trackingId,
      consignmentId: tracking.consignmentId,
      currentStatus: tracking.currentStatus,
      lastUpdatedAt: tracking.lastUpdatedAt,
      customerDeliveryCharge: tracking.customerDeliveryCharge,
      deliveryCharge: tracking.deliveryCharge,
      deliveryChargeLabel: tracking.deliveryChargeLabel,
      timeline: tracking.timeline,
      deliveryCity: order.shippingAddress?.city ?? null,
      itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
      items: order.items,
    });
  } catch (error) {
    console.error('[Track] Error:', error);
    return NextResponse.json({ error: 'Tracking lookup failed' }, { status: 500 });
  }
}
