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

// GET /api/cart - Get user's cart
export async function GET(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const cartItems = await prisma.cartItem.findMany({
      where: { userId },
      include: {
        product: {
          include: {
            images: { take: 1, orderBy: { sortOrder: 'asc' } },
            brand: true,
            variants: {
              where: { isActive: true, deletedAt: null },
              orderBy: { id: 'asc' },
            },
          },
        },
        variant: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Format cart items with authoritative active sale price & free delivery offer flag
    const now = new Date();
    const items = cartItems.map((item) => {
      const prodOffer = resolveProductOffer({ product: item.product, now });
      const varOffer = item.variant ? resolveProductOffer({ product: item.product, variant: item.variant, now }) : null;
      const hasFreeDelivery =
        isDeliveryOfferActive(item.product, now) &&
        String(item.product.deliveryOfferType ?? '').toUpperCase() === 'FREE';
      return {
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        lineKey: item.lineKey,
        pricingSource: item.pricingSource,
        campaignRef: item.campaignRef,
        bundleId: item.bundleId,
        bundleGroupId: item.bundleGroupId,
        bundleInstanceId: item.bundleInstanceId,
        product: {
          id: item.product.id,
          name: item.product.name,
          slug: item.product.slug,
          price: prodOffer.effectivePrice,
          image: item.product.images[0]?.url || null,
          brand: item.product.brand?.name || null,
          sku: item.product.sku,
          stock: prodOffer.availableQuantity,
          trackInventory: item.product.trackInventory,
          allowBackorder: item.product.allowBackorder,
          hasFreeDelivery,
          weight: item.product.weight ? item.product.weight.toNumber() : null,
          shippingWeight: toOptionalNumber(item.product.shippingWeight),
          variants: item.product.variants?.map((v) => {
            const vOffer = resolveProductOffer({ product: item.product, variant: v, now });
            return {
              id: v.id,
              name: v.name,
              price: vOffer.effectivePrice,
              stock: vOffer.availableQuantity,
              sku: v.sku,
              attributes: v.attributes,
              image: v.image || null,
            };
          }) || [],
        },
        variant: item.variant
          ? {
              id: item.variant.id,
              name: item.variant.name,
              price: varOffer?.effectivePrice ?? prodOffer.effectivePrice,
              stock: varOffer?.availableQuantity ?? item.variant.quantity,
              sku: item.variant.sku,
              attributes: item.variant.attributes,
            }
          : null,
      };
    });

    // Calculate totals
    const subtotal = items.reduce((sum, item) => {
      const price = item.variant?.price || item.product.price;
      return sum + price * item.quantity;
    }, 0);

    return NextResponse.json({
      items,
      summary: {
        itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
        subtotal,
        shipping: 0, // Calculate based on shipping rules
        tax: 0, // Calculate based on tax rules
        total: subtotal,
      },
    });
  } catch (error) {
    console.error('Error fetching cart:', error);
    return NextResponse.json({ error: 'Failed to fetch cart' }, { status: 500 });
  }
}

// POST /api/cart - Add item to cart
export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const {
      productId,
      variantId,
      quantity: rawQuantity = 1,
      lineKey: clientLineKey,
      pricingSource = 'REGULAR',
      campaignRef = null,
      bundleId = null,
      bundleGroupId = null,
      bundleInstanceId = null,
    } = body;
    const quantity = Math.trunc(Number(rawQuantity));

    if (!productId) {
      return NextResponse.json({ error: 'productId is required' }, { status: 400 });
    }

    if (!Number.isFinite(quantity) || quantity < 1) {
      return NextResponse.json({ error: 'quantity must be at least 1' }, { status: 400 });
    }

    // Verify product exists. Some older cards may pass slug, so accept both.
    const product = await prisma.product.findFirst({
      where: {
        isActive: true,
        OR: [
          { id: productId },
          { slug: productId },
        ],
      },
      include: { variants: true },
    });

    if (!product) {
      return NextResponse.json({ error: 'Product not found or inactive' }, { status: 404 });
    }

    const resolvedProductId = product.id;

    // If variantId is provided, verify it belongs to this product
    if (variantId) {
      const variant = product.variants.find((v) => v.id === variantId);
      if (!variant) {
        return NextResponse.json({ error: 'Invalid variant for this product' }, { status: 400 });
      }

      // Check variant stock only when inventory is enforced for this product.
      if (product.trackInventory && !product.allowBackorder && variant.quantity < quantity) {
        return NextResponse.json(
          { error: 'Insufficient stock for this variant' },
          { status: 400 }
        );
      }
    } else {
      // Check product stock
      if (product.trackInventory && !product.allowBackorder && product.quantity < quantity) {
        return NextResponse.json({ error: 'Insufficient stock' }, { status: 400 });
      }
    }

    const targetLineKey = clientLineKey || generateCanonicalLineKey({
      pricingSource: pricingSource || 'REGULAR',
      campaignRef: campaignRef || null,
      bundleId: bundleId || null,
      bundleGroupId: bundleGroupId || null,
      bundleInstanceId: bundleInstanceId || null,
      productId: resolvedProductId,
      variantId: variantId || null,
    });

    // Check if line item already exists using deterministic canonical lineKey
    const existing = await prisma.cartItem.findFirst({
      where: {
        userId,
        lineKey: targetLineKey,
      },
    });

    let cartItem;

    if (existing) {
      // Update quantity
      const newQuantity = existing.quantity + quantity;

      // Check stock again for the new quantity
      const availableStock = variantId
        ? product.variants.find((v) => v.id === variantId)?.quantity || 0
        : product.quantity;

      if (product.trackInventory && !product.allowBackorder && newQuantity > availableStock) {
        return NextResponse.json(
          { error: 'Cannot add more items than available stock' },
          { status: 400 }
        );
      }

      cartItem = await prisma.cartItem.update({
        where: { id: existing.id },
        data: {
          quantity: newQuantity,
          lineKey: targetLineKey,
          pricingSource: pricingSource || 'REGULAR',
          campaignRef: campaignRef || null,
          bundleId: bundleId || null,
          bundleGroupId: bundleGroupId || null,
          bundleInstanceId: bundleInstanceId || null,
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
    } else {
      // Create new cart item
      cartItem = await prisma.cartItem.create({
        data: {
          userId,
          productId: resolvedProductId,
          variantId: variantId || null, // Explicitly set null if undefined
          quantity,
          lineKey: targetLineKey,
          pricingSource: pricingSource || 'REGULAR',
          campaignRef: campaignRef || null,
          bundleId: bundleId || null,
          bundleGroupId: bundleGroupId || null,
          bundleInstanceId: bundleInstanceId || null,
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
    }

    const postNow = new Date();
    const postProdOffer = resolveProductOffer({ product: cartItem.product, now: postNow });
    const postVarOffer = cartItem.variant
      ? resolveProductOffer({ product: cartItem.product, variant: cartItem.variant, now: postNow })
      : null;
    const postHasFreeDelivery =
      isDeliveryOfferActive(cartItem.product, postNow) &&
      String(cartItem.product.deliveryOfferType ?? '').toUpperCase() === 'FREE';

    return NextResponse.json({
      success: true,
      item: {
        id: cartItem.id,
        productId: cartItem.productId,
        variantId: cartItem.variantId,
        quantity: cartItem.quantity,
        lineKey: cartItem.lineKey,
        pricingSource: cartItem.pricingSource,
        campaignRef: cartItem.campaignRef,
        bundleId: cartItem.bundleId,
        bundleGroupId: cartItem.bundleGroupId,
        bundleInstanceId: cartItem.bundleInstanceId,
        product: {
          id: cartItem.product.id,
          name: cartItem.product.name,
          slug: cartItem.product.slug,
          price: postProdOffer.effectivePrice,
          image: cartItem.product.images[0]?.url || null,
          brand: cartItem.product.brand?.name || null,
          sku: cartItem.product.sku,
          stock: postProdOffer.availableQuantity,
          trackInventory: cartItem.product.trackInventory,
          allowBackorder: cartItem.product.allowBackorder,
          hasFreeDelivery: postHasFreeDelivery,
          weight: cartItem.product.weight ? cartItem.product.weight.toNumber() : null,
          shippingWeight: toOptionalNumber(cartItem.product.shippingWeight),
        },
        variant: cartItem.variant
          ? {
              id: cartItem.variant.id,
              name: cartItem.variant.name,
              price: postVarOffer?.effectivePrice ?? postProdOffer.effectivePrice,
              stock: postVarOffer?.availableQuantity ?? cartItem.variant.quantity,
              sku: cartItem.variant.sku,
              attributes: cartItem.variant.attributes,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Error adding to cart:', error);
    return NextResponse.json({ error: 'Failed to add item to cart' }, { status: 500 });
  }
}

// PUT /api/cart - Update cart item quantity
export async function PUT(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { itemId, quantity: rawQuantity } = body;
    const quantity = Math.trunc(Number(rawQuantity));

    if (!itemId) {
      return NextResponse.json({ error: 'itemId is required' }, { status: 400 });
    }

    if (!Number.isFinite(quantity) || quantity < 1) {
      return NextResponse.json({ error: 'quantity must be at least 1' }, { status: 400 });
    }

    // Find cart item
    const cartItem = await prisma.cartItem.findFirst({
      where: { id: itemId, userId },
      include: { product: true, variant: true },
    });

    if (!cartItem) {
      return NextResponse.json({ error: 'Cart item not found' }, { status: 404 });
    }

    // Check stock
    const availableStock = cartItem.variant
      ? cartItem.variant.quantity
      : cartItem.product.quantity;

    if (cartItem.product.trackInventory && !cartItem.product.allowBackorder && quantity > availableStock) {
      return NextResponse.json(
        { error: `Only ${availableStock} items available in stock` },
        { status: 400 }
      );
    }

    // Update quantity
    const updated = await prisma.cartItem.update({
      where: { id: itemId },
      data: { quantity },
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

    const putNow = new Date();
    const putProdOffer = resolveProductOffer({ product: updated.product, now: putNow });
    const putVarOffer = updated.variant
      ? resolveProductOffer({ product: updated.product, variant: updated.variant, now: putNow })
      : null;
    const putHasFreeDelivery =
      isDeliveryOfferActive(updated.product, putNow) &&
      String(updated.product.deliveryOfferType ?? '').toUpperCase() === 'FREE';

    return NextResponse.json({
      success: true,
      item: {
        id: updated.id,
        productId: updated.productId,
        variantId: updated.variantId,
        quantity: updated.quantity,
        product: {
          id: updated.product.id,
          name: updated.product.name,
          price: putProdOffer.effectivePrice,
          image: updated.product.images[0]?.url || null,
          sku: updated.product.sku,
          stock: putProdOffer.availableQuantity,
          trackInventory: updated.product.trackInventory,
          allowBackorder: updated.product.allowBackorder,
          hasFreeDelivery: putHasFreeDelivery,
          weight: updated.product.weight ? updated.product.weight.toNumber() : null,
          shippingWeight: toOptionalNumber(updated.product.shippingWeight),
        },
        variant: updated.variant
          ? {
              id: updated.variant.id,
              name: updated.variant.name,
              price: putVarOffer?.effectivePrice ?? putProdOffer.effectivePrice,
              stock: putVarOffer?.availableQuantity ?? updated.variant.quantity,
              sku: updated.variant.sku,
              attributes: updated.variant.attributes,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Error updating cart:', error);
    return NextResponse.json({ error: 'Failed to update cart item' }, { status: 500 });
  }
}

// DELETE /api/cart - Remove item from cart
export async function DELETE(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const itemId = searchParams.get('itemId');

    if (!itemId) {
      await prisma.cartItem.deleteMany({
        where: { userId },
      });

      return NextResponse.json({ success: true, message: 'Cart cleared' });
    }

    // Verify ownership
    const cartItem = await prisma.cartItem.findFirst({
      where: { id: itemId, userId },
    });

    if (!cartItem) {
      return NextResponse.json({ error: 'Cart item not found' }, { status: 404 });
    }

    // Delete item
    await prisma.cartItem.delete({
      where: { id: itemId },
    });

    return NextResponse.json({ success: true, message: 'Item removed from cart' });
  } catch (error) {
    console.error('Error removing from cart:', error);
    return NextResponse.json({ error: 'Failed to remove item from cart' }, { status: 500 });
  }
}
