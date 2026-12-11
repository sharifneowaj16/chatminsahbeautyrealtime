'use client';

import React, { useCallback, useEffect, useState, use } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Edit,
  ExternalLink,
  AlertTriangle,
  Package,
  RefreshCw,
  Tag,
  Globe,
  Layers,
} from 'lucide-react';
import { useAdminAuth, PERMISSIONS } from '@/contexts/AdminAuthContext';
import { adminFetchJson } from '@/lib/adminFetch';

interface AdminProductVariantView {
  id: string;
  sku: string;
  name: string;
  price: number;
  salePrice: number | null;
  stock: number;
  attributes?: Record<string, unknown>;
}

interface AdminProductImageView {
  id?: string;
  url: string;
  alt?: string;
  isDefault?: boolean;
}

interface AdminProductDetail {
  id: string;
  slug: string;
  sku: string;
  name: string;
  bengaliName?: string;
  description?: string;
  category?: string;
  subcategory?: string;
  brand?: string;
  originCountry?: string;
  status?: string;
  isActive?: boolean;
  isFeatured?: boolean;
  price: number;
  compareAtPrice?: number | null;
  salePrice?: string | number | null;
  costPrice?: number | null;
  stock?: number;
  quantity?: number;
  barcode?: string;
  gtin?: string;
  images?: AdminProductImageView[];
  variants?: AdminProductVariantView[];
  updatedAt?: string;
}

function formatMoney(value: number | string | null | undefined): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return `৳${num.toLocaleString('en-BD', { maximumFractionDigits: 2 })}`;
}

