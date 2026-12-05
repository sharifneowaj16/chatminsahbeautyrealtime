import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { LOYALTY_CONFIG } from '@/types/user';
import {
  getLoyaltyTierInfo,
  LOYALTY_REWARDS,
  parseLoyaltyCouponPoints,
} from '@/lib/loyalty-rewards';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const [user, redeemedCoupons] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          createdAt: true,
          loyaltyPoints: true,
          referralCode: true,
          orders: {
            where: {
              OR: [
                { status: 'DELIVERED' },
                { deliveredAt: { not: null }, status: { in: ['CANCELLED', 'REFUNDED'] } },
              ],
            },
            orderBy: { updatedAt: 'desc' },
            take: 30,
            select: {
              id: true,
              orderNumber: true,
              total: true,
              status: true,
              createdAt: true,
              deliveredAt: true,
              cancelledAt: true,
              refundedAt: true,
              updatedAt: true,
            },
          },
          reviews: {
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: {
              id: true,
              createdAt: true,
              product: { select: { name: true } },
            },
          },
          referrals: {
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: {
              id: true,
              firstName: true,
              lastName: true,
              createdAt: true,
            },
          },
        },
      }),
      prisma.coupon.findMany({
        where: {
          description: { contains: `[uid:${userId}]` },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          code: true,
          description: true,
          type: true,
          value: true,
          minPurchase: true,
          usageCount: true,
          usageLimit: true,
          endDate: true,
          isActive: true,
          createdAt: true,
        },
      }),
    ]);

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const transactions = [
      {
        id: `signup-${user.id}`,
        type: 'earned' as const,
        category: 'earned' as const,
        points: LOYALTY_CONFIG.points_for_signup,
        description: 'Welcome signup bonus',
        createdAt: user.createdAt.toISOString(),
      },
      ...user.orders.flatMap((o) => {
        const pts = Math.max(Math.round(Number(o.total) * LOYALTY_CONFIG.points_per_bdt), 0);
        const earned = {
          id: `order-${o.id}`,
          type: 'earned' as const,
          category: 'earned' as const,
          points: pts,
          description: `Delivered Order #${o.orderNumber}`,
          createdAt: (o.deliveredAt ?? o.createdAt).toISOString(),
        };
        if (o.status === 'CANCELLED' || o.status === 'REFUNDED') {
          return [
            earned,
            {
              id: `clawback-${o.id}`,
              type: 'redeemed' as const,
              category: 'spent' as const,
              points: pts,
              description: `Clawback: Order #${o.orderNumber} (${o.status.toLowerCase()})`,
              createdAt: (o.cancelledAt ?? o.refundedAt ?? o.updatedAt).toISOString(),
            },
          ];
        }
        return [earned];
      }),
      ...user.reviews.map((r) => ({
        id: `review-${r.id}`,
        type: 'earned' as const,
        category: 'earned' as const,
        points: LOYALTY_CONFIG.points_for_review,
        description: `Verified review: ${r.product.name}`,
        createdAt: r.createdAt.toISOString(),
      })),
      ...user.referrals.map((ref) => ({
        id: `ref-${ref.id}`,
        type: 'earned' as const,
        category: 'earned' as const,
        points: LOYALTY_CONFIG.points_for_referral_signup,
        description: `Referral signup: ${[ref.firstName, ref.lastName].filter(Boolean).join(' ') || 'Friend'}`,
        createdAt: ref.createdAt.toISOString(),
      })),
      ...redeemedCoupons.map((c) => ({
        id: `voucher-${c.id}`,
        type: 'redeemed' as const,
        category: 'vouchers' as const,
        points: parseLoyaltyCouponPoints(c.description),
        description: `Redeemed Voucher ${c.code}`,
        code: c.code,
        createdAt: c.createdAt.toISOString(),
      })),
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const tierInfo = getLoyaltyTierInfo(user.loyaltyPoints);
    const vouchers = redeemedCoupons.map((c) => ({
      id: c.id,
      code: c.code,
      label: (c.description || '').replace(/\s*\[uid:[^\]]+\]/g, '').trim(),
      type: c.type,
      value: Number(c.value),
      minPurchase: c.minPurchase ? Number(c.minPurchase) : null,
      used: (c.usageLimit ?? 1) <= c.usageCount,
      active: c.isActive && (!c.endDate || c.endDate > new Date()) && c.usageCount < (c.usageLimit ?? 1),
      expiresAt: c.endDate ? c.endDate.toISOString() : null,
      createdAt: c.createdAt.toISOString(),
    }));

    return NextResponse.json(
      {
        currentPoints: user.loyaltyPoints,
        cashValueBdt: Math.floor(user.loyaltyPoints / LOYALTY_CONFIG.redemption_rate),
        redemptionRate: LOYALTY_CONFIG.redemption_rate,
        referralCode: user.referralCode,
        tier: tierInfo,
        rewards: LOYALTY_REWARDS,
        vouchers,
        transactions,
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (error) {
    console.error('GET /api/loyalty/summary error:', error);
    return NextResponse.json({ error: 'Failed to load loyalty summary' }, { status: 500 });
  }
}
