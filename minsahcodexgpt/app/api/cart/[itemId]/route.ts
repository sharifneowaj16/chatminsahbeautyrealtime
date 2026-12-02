import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import prisma from '@/lib/prisma';
import { generateCanonicalLineKey } from '@/utils/cartItemHelper';
import { resolveProductOffer } from '@/lib/commerce/product-offer';
import { isDeliveryOfferActive } from '@/lib/delivery-pricing';

export const dynamic = 'force-dynamic';

function toOptionalNumber(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ itemId: string }> }
) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { itemId } = await params;
    const body = (await request.json()) as {
      quantity?: number | string;
      variantId?: string | null;
    };
    const rawQuantity = body.quantity;
    const variantId = body.variantId;

    const cartItem = await prisma.cartItem.findFirst({
      where: { id: itemId, userId },
      include: { product: true, variant: true },
    });

    if (!cartItem) {
      return NextResponse.json({ error: 'Cart item not found' }, { status: 404 });
    }

    let quantity = cartItem.quantity;
    if (rawQuantity !== undefined && rawQuantity !== null) {
      const parsedQty = Math.trunc(Number(rawQuantity));
      if (!Number.isFinite(parsedQty) || parsedQty < 0) {
        return NextResponse.json({ error: 'Valid quantity is required' }, { status: 400 });
      }
      quantity = parsedQty;
    }

    if (quantity === 0) {
      await prisma.cartItem.delete({ where: { id: itemId } });
      return NextResponse.json({ success: true, deleted: true });
    }

    let nextVariantId = cartItem.variantId;
    let targetVariant = cartItem.variant;

    if (variantId !== undefined) {
      if (variantId === null || variantId === '') {
        nextVariantId = null;
        targetVariant = null;
      } else {
        const foundVariant = await prisma.productVariant.findFirst({
          where: {
            id: variantId,
            productId: cartItem.productId,
            isActive: true,
            deletedAt: null,
          },
        });
        if (!foundVariant) {
          return NextResponse.json({ error: 'Variant not found for this product' }, { status: 404 });
        }
        nextVariantId = foundVariant.id;
        targetVariant = foundVariant;
      }
    }

    const availableStock = targetVariant
      ? targetVariant.quantity
      : cartItem.product.quantity;

    if (cartItem.product.trackInventory && !cartItem.product.allowBackorder && quantity > availableStock) {
      return NextResponse.json(
        { error: `Only ${availableStock} items available in stock` },
        { status: 400 }
      );
    }

    const targetLineKey = generateCanonicalLineKey({
      pricingSource: cartItem.pricingSource,
      campaignRef: cartItem.campaignRef,
      bundleId: cartItem.bundleId,
      bundleGroupId: cartItem.bundleGroupId,
      bundleInstanceId: cartItem.bundleInstanceId,
      productId: cartItem.productId,
      variantId: nextVariantId,
    });

    const updated = await prisma.cartItem.update({
      where: { id: itemId },
      data: {
        quantity,
        variantId: nextVariantId,
        lineKey: targetLineKey,
      },
      include: {
        product: {
          include: {
            images: { take: 1, orderBy: { sortOrder: 'asc' } },
            brand: true,
          },
        },
        variant: true,
      },
    });

    const patchNow = new Date();
    const patchProdOffer = resolveProductOffer({ product: updated.product, now: patchNow });
    const patchVarOffer = updated.variant
      ? resolveProductOffer({ product: updated.product, variant: updated.variant, now: patchNow })
      : null;
    const patchHasFreeDelivery =
      isDeliveryOfferActive(updated.product, patchNow) &&
      String(updated.product.deliveryOfferType ?? '').toUpperCase() === 'FREE';

    return NextResponse.json({
      success: true,
      item: {
        id: updated.id,
        productId: updated.productId,
        variantId: updated.variantId,
        quantity: updated.quantity,
        lineKey: updated.lineKey,
        pricingSource: updated.pricingSource,
        campaignRef: updated.campaignRef,
        bundleId: updated.bundleId,
        bundleGroupId: updated.bundleGroupId,
        bundleInstanceId: updated.bundleInstanceId,
        product: {
          id: updated.product.id,
          name: updated.product.name,
          slug: updated.product.slug,
          price: patchProdOffer.effectivePrice,
          image: updated.product.images[0]?.url || null,
          brand: updated.product.brand?.name || null,
          stock: patchProdOffer.availableQuantity,
          trackInventory: updated.product.trackInventory,
          allowBackorder: updated.product.allowBackorder,
          hasFreeDelivery: patchHasFreeDelivery,
          sku: updated.product.sku,
          weight: updated.product.weight ? updated.product.weight.toNumber() : null,
          shippingWeight: toOptionalNumber(updated.product.shippingWeight),
        },
        variant: updated.variant
          ? {
              id: updated.variant.id,
              name: updated.variant.name,
              price: patchVarOffer?.effectivePrice ?? patchProdOffer.effectivePrice,
              stock: patchVarOffer?.availableQuantity ?? updated.variant.quantity,
              sku: updated.variant.sku,
              attributes: updated.variant.attributes,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Error updating cart item:', error);
    return NextResponse.json({ error: 'Failed to update cart item' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ itemId: string }> }
) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { itemId } = await params;
    const cartItem = await prisma.cartItem.findFirst({
      where: { id: itemId, userId },
    });

    if (!cartItem) {
      return NextResponse.json({ error: 'Cart item not found' }, { status: 404 });
    }

    await prisma.cartItem.delete({ where: { id: itemId } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error removing cart item:', error);
    return NextResponse.json({ error: 'Failed to remove cart item' }, { status: 500 });
  }
}
