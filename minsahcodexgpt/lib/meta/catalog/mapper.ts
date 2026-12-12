import { resolveCatalogAvailability } from './domain/availability';
import { catalogAttributes } from './domain/attributes';
import { cleanCatalogCategory } from './domain/category';
import { resolveCatalogIdentifiers } from './domain/identifiers';
import { absoluteCatalogUrl, uniqueCatalogImages } from './domain/images';
import { money } from './domain/pricing';
import { resolveCatalogSale } from './domain/sale-period';
import type { CanonicalCatalogItem, CatalogCondition, CatalogMappedItem } from './domain/types';
import { validateCanonicalCatalogItem } from './validator';
import { resolveProductOffer } from '@/lib/commerce/product-offer';

export type CatalogIdentity = { itemId: string; groupId?: string };
export type CatalogIdentityResolver = (input: {
  productId: string;
  productSku: string;
  variantId?: string;
  variantSku?: string;
}) => CatalogIdentity;

export type CatalogVariantSource = {
  id: string;
  sku: string;
  name: string;
  price?: unknown;
  salePrice?: unknown;
  offerStartDate?: Date | null;
  offerEndDate?: Date | null;
  quantity: number;
  reservedQuantity: number;
  allowBackorder?: boolean | null;
  isActive?: boolean;
  deletedAt?: Date | null;
  availabilityMode?: string | null;
  preorderAvailableOn?: Date | null;
  condition?: string | null;
  gtin?: string | null;
  mpn?: string | null;
  barcode?: string | null;
  attributes?: unknown;
  image?: string | null;
};

export type CatalogProductSource = {
  id: string;
  sku: string;
  name: string;
  slug: string;
  description?: string | null;
  shortDescription?: string | null;
  price: unknown;
  salePrice?: unknown;
  offerStartDate?: Date | null;
  offerEndDate?: Date | null;
  quantity: number;
  reservedQuantity: number;
  trackInventory: boolean;
  allowBackorder: boolean;
  isActive: boolean;
  deletedAt?: Date | null;
  availabilityMode?: string | null;
  preorderAvailableOn?: Date | null;
  preOrderOption?: boolean;
  condition?: string | null;
  gtin?: string | null;
  mpn?: string | null;
  googleProductCategory?: string | null;
  facebookProductCategory?: string | null;
  canonicalUrl?: string | null;
  ogImageUrl?: string | null;
  isNew?: boolean;
  isFeatured?: boolean;
  productAttributes?: unknown;
  images: Array<{ url: string; isDefault?: boolean; sortOrder?: number }>;
  variants: CatalogVariantSource[];
  category?: { name: string } | null;
  brand?: { name: string } | null;
};

function text(value: string | null | undefined, max = 5000) {
  return value
    ?.replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max) || '';
}

function condition(value?: string | null): CatalogCondition {
  const normalized = value?.trim().toLowerCase();
  return normalized === 'used' || normalized === 'refurbished' ? normalized : 'new';
}

