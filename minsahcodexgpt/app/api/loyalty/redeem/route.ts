import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { CouponType } from '@/generated/prisma/client';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { checkRateLimit } from '@/lib/cache/redis';
import { getLoyaltyRewardById } from '@/lib/loyalty-rewards';

export const dynamic = 'force-dynamic';

function generateVoucherCode(): string {
  const random = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `GLOW-${random}`;
}

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await checkRateLimit(`loyalty:redeem:${userId}`, 10, 3600);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many redemption attempts. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(rl.resetIn) } }
      );
    }

    const body = (await request.json().catch(() => null)) as { rewardId?: unknown } | null;
    const rewardId = typeof body?.rewardId === 'string' ? body.rewardId.trim() : '';
    const reward = getLoyaltyRewardById(rewardId);

    if (!reward) {
      return NextResponse.json({ error: 'Invalid reward selected' }, { status: 400 });
    }

    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const code = generateVoucherCode();

    const result = await prisma.$transaction(async (tx) => {
      // Atomic conditional decrement prevents race-condition double spending
      const decremented = await tx.user.updateMany({
        where: {
          id: userId,
          status: 'ACTIVE',
          loyaltyPoints: { gte: reward.points },
        },
        data: {
          loyaltyPoints: { decrement: reward.points },
        },
      });

      if (decremented.count !== 1) {
        return null;
      }

      const coupon = await tx.coupon.create({
        data: {
          code,
          description: `${reward.name} (${reward.points} pts) [uid:${userId}]`,
          type: reward.couponType === 'FREE_SHIPPING' ? CouponType.FREE_SHIPPING : CouponType.FIXED,
          value: reward.discountValue,
          minPurchase: reward.minPurchase,
          usageLimit: 1,
          perUserLimit: 1,
          startDate: new Date(),
          endDate: expiresAt,
          isActive: true,
        },
        select: {
          id: true,
          code: true,
          type: true,
          value: true,
          minPurchase: true,
          endDate: true,
        },
      });

      const updatedUser = await tx.user.findUnique({
        where: { id: userId },
        select: { loyaltyPoints: true },
      });

      return {
        coupon,
        remainingPoints: updatedUser?.loyaltyPoints ?? 0,
      };
    });

    if (!result) {
      return NextResponse.json(
        { error: 'Insufficient Glow Points balance for this voucher.' },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        voucher: {
          id: result.coupon.id,
          code: result.coupon.code,
          name: reward.name,
          pointsSpent: reward.points,
          minPurchase: reward.minPurchase,
          expiresAt: result.coupon.endDate?.toISOString() ?? expiresAt.toISOString(),
        },
        remainingPoints: result.remainingPoints,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('POST /api/loyalty/redeem error:', error);
    return NextResponse.json({ error: 'Failed to redeem voucher' }, { status: 500 });
  }
}
