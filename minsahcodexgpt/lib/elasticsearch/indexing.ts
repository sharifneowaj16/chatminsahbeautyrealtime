/**
 * lib/elasticsearch/indexing.ts
 *
 * Product indexing operations for Elasticsearch v9.
 *
 * ES v9 notes:
 *   - bulk() accepts { operations: [...] } (no body)
 *   - indices.create() accepts settings/mappings directly
 *   - All responses fully typed
 */

import { esClient, PRODUCT_INDEX, productIndexMapping, indexExists } from '../elasticsearch';
import { isSellableSearchProduct, transformProductToES } from '../search/productTransformer';
import { ACTIVE_PRODUCT_PRISMA_WHERE, buildActiveProductESFilters } from '../search/activeProductFilter';
import { cacheDeletePattern } from '../cache/redis';
import prisma from '../prisma';

// ─── Prisma include for full product data ──────────────────────────────

export const productInclude = {
  images: { orderBy: { sortOrder: 'asc' as const } },
  category: { include: { parent: { include: { parent: true } } } },
  brand: true,
  reviews: { where: { isApproved: true }, select: { rating: true } },
  variants: {
    where: { isActive: true, deletedAt: null },
    select: {
      id: true,
      sku: true,
      name: true,
      price: true,
      salePrice: true,
      quantity: true,
      isActive: true,
      deletedAt: true,
      attributes: true,
      image: true,
    },
    take: 25,
  },
} as const;

export async function invalidateSearchCaches(): Promise<void> {
  await Promise.allSettled([
    cacheDeletePattern('cache:search:p1:*'),
    cacheDeletePattern('cache:suggest:*'),
    cacheDeletePattern('search:v1:trending:*'),
  ]);
}

// ─── Create index with mappings ────────────────────────────────────────

export async function createProductIndex(): Promise<boolean> {
  try {
    const exists = await indexExists(PRODUCT_INDEX);

    if (exists) {
      console.log(`ℹ️  Index "${PRODUCT_INDEX}" already exists — skipping creation`);
      return true;
    }

    await esClient.indices.create({
      index: PRODUCT_INDEX,
      settings: productIndexMapping.settings,
      mappings: productIndexMapping.mappings,
    });

    console.log(`✅ Index "${PRODUCT_INDEX}" created with beauty_search analyzer`);
    return true;
  } catch (error) {
    console.error('❌ Error creating product index:', error);
    return false;
  }
}

// ─── Index a single product ────────────────────────────────────────────

export async function indexProduct(product: any): Promise<boolean> {
  try {
    // Phase 20: inactive or soft-deleted products must never remain searchable.
    if (!isSellableSearchProduct(product)) {
      return await deleteProduct(product.id);
    }

    const doc = transformProductToES(product);

    await esClient.index({
      index: PRODUCT_INDEX,
      id: product.id,
      document: doc,
    });

    // No refresh here — let ES auto-refresh (1s default) for performance
    console.log(`✅ Product ${product.id} indexed`);
    return true;
  } catch (error) {
    console.error(`❌ Error indexing product ${product.id}:`, error);
    return false;
  }
}

// ─── Update a product (partial) ────────────────────────────────────────

export async function updateProduct(
  productId: string,
  updates: Record<string, unknown>
): Promise<boolean> {
  try {
    // Phase 20: if a partial update makes the product non-sellable, remove it from ES.
    if (
      updates.isActive === false ||
      updates.deletedAt != null ||
      updates.status === 'inactive' ||
      updates.status === 'deleted' ||
      updates.status === 'draft' ||
      updates.visibility === 'hidden'
    ) {
      return await deleteProduct(productId);
    }

    const fullProduct = await prisma.product.findUnique({
      where: { id: productId },
      include: productInclude,
    });

    if (!fullProduct || !isSellableSearchProduct(fullProduct)) {
      return await deleteProduct(productId);
    }

    const ok = await indexProduct(fullProduct);
    if (ok) {
      await invalidateSearchCaches();
    }
    return ok;
  } catch (error) {
    console.error(`❌ Error updating product ${productId}:`, error);
    return false;
  }
}

// ─── Delete a product ──────────────────────────────────────────────────

