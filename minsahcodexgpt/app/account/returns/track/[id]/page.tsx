import React from 'react';
import { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/nextauth';
import { notFound, redirect } from 'next/navigation';
import prisma from '@/lib/prisma';
import { ReturnStatusMobileView } from '@/components/account/mobile/return-status/ReturnStatusMobileView';
import { ReturnStatusData } from '@/components/account/mobile/return-status/types';

export const metadata: Metadata = {
  title: 'Return Tracking | Minsah Beauty',
  description: 'Track your Minsah Beauty return request status and refund updates.',
};

export default async function ReturnTrackPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    redirect(`/login?redirect=/account/returns/track/${encodeURIComponent(id)}`);
  }

  const returnRecord = await prisma.return.findFirst({
    where: {
      OR: [{ id }, { returnNumber: id }],
      userId: session.user.id,
    },
    include: {
      order: {
        select: {
          id: true,
          orderNumber: true,
          paymentMethod: true,
          shippingAddress: {
            select: { street1: true, street2: true, city: true, state: true, phone: true },
          },
        },
      },
      items: true,
    },
  });

  if (!returnRecord) {
    notFound();
  }

  const statusLower = returnRecord.status.toLowerCase();
  const reqDateStr = returnRecord.requestDate.toLocaleDateString('en-BD', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const updDateStr = returnRecord.updatedAt.toLocaleDateString('en-BD', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const timeline: NonNullable<ReturnStatusData['timeline']> = [
    {
      title: 'Return Request Submitted',
      description: returnRecord.reason,
      timestamp: reqDateStr,
      status: 'completed',
    },
    {
      title: statusLower === 'rejected' ? 'Request Reviewed' : 'Team Verification & Approval',
      description:
        statusLower === 'pending'
          ? 'Our support team is reviewing your request.'
          : statusLower === 'rejected'
            ? (returnRecord.adminNote || 'Request did not meet return criteria.')
            : 'Approved for pickup / inspection.',
      timestamp: statusLower !== 'pending' ? updDateStr : undefined,
      status: statusLower === 'pending' ? 'active' : 'completed',
    },
    {
      title: 'Pickup & Inspection',
      description: 'Item received and verified at Minsah Beauty hub.',
      status:
        statusLower === 'processing'
          ? 'active'
          : statusLower === 'completed'
            ? 'completed'
            : 'upcoming',
    },
    {
      title: 'Refund / Resolution Completed',
      description: `৳${Number(returnRecord.refundAmount).toLocaleString()} refund / replacement finalized.`,
      timestamp: statusLower === 'completed' ? updDateStr : undefined,
      status: statusLower === 'completed' ? 'completed' : 'upcoming',
    },
  ];

  const addr = returnRecord.order.shippingAddress;
  const returnData: ReturnStatusData = {
    returnNumber: returnRecord.returnNumber,
    orderNumber: returnRecord.order.orderNumber,
    orderId: returnRecord.order.id,
    status: statusLower,
    refundAmount: Number(returnRecord.refundAmount),
    paymentMethod: (returnRecord.order.paymentMethod || 'cod').toUpperCase(),
    accountNumber: addr?.phone || undefined,
    pickupWindow: statusLower === 'completed' ? 'Completed' : 'Scheduled by support team',
    pickupAddress: addr
      ? {
          street: [addr.street1, addr.street2].filter(Boolean).join(', '),
          area: addr.city,
          city: addr.state,
        }
      : undefined,
    items: returnRecord.items.map((it) => ({
      name: it.name,
      quantity: it.quantity,
      price: Number(it.price),
      image: returnRecord.images[0] ?? null,
      issueDescription: returnRecord.reason,
    })),
    timeline,
  };

  return (
    <div className="w-full max-w-3xl mx-auto">
      <ReturnStatusMobileView returnRecord={returnData} fullWidth />
    </div>
  );
}