export default function ProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const productId = resolvedParams.id ? decodeURIComponent(resolvedParams.id) : '';
  const { hasPermission } = useAdminAuth();

  const [product, setProduct] = useState<AdminProductDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canView = hasPermission(PERMISSIONS.PRODUCTS_VIEW);
  const canEdit = hasPermission(PERMISSIONS.PRODUCTS_EDIT);

  const loadProductDetail = useCallback(async () => {
    if (!productId || !canView) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await adminFetchJson<{ product?: AdminProductDetail }>(
        `/api/admin/products/${encodeURIComponent(productId)}`,
      );
      if (!data?.product) {
        setError('Product not found.');
        setProduct(null);
        return;
      }
      setProduct(data.product);
    } catch (err) {
      setProduct(null);
      setError(err instanceof Error ? err.message : 'Failed to load product details.');
    } finally {
      setIsLoading(false);
    }
  }, [productId, canView]);

  useEffect(() => {
    void loadProductDetail();
  }, [loadProductDetail]);

  if (!canView) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-sm text-[#8a8f98]">You don&apos;t have permission to view products.</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <div className="flex items-center justify-center h-64 rounded-xl border border-[#232636] bg-[#161824]">
          <div className="text-center space-y-2">
            <div className="w-8 h-8 border-2 border-[#5e6ad2] border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs text-[#8a8f98]">Loading product details...</p>
          </div>
        </div>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="p-6 max-w-4xl mx-auto space-y-4">
        <Link
          href="/admin/products"
          className="inline-flex items-center gap-1.5 text-xs text-[#8a8f98] hover:text-[#f7f8f8] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Products
        </Link>
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-sm font-semibold text-rose-200">Unable to load product</h1>
              <p className="text-xs text-rose-300/80 mt-1">{error || 'Product not found.'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadProductDetail()}
            className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const variants = Array.isArray(product.variants) ? product.variants : [];
  const images = Array.isArray(product.images) ? product.images : [];
  const totalStock =
    variants.length > 0
      ? variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
      : Number(product.stock ?? product.quantity ?? 0);
  const costNum = product.costPrice != null ? Number(product.costPrice) : null;
  const effectivePrice =
    product.salePrice != null && Number(product.salePrice) > 0
      ? Number(product.salePrice)
      : Number(product.price || 0);
  const marginPct =
    costNum != null && costNum > 0 && effectivePrice > 0
      ? Math.round(((effectivePrice - costNum) / effectivePrice) * 100)
      : null;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#232636]">
        <div className="space-y-1 min-w-0">
          <Link
            href="/admin/products"
            className="inline-flex items-center gap-1.5 text-xs text-[#8a8f98] hover:text-[#f7f8f8] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Products
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-bold text-[#f7f8f8] tracking-tight truncate">
              {product.name}
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                product.isActive
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              {product.status || (product.isActive ? 'active' : 'inactive')}
            </span>
          </div>
          {product.bengaliName && (
            <p className="text-xs text-[#8a8f98]">{product.bengaliName}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {product.slug && (
            <Link
              href={`/products/${encodeURIComponent(product.slug)}`}
              target="_blank"
              className="h-9 px-3 rounded-lg border border-[#232636] bg-[#161824] hover:bg-[#1b1e2c] text-xs font-medium text-[#d0d6e0] inline-flex items-center gap-1.5 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Storefront
            </Link>
          )}
          {canEdit && (
            <Link
              href={`/admin/products/${encodeURIComponent(product.id)}/edit`}
              className="h-9 px-4 rounded-lg bg-[#5e6ad2] hover:bg-[#6d78d5] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Edit className="w-3.5 h-3.5" />
              Edit Product
            </Link>
          )}
        </div>
      </div>

      {/* Overview Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[#232636] bg-[#161824] p-4">
          <p className="text-[11px] text-[#8a8f98] uppercase tracking-wider">Selling Price</p>
          <p className="text-lg font-bold text-[#f7f8f8] mt-1">{formatMoney(effectivePrice)}</p>
          {product.salePrice != null && Number(product.salePrice) > 0 && (
            <p className="text-[11px] text-[#8a8f98] line-through">{formatMoney(product.price)}</p>
          )}
        </div>
        <div className="rounded-xl border border-[#232636] bg-[#161824] p-4">
          <p className="text-[11px] text-[#8a8f98] uppercase tracking-wider">Cost Price (Admin)</p>
          <p className="text-lg font-bold text-[#f7f8f8] mt-1">
            {costNum != null ? formatMoney(costNum) : 'Not set'}
          </p>
          {marginPct !== null && (
            <p className="text-[11px] text-emerald-400">Est. margin {marginPct}%</p>
          )}
        </div>
        <div className="rounded-xl border border-[#232636] bg-[#161824] p-4">
          <p className="text-[11px] text-[#8a8f98] uppercase tracking-wider">Total Stock</p>
          <p className="text-lg font-bold text-[#f7f8f8] mt-1">{totalStock} units</p>
          <p className="text-[11px] text-[#8a8f98]">{variants.length} variant(s)</p>
        </div>
        <div className="rounded-xl border border-[#232636] bg-[#161824] p-4">
          <p className="text-[11px] text-[#8a8f98] uppercase tracking-wider">Primary SKU</p>
          <p className="text-sm font-mono font-semibold text-[#f7f8f8] mt-1.5 break-all">
            {product.sku || '—'}
          </p>
          {product.barcode && (
            <p className="text-[11px] font-mono text-[#8a8f98] mt-0.5">Barcode: {product.barcode}</p>
          )}
        </div>
      </div>

      {/* Main Content Grid */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Left: Media + Description */}
        <div className="lg:col-span-2 space-y-5">
          <section className="rounded-xl border border-[#232636] bg-[#161824] p-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8a8f98] flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-[#5e6ad2]" />
              Catalog Media ({images.length})
            </h2>
            {images.length > 0 ? (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                {images.map((img, idx) => (
                  <div
                    key={img.id || `${img.url}-${idx}`}
                    className="relative aspect-square rounded-lg overflow-hidden border border-[#232636] bg-[#10121b]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.url}
                      alt={img.alt || product.name}
                      className="w-full h-full object-cover"
                    />
                    {img.isDefault && (
                      <span className="absolute top-1 left-1 rounded bg-[#5e6ad2] px-1.5 py-0.5 text-[9px] font-bold text-white">
                        Main
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#8a8f98]">No product images uploaded.</p>
            )}
          </section>

          <section className="rounded-xl border border-[#232636] bg-[#161824] p-4 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8a8f98] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#5e6ad2]" />
              Variants Matrix ({variants.length})
            </h2>
            {variants.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#232636] text-[11px] text-[#8a8f98]">
                      <th className="py-2 pr-3 font-medium">Variant</th>
                      <th className="py-2 pr-3 font-medium">SKU</th>
                      <th className="py-2 pr-3 font-medium">Price</th>
                      <th className="py-2 pr-3 font-medium">Sale</th>
                      <th className="py-2 font-medium text-right">Stock</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1b1e2c]">
                    {variants.map((v) => (
                      <tr key={v.id} className="text-[#d0d6e0]">
                        <td className="py-2.5 pr-3 font-medium text-[#f7f8f8]">{v.name}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">{v.sku}</td>
                        <td className="py-2.5 pr-3">{formatMoney(v.price)}</td>
                        <td className="py-2.5 pr-3">{v.salePrice ? formatMoney(v.salePrice) : '—'}</td>
                        <td className="py-2.5 text-right font-semibold">{v.stock}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-[#8a8f98]">Single-SKU product (no variants).</p>
            )}
          </section>

          {product.description && (
            <section className="rounded-xl border border-[#232636] bg-[#161824] p-4 space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8a8f98]">
                Description
              </h2>
              <p className="text-xs text-[#d0d6e0] whitespace-pre-line leading-relaxed">
                {product.description}
              </p>
            </section>
          )}
        </div>

        {/* Right: Metadata */}
        <div className="space-y-4">
          <section className="rounded-xl border border-[#232636] bg-[#161824] p-4 space-y-3 text-xs">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8a8f98] flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-[#5e6ad2]" />
              Catalog Classification
            </h2>
            <dl className="space-y-2.5">
              <div className="flex justify-between gap-3">
                <dt className="text-[#8a8f98]">Brand</dt>
                <dd className="text-[#f7f8f8] font-medium text-right">{product.brand || '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#8a8f98]">Category</dt>
                <dd className="text-[#f7f8f8] font-medium text-right">{product.category || '—'}</dd>
              </div>
              {product.subcategory && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#8a8f98]">Subcategory</dt>
                  <dd className="text-[#f7f8f8] text-right">{product.subcategory}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-[#8a8f98] inline-flex items-center gap-1">
                  <Globe className="w-3 h-3" /> Origin
                </dt>
                <dd className="text-[#f7f8f8] font-medium text-right">{product.originCountry || '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#8a8f98]">Slug</dt>
                <dd className="font-mono text-[11px] text-[#d0d6e0] text-right break-all">
                  {product.slug}
                </dd>
              </div>
              {product.gtin && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#8a8f98]">GTIN</dt>
                  <dd className="font-mono text-[11px] text-[#d0d6e0] text-right">{product.gtin}</dd>
                </div>
              )}
            </dl>
          </section>

          <div className="rounded-xl border border-[#232636] bg-[#10121b] p-4 text-xs text-[#8a8f98] leading-relaxed">
            This view is read-only to prevent partial field overwrites. Use{' '}
            <span className="text-[#f7f8f8] font-semibold">Edit Product</span> to update pricing,
            variants, cost price, images, or SEO fields safely.
          </div>
        </div>
      </div>
    </div>
  );
}
