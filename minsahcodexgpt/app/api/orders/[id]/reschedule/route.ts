import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { checkRateLimit } from '@/lib/cache/redis';

export const dynamic = 'force-dynamic';

const ALLOWED_SLOTS = new Set([
  '10:00 AM – 01:00 PM',
  '01:00 PM – 05:00 PM',
  '05:00 PM – 09:00 PM',
]);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await checkRateLimit(`order:reschedule:${userId}`, 10, 3600);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many reschedule requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(rl.resetIn) } }
      );
    }

    const { id } = await params;
    const rawId = id.trim().replace(/^#/, '');
    const order = await prisma.order.findFirst({
      where: {
        userId,
        OR: [{ id: rawId }, { orderNumber: rawId }],
      },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        customerNote: true,
      },
    });

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    if (['DELIVERED', 'CANCELLED', 'REFUNDED'].includes(order.status)) {
      return NextResponse.json(
        { error: 'Completed or cancelled orders cannot be rescheduled.' },
        { status: 409 }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const preferredDate = typeof body.date === 'string' ? body.date.trim().slice(0, 60) : '';
    const timeSlot = typeof body.timeSlot === 'string' ? body.timeSlot.trim().slice(0, 60) : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 120) : '';
    const riderNotes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 160) : '';

    if (!preferredDate || !timeSlot || !ALLOWED_SLOTS.has(timeSlot)) {
      return NextResponse.json({ error: 'Valid delivery date and time slot are required.' }, { status: 400 });
    }

    const rescheduleSummary = `[Reschedule Request] ${preferredDate} (${timeSlot})${reason ? ` • Reason: ${reason}` : ''}${riderNotes ? ` • Note: ${riderNotes}` : ''}`;
    const nextCustomerNote = [order.customerNote?.trim(), rescheduleSummary].filter(Boolean).join('\n').slice(0, 1000);

    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: { customerNote: nextCustomerNote },
      });

      await tx.adminNotification.create({
        data: {
          type: 'DELIVERY_RESCHEDULE',
          title: `Delivery Reschedule Request #${order.orderNumber}`,
          message: rescheduleSummary,
          orderId: order.id,
        },
      });
    });

    return NextResponse.json({
      success: true,
      orderNumber: order.orderNumber,
      scheduledDate: preferredDate,
      timeSlot,
    });
  } catch (error) {
    console.error('POST /api/orders/[id]/reschedule error:', error);
    return NextResponse.json({ error: 'Failed to submit reschedule request' }, { status: 500 });
  }
}
