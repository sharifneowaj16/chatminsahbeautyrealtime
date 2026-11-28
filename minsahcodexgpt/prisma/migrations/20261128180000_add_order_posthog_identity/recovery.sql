-- Recovery / Rollback SQL: 20261128180000_add_order_posthog_identity
-- Safe & Idempotent: removes PostHog columns, index, and Prisma migration history row

BEGIN;

DROP INDEX IF EXISTS "Order_posthogDistinctId_idx";

ALTER TABLE "Order" DROP COLUMN IF EXISTS "posthogSessionId";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "posthogDistinctId";

DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261128180000_add_order_posthog_identity';

COMMIT;
