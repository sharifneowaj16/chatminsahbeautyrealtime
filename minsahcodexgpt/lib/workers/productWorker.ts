/**
 * lib/workers/productWorker.ts
 *
 * Product Sync Worker — BullMQ 5.69.3
 *
 * Consumes jobs from the "product-sync" queue and syncs
 * Elasticsearch index with the PostgreSQL database.
 *
 * Run separately from Next.js:
 *   npx tsx lib/workers/productWorker.ts
 */

import { Worker, Job } from 'bullmq';
import {
  bullRedis,
  type ProductJobData,
  type IndexJobData,
  type DeleteJobData,
} from '@/lib/queue/productQueue';
import { isSellableSearchProduct, transformProductToES } from '@/lib/search/productTransformer';
import { invalidateSearchCaches, reindexAllProducts } from '@/lib/elasticsearch/indexing';
import { esClient, PRODUCT_INDEX } from '@/lib/elasticsearch';
import prisma from '@/lib/prisma';

// ─── Prisma include ────────────────────────────────────────────────────

const productInclude = {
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

// ─── Job handlers ──────────────────────────────────────────────────────

async function handleIndex(productId: string): Promise<void> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: productInclude,
  });

  if (!product) {
    console.warn(`[worker] Product ${productId} not found in DB — skipping`);
    await handleDelete(productId);
    return;
  }

  if (!isSellableSearchProduct(product)) {
    console.warn(`[worker] Product ${productId} is inactive/deleted — removing from ES`);
    await handleDelete(productId);
    return;
  }

  const doc = transformProductToES(product);

  await esClient.index({
    index: PRODUCT_INDEX,
    id: productId,
    document: doc,
  });

  await invalidateSearchCaches();
  console.log(`[worker] Indexed product ${productId} (${product.name})`);
}

async function handleDelete(productId: string): Promise<void> {
  try {
    await esClient.delete({ index: PRODUCT_INDEX, id: productId });
    console.log(`[worker] Deleted product ${productId} from ES`);
  } catch (err: unknown) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'meta' in err &&
      (err as { meta: { statusCode: number } }).meta?.statusCode === 404
    ) {
      console.warn(`[worker] Product ${productId} not in ES — nothing to delete`);
    } else {
      throw err;
    }
  }
  await invalidateSearchCaches();
}

async function handleReindex(): Promise<void> {
  const ok = await reindexAllProducts();
  if (!ok) {
    throw new Error('Zero-downtime product reindex failed');
  }
}

// ─── Worker ────────────────────────────────────────────────────────────

const globalForProductWorker = globalThis as unknown as {
  productWorker?: Worker<ProductJobData>;
};

export function startProductWorker(): Worker<ProductJobData> {
  if (globalForProductWorker.productWorker) {
    return globalForProductWorker.productWorker;
  }
  const worker = new Worker<ProductJobData>(
    'product-sync',
    async (job: Job<ProductJobData>) => {
      const { name, data } = job;

      try {
        switch (name) {
          case 'index': {
            const { productId } = data as IndexJobData;
            await handleIndex(productId);
            break;
          }
          case 'delete': {
            const { productId } = data as DeleteJobData;
            await handleDelete(productId);
            break;
          }
          case 'reindex': {
            await handleReindex();
            break;
          }
          default:
            console.warn(`[worker] Unknown job "${name}" — skipping`);
        }
      } catch (err) {
        console.error(`[worker] Job "${name}" (id=${job.id}) failed:`, err);
        throw err;
      }
    },
    {
      connection: bullRedis,
      concurrency: 3,
      limiter: {
        max: 50,
        duration: 1_000,
      },
    }
  );

  worker.on('completed', (job) => {
    console.log(`[worker] ✅ Job ${job.id} completed`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[worker] ❌ Job ${job?.id} failed:`, err.message);
  });

  worker.on('error', (err) => {
    console.error('[worker] Worker error:', err);
  });

  globalForProductWorker.productWorker = worker;
  console.log('[worker] 🚀 Product sync worker started (concurrency: 3)');
  return worker;
}

// ─── Auto-start when run directly ──────────────────────────────────────

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].includes('productWorker') ||
    process.argv[1].includes('worker'));

if (isDirectRun) {
  startProductWorker();
}
