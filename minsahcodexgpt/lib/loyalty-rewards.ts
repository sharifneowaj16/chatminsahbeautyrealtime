export interface LoyaltyRewardCatalogItem {
  id: string;
  name: string;
  points: number;
  description: string;
  category: 'discount' | 'shipping';
  couponType: 'FIXED' | 'FREE_SHIPPING';
  discountValue: number;
  minPurchase: number;
}

export const LOYALTY_REWARDS: LoyaltyRewardCatalogItem[] = [
  {
    id: 'free-shipping-300',
    name: 'Free Delivery Voucher',
    points: 300,
    description: 'Free shipping on your next order over ৳500',
    category: 'shipping',
    couponType: 'FREE_SHIPPING',
    discountValue: 0,
    minPurchase: 500,
  },
  {
    id: 'discount-100-500',
    name: '৳100 Off Checkout Voucher',
    points: 500,
    description: 'Get ৳100 instant discount on orders over ৳500',
    category: 'discount',
    couponType: 'FIXED',
    discountValue: 100,
    minPurchase: 500,
  },
  {
    id: 'discount-200-900',
    name: '৳200 Off Checkout Voucher',
    points: 900,
    description: 'Get ৳200 instant discount on orders over ৳1,000',
    category: 'discount',
    couponType: 'FIXED',
    discountValue: 200,
    minPurchase: 1000,
  },
  {
    id: 'discount-500-2000',
    name: '৳500 Off VIP Voucher',
    points: 2000,
    description: 'Get ৳500 instant discount on orders over ৳2,000',
    category: 'discount',
    couponType: 'FIXED',
    discountValue: 500,
    minPurchase: 2000,
  },
];

export function getLoyaltyRewardById(rewardId: string): LoyaltyRewardCatalogItem | undefined {
  return LOYALTY_REWARDS.find((r) => r.id === rewardId);
}

export function getLoyaltyTierInfo(points: number) {
  if (points >= 5000) {
    return {
      tier: 'premium' as const,
      label: 'Premium',
      nextTierLabel: null as string | null,
      nextTierMinPoints: null as number | null,
      pointsToNext: 0,
      progressPct: 100,
    };
  }
  if (points >= 1000) {
    const pct = Math.min(100, Math.round(((points - 1000) / 4000) * 100));
    return {
      tier: 'vip' as const,
      label: 'VIP',
      nextTierLabel: 'Premium',
      nextTierMinPoints: 5000,
      pointsToNext: Math.max(0, 5000 - points),
      progressPct: pct,
    };
  }
  const pct = Math.min(100, Math.round((points / 1000) * 100));
  return {
    tier: 'customer' as const,
    label: 'Customer',
    nextTierLabel: 'VIP',
    nextTierMinPoints: 1000,
    pointsToNext: Math.max(0, 1000 - points),
    progressPct: pct,
  };
}

export function parseLoyaltyCouponPoints(description?: string | null): number {
  if (!description) return 0;
  const match = description.match(/\((\d+)\s*pts\)/i);
  return match ? Number(match[1]) || 0 : 0;
}
