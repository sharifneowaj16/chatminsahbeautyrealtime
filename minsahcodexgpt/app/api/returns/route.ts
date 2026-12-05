import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { checkRateLimit } from '@/lib/cache/redis';

export const dynamic = 'force-dynamic';

type ReturnItemInput = {
  orderItemId?: unknown;
  quantity?: unknown;
};

function generateReturnNumber() {
  const stamp = Date.now().toString(36).toUpperCase();
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `RET-${stamp}-${suffix}`;
}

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

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await checkRateLimit(`returns:create:${userId}`, 10, 3600);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many return requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(rl.resetIn) } }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
    const items: ReturnItemInput[] = Array.isArray(body.items) ? body.items : [];
    const rawImages = Array.isArray(body.images)
      ? (body.images as unknown[]).filter((image): image is string => typeof image === 'string' && image.trim().length > 0)
      : [];

    if (!orderId) {
      return NextResponse.json({ error: 'orderId is required' }, { status: 400 });
    }
    if (!reason) {
      return NextResponse.json({ error: 'reason is required' }, { status: 400 });
    }
    if (items.length === 0) {
      return NextResponse.json({ error: 'Select at least one item' }, { status: 400 });
    }
    if (rawImages.length > 4) {
      return NextResponse.json({ error: 'You can upload up to 4 images' }, { status: 400 });
    }
    if (rawImages.some((url) => !isSafeImageUrl(url))) {
      return NextResponse.json({ error: 'Invalid evidence image URL provided' }, { status: 400 });
    }
    const images = rawImages.map((u) => u.trim());

    const order = await prisma.order.findFirst({
      where: { id: orderId, userId },
      include: {
        items: true,
        returns: {
          orderBy: { requestDate: 'desc' },
          take: 1,
        },
      },
    });

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (!['DELIVERED', 'SHIPPED'].includes(order.status)) {
      return NextResponse.json({ error: 'This order is not eligible for return yet' }, { status: 403 });
    }
    if (order.returns.length > 0) {
      return NextResponse.json({ error: 'A return request already exists for this order' }, { status: 409 });
    }

    // Aggregate quantities per orderItemId so duplicate entries cannot inflate refundAmount
    const requestedQtyByOrderItem = new Map<string, number>();
    for (const item of items) {
      const orderItemId = typeof item.orderItemId === 'string' ? item.orderItemId.trim() : '';
      const qty = Number(item.quantity);
      if (!orderItemId || !Number.isInteger(qty) || qty <= 0) continue;
      requestedQtyByOrderItem.set(orderItemId, (requestedQtyByOrderItem.get(orderItemId) ?? 0) + qty);
    }

    if (requestedQtyByOrderItem.size === 0) {
      return NextResponse.json({ error: 'No valid return items found' }, { status: 400 });
    }

    const orderItemsById = new Map(order.items.map((item) => [item.id, item]));
    const returnItems: Array<{ name: string; quantity: number; price: number; productId: string | null }> = [];

    for (const [orderItemId, quantity] of requestedQtyByOrderItem.entries()) {
      const orderItem = orderItemsById.get(orderItemId);
      if (!orderItem) {
        return NextResponse.json({ error: 'Invalid order item selected' }, { status: 400 });
      }
      if (quantity > orderItem.quantity) {
        return NextResponse.json(
          { error: `Return quantity exceeds ordered quantity for ${orderItem.name}` },
          { status: 400 }
        );
      }
      returnItems.push({
        name: orderItem.name,
        quantity,
        price: Number(orderItem.price),
        productId: orderItem.productId,
      });
    }

    const refundAmount = Number(
      returnItems.reduce((sum, item) => sum + item.price * item.quantity, 0).toFixed(2)
    );

    const createdReturn = await prisma.$transaction(async (tx) => {
      const ret = await tx.return.create({
        data: {
          returnNumber: generateReturnNumber(),
          orderId: order.id,
          userId,
          reason,
          refundAmount,
          images,
          items: {
            create: returnItems.map((item) => ({
              name: item.name,
              quantity: item.quantity,
              price: item.price,
              productId: item.productId,
            })),
          },
        },
        include: { items: true },
      });

      await tx.adminNotification.create({
        data: {
          type: reason.startsWith('[WARRANTY]') ? 'WARRANTY_CLAIM' : 'RETURN_REQUEST',
          title: `${reason.startsWith('[WARRANTY]') ? 'New Warranty Claim' : 'New Return Request'} ${ret.returnNumber}`,
          message: `Order #${order.orderNumber} (${returnItems.length} item${returnItems.length > 1 ? 's' : ''}) — ${reason.slice(0, 180)}`,
          orderId: order.id,
        },
      });

      return ret;
    });

    return NextResponse.json(
      {
        returnRequest: {
          id: createdReturn.id,
          returnNumber: createdReturn.returnNumber,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error creating return request:', error);
    return NextResponse.json({ error: 'Failed to create return request' }, { status: 500 });
  }
}
