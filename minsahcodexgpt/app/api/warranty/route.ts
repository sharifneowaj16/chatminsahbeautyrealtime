import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { checkRateLimit } from '@/lib/cache/redis';

export const dynamic = 'force-dynamic';

const WARRANTY_WINDOW_DAYS = 14;
const ALLOWED_REASONS: Record<string, string> = {
  broken_dropper: 'Broken Dropper / Dispenser',
  damaged_seal: 'Damaged Authenticity Seal',
  leakage: 'Leakage Inside Box',
  formula_issue: 'Formula / Quality Issue',
};
const ALLOWED_RESOLUTIONS: Record<string, string> = {
  replacement: 'Free Express Replacement',
  refund: 'Store Credit / Refund',
};

function isSafeImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || (process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:');
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const cutoff = new Date(Date.now() - WARRANTY_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const [claims, recentOrders, defaultAddress] = await Promise.all([
      prisma.return.findMany({
        where: {
          userId,
          reason: { startsWith: '[WARRANTY]' },
        },
        orderBy: { requestDate: 'desc' },
        include: {
          order: {
            select: {
              id: true,
              orderNumber: true,
              createdAt: true,
              shippingAddress: { select: { street1: true, city: true, state: true } },
            },
          },
          items: true,
        },
      }),
      prisma.order.findMany({
        where: {
          userId,
          status: { in: ['DELIVERED', 'SHIPPED'] },
          createdAt: { gte: cutoff },
          returns: { none: {} },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          items: {
            include: {
              product: {
                select: {
                  images: { take: 1, orderBy: { sortOrder: 'asc' }, select: { url: true } },
                },
              },
              variant: { select: { name: true, image: true } },
            },
          },
        },
      }),
      prisma.address.findFirst({
        where: { userId, type: 'SHIPPING' },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
        select: { street1: true, city: true, state: true },
      }),
    ]);

    const nowMs = Date.now();
    const eligibleProducts = recentOrders.flatMap((order) => {
      const refDate = order.deliveredAt ?? order.createdAt;
      const elapsedDays = Math.floor((nowMs - refDate.getTime()) / (24 * 60 * 60 * 1000));
      const daysRemaining = Math.max(1, WARRANTY_WINDOW_DAYS - elapsedDays);
      return order.items.map((item) => ({
        id: item.id,
        orderId: order.id,
        orderItemId: item.id,
        name: item.name,
        image: item.variant?.image ?? item.product?.images?.[0]?.url ?? '',
        size: item.variant?.name || 'Standard',
        orderNumber: order.orderNumber,
        daysRemaining,
      }));
    });

    const mappedClaims = claims.map((c) => {
      const cleanReason = c.reason.replace(/^\[WARRANTY\]\s*/i, '');
      const isRefund = /refund|credit/i.test(cleanReason);
      const primaryItem = c.items[0];
      const statusLower = c.status.toLowerCase();
      const stepMap: Record<string, number> = {
        pending: 1,
        approved: 2,
        processing: 3,
        completed: 4,
        rejected: 4,
      };
      const pickupHub = c.order.shippingAddress
        ? [c.order.shippingAddress.city, c.order.shippingAddress.state].filter(Boolean).join(', ')
        : 'Doorstep Pickup';

      return {
        id: c.id,
        orderId: c.order.id,
        claimNumber: c.returnNumber,
        orderNumber: c.order.orderNumber,
        orderDate: c.order.createdAt.toLocaleDateString('en-BD', { day: 'numeric', month: 'short', year: 'numeric' }),
        requestDate: c.requestDate.toISOString(),
        resolvedDate: c.updatedAt.toLocaleDateString('en-BD', { day: 'numeric', month: 'short', year: 'numeric' }),
        status: statusLower,
        isActive: ['pending', 'approved', 'processing'].includes(statusLower),
        productName: primaryItem?.name || 'Order Item',
        productImage: c.images[0] || '',
        price: Number(c.refundAmount),
        defectSummary: cleanReason,
        resolutionType: (isRefund ? 'refund' : 'replacement') as 'replacement' | 'refund',
        resolutionText:
          statusLower === 'rejected'
            ? (c.adminNote || 'Claim reviewed — not eligible')
            : isRefund
              ? 'Store Credit / Refund Approved'
              : 'Free Doorstep Replacement',
        currentStep: stepMap[statusLower] ?? 1,
        pickupHub,
        adminNote: c.adminNote || null,
      };
    });

    const pickupAddressLabel = defaultAddress
      ? [defaultAddress.street1, defaultAddress.city, defaultAddress.state].filter(Boolean).join(', ')
      : 'Add your default shipping address in Addresses';

    return NextResponse.json(
      {
        claims: mappedClaims,
        eligibleProducts,
        pickupAddressLabel,
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (error) {
    console.error('GET /api/warranty error:', error);
    return NextResponse.json({ error: 'Failed to load warranty claims' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await checkRateLimit(`warranty:create:${userId}`, 8, 3600);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many warranty claim submissions. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(rl.resetIn) } }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const orderItemId = typeof body.orderItemId === 'string' ? body.orderItemId.trim() : '';
    const reasonId = typeof body.reasonId === 'string' ? body.reasonId.trim() : '';
    const resolutionType = typeof body.resolutionType === 'string' ? body.resolutionType.trim() : 'replacement';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 400) : '';
    const rawImages = Array.isArray(body.images)
      ? (body.images as unknown[]).filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      : [];

    const reasonLabel = ALLOWED_REASONS[reasonId];
    const resolutionLabel = ALLOWED_RESOLUTIONS[resolutionType];
    if (!orderId || !orderItemId || !reasonLabel || !resolutionLabel) {
      return NextResponse.json(
        { error: 'Please select an eligible item, defect reason, and preferred resolution.' },
        { status: 400 }
      );
    }

    if (rawImages.length > 4 || rawImages.some((u) => !isSafeImageUrl(u))) {
      return NextResponse.json({ error: 'Invalid proof image URL provided.' }, { status: 400 });
    }

    const order = await prisma.order.findFirst({
      where: { id: orderId, userId },
      include: {
        items: true,
        returns: { take: 1 },
      },
    });

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (!['DELIVERED', 'SHIPPED'].includes(order.status)) {
      return NextResponse.json({ error: 'Only shipped or delivered orders are eligible for warranty claims.' }, { status: 403 });
    }
    if (order.returns.length > 0) {
      return NextResponse.json({ error: 'A return or warranty claim already exists for this order.' }, { status: 409 });
    }

    const orderItem = order.items.find((i) => i.id === orderItemId);
    if (!orderItem) {
      return NextResponse.json({ error: 'Selected item was not found on this order.' }, { status: 400 });
    }

    const claimNumber = `WRN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const fullReason = `[WARRANTY] ${reasonLabel} | Resolution: ${resolutionLabel}${note ? ` | Note: ${note}` : ''}`;
    const refundAmount = Number((Number(orderItem.price) * orderItem.quantity).toFixed(2));

    const created = await prisma.$transaction(async (tx) => {
      const claim = await tx.return.create({
        data: {
          returnNumber: claimNumber,
          orderId: order.id,
          userId,
          reason: fullReason,
          refundAmount,
          images: rawImages.map((u) => u.trim()),
          items: {
            create: [
              {
                name: orderItem.name,
                quantity: orderItem.quantity,
                price: Number(orderItem.price),
                productId: orderItem.productId,
              },
            ],
          },
        },
        select: { id: true, returnNumber: true },
      });

      await tx.adminNotification.create({
        data: {
          type: 'WARRANTY_CLAIM',
          title: `New Warranty Claim ${claim.returnNumber}`,
          message: `Order #${order.orderNumber} — ${orderItem.name}: ${reasonLabel} (${resolutionLabel})`,
          orderId: order.id,
        },
      });

      return claim;
    });

    return NextResponse.json(
      {
        success: true,
        claim: {
          id: created.id,
          claimNumber: created.returnNumber,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('POST /api/warranty error:', error);
    return NextResponse.json({ error: 'Failed to submit warranty claim' }, { status: 500 });
  }
}
