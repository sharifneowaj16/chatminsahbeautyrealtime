-- Up Migration: Add PostHog identity & session stitching columns to Order
-- Safe & Idempotent for PostgreSQL 16 (nullable TEXT columns = metadata-only, zero table rewrite)

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "posthogDistinctId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "posthogSessionId" TEXT;

CREATE INDEX IF NOT EXISTS "Order_posthogDistinctId_idx" ON "Order"("posthogDistinctId");
