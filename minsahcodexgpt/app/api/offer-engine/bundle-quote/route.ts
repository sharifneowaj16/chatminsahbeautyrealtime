import { NextRequest, NextResponse } from 'next/server';
import { calculateServerBundleQuote } from '@/lib/commerce/bundle-pricing';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 12) {
      return NextResponse.json(
        { success: false, error: 'Between 1 and 12 bundle items are required' },
        { status: 400 },
      );
    }

    const items = rawItems
      .map((entry: Record<string, unknown>) => ({
        productId: typeof entry?.productId === 'string' ? entry.productId.trim() : '',
        variantId: typeof entry?.variantId === 'string' && entry.variantId.trim() ? entry.variantId.trim() : null,
        quantity: Math.max(1, Math.min(20, Math.trunc(Number(entry?.quantity) || 1))),
      }))
      .filter((item: { productId: string }) => Boolean(item.productId));

    if (items.length === 0) {
      return NextResponse.json({ success: false, error: 'Valid product IDs required' }, { status: 400 });
    }

    const quote = await calculateServerBundleQuote(items);
    return NextResponse.json(
      { success: true, quote },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[POST /api/offer-engine/bundle-quote] Error:', error);
    return NextResponse.json({ success: false, error: 'Failed to calculate bundle quote' }, { status: 500 });
  }
}