export async function deleteProduct(productId: string): Promise<boolean> {
  try {
    await esClient.delete({
      index: PRODUCT_INDEX,
      id: productId,
    });

    console.log(`✅ Product ${productId} deleted from index`);
    return true;
  } catch (error: unknown) {
    // 404 = not in index, that's fine
    if (
      typeof error === 'object' &&
      error !== null &&
      'meta' in error &&
      (error as { meta: { statusCode: number } }).meta?.statusCode === 404
    ) {
      console.warn(`⚠️  Product ${productId} was not in index`);
      return true;
    }
    console.error(`❌ Error deleting product ${productId}:`, error);
    return false;
  }
}

// ─── Bulk index products ───────────────────────────────────────────────

export async function bulkIndexProducts(
  products: any[]
): Promise<boolean> {
  try {
    const sellableProducts = products.filter(isSellableSearchProduct);

    if (sellableProducts.length === 0) return true;

    const operations = sellableProducts.flatMap((product) => {
      const doc = transformProductToES(product);
      return [
        { index: { _index: PRODUCT_INDEX, _id: product.id } },
        doc,
      ];
    });

    const result = await esClient.bulk({ operations, refresh: false });

    if (result.errors) {
      const erroredDocuments = result.items.filter(
        (item) => item.index?.error
      );
      console.error(
        `⚠️  Bulk index had ${erroredDocuments.length} errors:`,
        erroredDocuments.map((d) => d.index?.error)
      );
      return false;
    }

    console.log(`✅ Bulk indexed ${sellableProducts.length} active products`);
    return true;
  } catch (error) {
    console.error('❌ Error bulk indexing products:', error);
    return false;
  }
}

// ─── Index ALL products from database ──────────────────────────────────

export async function indexAllProducts(targetIndex: string = PRODUCT_INDEX): Promise<boolean> {
  const BATCH_SIZE = 500;

  try {
    const total = await prisma.product.count({
      where: ACTIVE_PRODUCT_PRISMA_WHERE,
    });
    console.log(`📊 Total active products eligible for search indexing: ${total}`);

    if (total === 0) {
      console.log('ℹ️  No products to index');
      return true;
    }

    let skip = 0;
    let indexed = 0;
    let hadBulkErrors = false;

    while (skip < total) {
      const products = await prisma.product.findMany({
        where: ACTIVE_PRODUCT_PRISMA_WHERE,
        orderBy: { id: 'asc' },
        skip,
        take: BATCH_SIZE,
        include: productInclude,
      });

      if (products.length === 0) break;

      const operations = products.flatMap((product) => {
        const doc = transformProductToES(product);
        return [
          { index: { _index: targetIndex, _id: product.id } },
          doc,
        ];
      });

      const result = await esClient.bulk({ operations, refresh: false });

      if (result.errors) {
        hadBulkErrors = true;
        const erroredDocuments = result.items.filter(
          (item) => item.index?.error
        );
        console.error(
          `⚠️  Batch errors: ${erroredDocuments.length}`,
          erroredDocuments.slice(0, 3).map((d) => d.index?.error)
        );
      }

      indexed += products.length;
      console.log(`📦 Progress (${targetIndex}): ${indexed}/${total}`);
      skip += BATCH_SIZE;
    }

    await esClient.indices.refresh({ index: targetIndex });
    const stats = await esClient.count({ index: targetIndex });
    console.log(`✅ Total documents in ${targetIndex}: ${stats.count}`);

    return !hadBulkErrors;
  } catch (error) {
    console.error('❌ Error indexing all products:', error);
    return false;
  }
}

// ─── Zero-Downtime Alias Reindex (ES 9.2 Best Practice) ────────────────

