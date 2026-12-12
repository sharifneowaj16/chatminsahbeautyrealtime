import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, ShieldCheck, Sparkles, Star } from 'lucide-react';
import prisma from '@/lib/prisma';
import { productPath } from '@/lib/product-url';
import { safeImageUrl } from '@/lib/safe-image';
import { formatPrice } from '@/utils/currency';
import { absoluteUrl } from '@/lib/seo';

export const revalidate = 60;

export const metadata: Metadata = {
  title: "Top Recommendations | Customer-Rated Beauty BD",
  description: "Highest customer-rated dermatologist-tested skincare and makeup favorites available across Bangladesh.",
  alternates: {
    canonical: absoluteUrl("/recommendations"),
  },
};

function toNumber(value: { toNumber?: () => number } | number | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  return value?.toNumber?.() ?? 0;
}

export default async function RecommendationsPage() {
  let products: Array<{
    id: string;
    name: string;
    slug: string;
    price: number;
    compareAtPrice: number | null;
    image: string;
    brandName: string;
    averageRating: number;
    reviewCount: number;
    inStock: boolean;
  }> = [];

  try {
    const rows = await prisma.product.findMany({
      where: {
        deletedAt: null,
        isActive: true,
      },
      orderBy: [{ averageRating: 'desc' }, { reviewCount: 'desc' }, { confirmedOrderCount: 'desc' }],
      take: 24,
      select: {
        id: true,
        name: true,
        slug: true,
        price: true,
        compareAtPrice: true,
        salePrice: true,
        quantity: true,
        averageRating: true,
        reviewCount: true,
        images: {
          orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
          take: 1,
          select: { url: true },
        },
        brand: { select: { name: true } },
      },
    });

    products = rows.map((row) => {
      const regular = toNumber(row.price);
      const sale = row.salePrice != null ? toNumber(row.salePrice) : null;
      const effective = sale && sale > 0 && sale < regular ? sale : regular;
      const compareAt =
        sale && sale > 0 && sale < regular
          ? regular
          : row.compareAtPrice != null && toNumber(row.compareAtPrice) > effective
            ? toNumber(row.compareAtPrice)
            : null;
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        price: effective,
        compareAtPrice: compareAt,
        image: safeImageUrl(row.images[0]?.url),
        brandName: row.brand?.name || 'Minsah Curated',
        averageRating: toNumber(row.averageRating),
        reviewCount: Number(row.reviewCount ?? 0),
        inStock: Number(row.quantity ?? 0) > 0,
      };
    });
  } catch {
    products = [];
  }

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#181C1A] pb-16">
      <div className="mx-auto max-w-[1440px] px-4 lg:px-8 pt-6 sm:pt-10">
        <header className="mb-8 flex flex-col gap-4 border-b border-[#E2DED8] pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1C3A13]/15 bg-[#EEF4EA] px-3 py-1 text-xs font-semibold text-[#1C3A13]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Highest Rated</span>
            </span>
            <h1 className="mt-3 text-2xl sm:text-4xl font-semibold tracking-tight text-[#1C3A13]">
              Top Recommendations
            </h1>
            <p className="mt-2 text-sm text-[#5A615D] leading-relaxed">
              Our most trusted, top-rated formulations loved by verified Minsah Beauty customers nationwide.
            </p>
          </div>
          <Link
            href="/shop?sort=highest-rated"
            className="inline-flex h-11 min-h-11 shrink-0 items-center justify-center gap-2 rounded-[8px] bg-[#1C3A13] px-5 text-sm font-medium text-white transition-[background-color,transform] duration-150 [@media(hover:hover)]:hover:bg-[#2A521D] active:scale-[0.98] touch-manipulation"
          >
            <span>Browse Full Shop</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </header>

        {products.length === 0 ? (
          <div className="rounded-3xl border border-[#E2DED8] bg-white p-10 text-center">
            <p className="text-base font-semibold text-[#1C3A13]">New authentic formulations arriving shortly</p>
            <p className="mt-1.5 text-sm text-[#5A615D]">
              Explore our full verified catalog for immediate nationwide delivery.
            </p>
            <Link
              href="/shop"
              className="mt-5 inline-flex h-12 min-h-[48px] items-center gap-2 rounded-[8px] bg-[#1C3A13] px-6 text-base font-medium text-white transition-[background-color,transform] duration-150 [@media(hover:hover)]:hover:bg-[#2A521D] active:scale-[0.98] touch-manipulation"
            >
              <span>Explore All Products</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
            {products.map((product) => {
              const discountPct =
                product.compareAtPrice && product.compareAtPrice > product.price
                  ? Math.round(((product.compareAtPrice - product.price) / product.compareAtPrice) * 100)
                  : 0;
              return (
                <article
                  key={product.id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-[#E2DED8] bg-white transition-[border-color,box-shadow] duration-200 [@media(hover:hover)]:hover:border-[#1C3A13]/35 [@media(hover:hover)]:hover:shadow-md"
                >
                  <Link
                    href={productPath(product)}
                    className="relative block aspect-square w-full overflow-hidden bg-[#F4F3EE]"
                  >
                    <Image
                      src={product.image}
                      alt={product.name}
                      fill
                      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                      className="object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    {discountPct > 0 && (
                      <span className="absolute left-2.5 top-2.5 rounded-full bg-[#1C3A13] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white">
                        -{discountPct}%
                      </span>
                    )}
                    {!product.inStock && (
                      <span className="absolute right-2.5 top-2.5 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium text-white">
                        Restocking
                      </span>
                    )}
                  </Link>

                  <div className="flex flex-1 flex-col p-3.5 sm:p-4">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4b6723] truncate">
                      {product.brandName}
                    </span>
                    <Link
                      href={productPath(product)}
                      className="mt-1 text-sm font-semibold text-[#181C1A] leading-snug line-clamp-2 group-hover:text-[#1B361B]"
                    >
                      {product.name}
                    </Link>

                    {product.reviewCount > 0 && (
                      <div className="mt-1.5 flex items-center gap-1 text-xs text-[#5A615D]">
                        <Star className="h-3.5 w-3.5 fill-[#4b6723] text-[#4b6723]" aria-hidden="true" />
                        <span className="font-semibold text-[#181C1A]">{product.averageRating.toFixed(1)}</span>
                        <span>({product.reviewCount})</span>
                      </div>
                    )}

                    <div className="mt-auto pt-3 flex items-baseline gap-1.5">
                      <span className="text-base font-bold text-[#1B361B] font-price">
                        {formatPrice(product.price)}
                      </span>
                      {product.compareAtPrice && (
                        <span className="text-xs text-[#828A85] line-through font-price">
                          {formatPrice(product.compareAtPrice)}
                        </span>
                      )}
                    </div>

                    <Link
                      href={productPath(product)}
                      className="mt-3 inline-flex min-h-10 w-full items-center justify-center rounded-full border border-[#1B361B]/20 bg-[#F4F3EE] px-4 text-xs font-semibold text-[#1B361B] transition hover:bg-[#1B361B] hover:text-white"
                    >
                      View Product
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="mt-10 flex items-center justify-center gap-2 rounded-2xl border border-[#E2DED8] bg-white px-4 py-3.5 text-xs text-[#5A615D]">
          <ShieldCheck className="h-4 w-4 text-[#1B361B] shrink-0" aria-hidden="true" />
          <span>100% Authentic Direct-Import Formulations &bull; Cash on Delivery Nationwide</span>
        </div>
      </div>
    </div>
  );
}
