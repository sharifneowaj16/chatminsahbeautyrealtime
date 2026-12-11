import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireAdminPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { response } = await requireAdminPermission(
      request,
      ADMIN_PERMISSIONS.PRODUCTS_VIEW
    );
    if (response) return response;

    const reviews = await prisma.review.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        product: { select: { name: true } },
        user: { select: { firstName: true, lastName: true, email: true } },
      },
    });

    const formatted = reviews.map((r) => {
      const productName = r.product?.name || 'Unknown Product';
      const customerName =
        [r.user?.firstName, r.user?.lastName].filter(Boolean).join(' ') ||
        r.user?.email ||
        'Anonymous';
      const status = r.isApproved ? 'approved' : 'pending';

      return {
        id: r.id,
        product: productName,
        customer: customerName,
        rating: r.rating,
        title: r.title || 'Review',
        content: r.comment || '',
        status,
        createdAt: r.createdAt.toISOString().slice(0, 10),
      };
    });

    return NextResponse.json({ reviews: formatted });
  } catch (error) {
    console.error('Admin reviews GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