export async function reindexAllProducts(): Promise<boolean> {
  const versionedIndex = `${PRODUCT_INDEX}_v${Date.now()}`;
  try {
    console.log(`🔄 Starting zero-downtime reindex -> ${versionedIndex}`);

    await esClient.indices.create({
      index: versionedIndex,
      settings: productIndexMapping.settings,
      mappings: productIndexMapping.mappings,
    });

    const ok = await indexAllProducts(versionedIndex);
    if (!ok) {
      await esClient.indices.delete({ index: versionedIndex }).catch(() => {});
      return false;
    }

    const aliasExists = await esClient.indices.existsAlias({ name: PRODUCT_INDEX }).catch(() => false);
    if (aliasExists) {
      const aliasMap = await esClient.indices.getAlias({ name: PRODUCT_INDEX }).catch(() => ({} as Record<string, unknown>));
      const oldIndices = Object.keys(aliasMap).filter((idx) => idx !== versionedIndex);
      const actions: Array<
        | { remove: { index: string; alias: string } }
        | { add: { index: string; alias: string; is_write_index: boolean } }
      > = [
        ...oldIndices.map((idx) => ({ remove: { index: idx, alias: PRODUCT_INDEX } })),
        { add: { index: versionedIndex, alias: PRODUCT_INDEX, is_write_index: true } },
      ];
      await esClient.indices.updateAliases({ actions });
      for (const oldIdx of oldIndices) {
        await esClient.indices.delete({ index: oldIdx }).catch(() => {});
      }
    } else {
      const concreteExists = await indexExists(PRODUCT_INDEX);
      if (concreteExists) {
        await esClient.indices.delete({ index: PRODUCT_INDEX });
      }
      await esClient.indices.updateAliases({
        actions: [{ add: { index: versionedIndex, alias: PRODUCT_INDEX, is_write_index: true } }],
      });
    }

    await invalidateSearchCaches();
    console.log(`✅ Zero-downtime reindex complete: alias "${PRODUCT_INDEX}" -> ${versionedIndex}`);
    return true;
  } catch (error) {
    console.error('❌ Error reindexing products:', error);
    await esClient.indices.delete({ index: versionedIndex }).catch(() => {});
    return false;
  }
}

// ─── Simple search wrapper ─────────────────────────────────────────────

export async function searchProducts(
  query: string,
  options: {
    page?: number;
    limit?: number;
    category?: string;
    minPrice?: number;
    maxPrice?: number;
    inStock?: boolean;
    sort?: string;
  } = {}
) {
  const {
    page = 1,
    limit = 20,
    category,
    minPrice,
    maxPrice,
    inStock,
    sort = 'relevance',
  } = options;

  const must: any[] = [];
  const filter: any[] = buildActiveProductESFilters();

  if (query.trim()) {
    must.push({
      multi_match: {
        query,
        fields: [
          'name^5',
          'focusKeyword^4',
          'brand^3',
          'secondaryKeywords^3',
          'searchTags^3',
          'synonyms^3',
          'banglaSearchTerms^3',
          'category^2',
          'buyingIntentKeywords^2.5',
          'reviewKeywords^2',
          'entities^2',
          'description^1.5',
          'tags^2',
        ],
        type: 'best_fields',
        fuzziness: 'AUTO',
        prefix_length: 2,
      },
    });
  } else {
    must.push({ match_all: {} });
  }

  if (category) filter.push({ term: { category } });

  if (minPrice !== undefined || maxPrice !== undefined) {
    const range: Record<string, number> = {};
    if (minPrice !== undefined) range.gte = minPrice;
    if (maxPrice !== undefined) range.lte = maxPrice;
    filter.push({ range: { price: range } });
  }

  if (inStock) filter.push({ term: { inStock: true } });

  let sortOrder: any[] = [{ _score: 'desc' }];
  switch (sort) {
    case 'price_asc':     sortOrder = [{ price: 'asc' }, { _score: 'desc' }]; break;
    case 'price_desc':    sortOrder = [{ price: 'desc' }, { _score: 'desc' }]; break;
    case 'newest':        sortOrder = [{ createdAt: 'desc' }, { _score: 'desc' }]; break;
    case 'rating':        sortOrder = [{ rating: 'desc' }, { _score: 'desc' }]; break;
    case 'discount_desc': sortOrder = [{ discount: 'desc' }, { _score: 'desc' }, { createdAt: 'desc' }]; break;
  }

  const response = await esClient.search({
    index: PRODUCT_INDEX,
    from: (page - 1) * limit,
    size: limit,
    query: { bool: { must, filter } },
    sort: sortOrder,
    highlight: {
      // Phase 26: prevent source field HTML from being returned unescaped in highlight snippets.
      encoder: 'html',
      fields: { name: {}, description: {} },
      pre_tags: ['<mark>'],
      post_tags: ['</mark>'],
    },
  });

  const hits = response.hits.hits;
  const products = hits.map((hit) => ({
    ...(hit._source as Record<string, unknown>),
    _score: hit._score,
    _highlights: hit.highlight,
  }));

  // ES v9: hits.total is always { value, relation }
  const total =
    typeof response.hits.total === 'object'
      ? response.hits.total.value
      : (response.hits.total ?? 0);

  return { products, total, page, limit, totalPages: Math.ceil(total / limit) };
}