function buildItem(input: {
  product: CatalogProductSource;
  variant?: CatalogVariantSource;
  identity: CatalogIdentity;
  siteUrl?: string;
  currency: string;
  now: Date;
}): CatalogMappedItem | null {
  const { product, variant } = input;
  const isVariant = Boolean(variant);
  const siteUrl = (input.siteUrl || process.env.NEXT_PUBLIC_SITE_URL || 'https://minsahbeauty.cloud').replace(/\/$/, '');

  const offer = resolveProductOffer({
    product,
    variant,
    now: input.now,
    siteUrl,
  });
  if (!offer.includeInUpdates) return null;

  const productImages = uniqueCatalogImages(
    [
      product.images.find((image) => image.isDefault)?.url,
      ...product.images.map((image) => image.url),
      product.ogImageUrl,
    ],
    siteUrl
  );
  const variantImage = absoluteCatalogUrl(variant?.image, siteUrl);
  const fallbackImage =
    absoluteCatalogUrl('/images/categories/Skincare.png', siteUrl) ??
    'https://minsahbeauty.cloud/images/categories/Skincare.png';
  const imageLink = variantImage ?? productImages[0] ?? fallbackImage;
  const additionalImageLinks = Array.from(new Set(
    productImages.filter((url) => url !== imageLink)
  )).slice(0, 20);
  const attributes = catalogAttributes(variant?.attributes ?? product.productAttributes);
  const identifiers = resolveCatalogIdentifiers({
    variantGtin: variant?.gtin,
    productGtin: product.gtin,
    variantMpn: variant?.mpn,
    productMpn: product.mpn,
  });
  const category = cleanCatalogCategory(product.category?.name);
  const variantDisplayName = variant?.name?.trim();
  const isDuplicateVariantTitle =
    Boolean(variantDisplayName) &&
    variantDisplayName!.toLowerCase() === product.name.trim().toLowerCase();
  const title = text(
    variantDisplayName && !isDuplicateVariantTitle
      ? `${product.name} - ${variantDisplayName}`
      : product.name,
    150
  );
  const rawDesc = text(product.description ?? product.shortDescription ?? product.name);
  const description =
    rawDesc.length >= 40
      ? rawDesc
      : text(
          `${rawDesc} — Shop authentic ${product.name} at Minsah Beauty Bangladesh.`,
          5000
        );
  const baseLink = product.canonicalUrl ?? `/products/${product.slug}`;
  const linkWithVariant = variant?.id
    ? `${baseLink}?variant=${encodeURIComponent(variant.id)}`
    : baseLink;
  const link = absoluteCatalogUrl(linkWithVariant, siteUrl) ?? `${siteUrl}/products/${product.slug}`;

  const item: CanonicalCatalogItem = {
    sourceType: isVariant ? 'VARIANT' : 'PRODUCT',
    sourceId: variant?.id ?? product.id,
    retailerId: input.identity.itemId,
    itemGroupId: isVariant ? input.identity.groupId : undefined,
    title,
    description,
    availability: offer.availability,
    availabilityDate: offer.preorderAvailableOn ?? undefined,
    quantityToSellOnFacebook: offer.availableQuantity,
    condition: condition(variant?.condition ?? product.condition),
    price: money(offer.regularPrice, input.currency),
    sale: offer.catalogSale,
    link,
    imageLink,
    additionalImageLinks,
    brand: text(product.brand?.name ?? 'Minsah Beauty', 100),
    ...identifiers,
    productType: category,
    googleProductCategory: cleanCatalogCategory(product.googleProductCategory),
    facebookProductCategory: cleanCatalogCategory(product.facebookProductCategory),
    ...attributes,
    visibility: 'published',
    customLabels: {
      custom_label_0: product.isNew ? 'new_arrival' : 'standard',
      custom_label_1: product.isFeatured ? 'featured' : 'standard',
      ...(category ? { custom_label_2: category } : {}),
      custom_label_3: offer.saleState,
      custom_label_4: isVariant ? 'variant' : 'simple',
    },
  };
  const validation = validateCanonicalCatalogItem(item);
  if (offer.saleError) validation.errors.push(offer.saleError);
  return { item, validation };
}

export function mapProductToCatalogItems(input: {
  product: CatalogProductSource;
  resolveIdentity: CatalogIdentityResolver;
  siteUrl?: string;
  currency?: string;
  now?: Date;
}): CatalogMappedItem[] {
  const now = input.now ?? new Date();
  const currency = input.currency ?? 'BDT';
  const siteUrl = input.siteUrl || process.env.NEXT_PUBLIC_SITE_URL || 'https://minsahbeauty.cloud';
  if (input.product.variants.length === 0) {
    const identity = input.resolveIdentity({ productId: input.product.id, productSku: input.product.sku });
    const mapped = buildItem({ product: input.product, identity, siteUrl, currency, now });
    return mapped ? [mapped] : [];
  }
  return input.product.variants.flatMap((variant) => {
    const identity = input.resolveIdentity({
      productId: input.product.id,
      productSku: input.product.sku,
      variantId: variant.id,
      variantSku: variant.sku,
    });
    const mapped = buildItem({ product: input.product, variant, identity, siteUrl, currency, now });
    return mapped ? [mapped] : [];
  });
}
