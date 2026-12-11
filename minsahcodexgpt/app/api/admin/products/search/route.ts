import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireAdminPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { Prisma } from '@/generated/prisma/client';
import { getTrustedClientIp } from '@/lib/security/client-ip';
import { enforceAdminProductRateLimit } from '@/lib/admin/product-admin-guard';
type Decimal = Prisma.Decimal;
const Decimal = Prisma.Decimal;

export const dynamic = 'force-dynamic';

// GET /api/admin/products/search?q=query
// Quick search for products during order creation
// Returns: id, name, sku, price, quantity, isActive
export async function GET(request: NextRequest) {
  try {
    const { admin, response } = await requireAdminPermission(
      request,
      ADMIN_PERMISSIONS.PRODUCTS_VIEW
    );
    if (response) return response;

    const rateLimited = await enforceAdminProductRateLimit({
      adminId: admin!.adminId,
      ip: getTrustedClientIp(request),
      action: 'search',
    });
    if (rateLimited) return rateLimited;

    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q') || '';

    if (!q.trim()) {
      return NextResponse.json({ products: [] });
    }

    const query = q.trim();
    const limit = 15;

    // Search: name, sku, barcode
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      OR: [
        { name: { contains: query, mode: 'insensitive' } },
        { sku: { contains: query, mode: 'insensitive' } },
        { barcode: { contains: query, mode: 'insensitive' } },
      ],
    };

    const products = await prisma.product.findMany({
      where,
      take: limit,
      select: {
        id: true,
        name: true,
        slug: true,
        sku: true,
        price: true,
        quantity: true,
        isActive: true,
        images: {
          where: { isDefault: true },
          take: 1,
          select: { url: true },
        },
        variants: {
          select: {
            id: true,
            name: true,
            sku: true,
            price: true,
            quantity: true,
            attributes: true,
            image: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Shape response
    const result = products.map((p) => {
      const basePrice = parseFloat(p.price.toString());
      return {
        id: p.id,
        name: p.name,
        slug: p.slug,
        sku: p.sku,
        price: basePrice,
        stock: p.quantity,
        isActive: p.isActive,
        image: p.images[0]?.url ?? null,
        images: p.images.map((img) => ({ url: img.url })),
        variants: p.variants.map((v) => ({
          id: v.id,
          name: v.name,
          sku: v.sku,
          price: v.price ? parseFloat(v.price.toString()) : basePrice,
          stock: v.quantity,
          attributes: (v.attributes as Record<string, string>) ?? {},
          image: v.image ?? undefined,
        })),
      };
    });

    return NextResponse.json({ products: result });
  } catch (error) {
    console.error('Admin product search error:', error);
    return NextResponse.json({ error: 'Search failed' }, { status: 500 });
  }
}
