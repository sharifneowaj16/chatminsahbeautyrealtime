#!/usr/bin/env tsx

/**
 * Elasticsearch v9 Migration Script
 *
 * Migrates the products index to v9 configuration with:
 *   - Synonym filter (70+ beauty product terms)
 *   - Beauty search analyzer (query-time synonym expansion)
 *   - Updated field mappings for spell correction
 *
 * Usage:
 *   npx tsx scripts/migrate-to-v9.ts
 */

import { testConnection, PRODUCT_INDEX } from '../lib/elasticsearch';
import { reindexAllProducts } from '../lib/elasticsearch/indexing';
import { esClient } from '../lib/elasticsearch';

async function main() {
  console.log('🚀 Elasticsearch v9 Migration Starting...\n');
  console.log('📋 Features being added:');
  console.log('   ✅ Synonym filter (70+ beauty terms)');
  console.log('   ✅ Spell correction support');
  console.log('   ✅ Promotional boosting fields');
  console.log('   ✅ Trending search tracking\n');

  // Step 1: Test connection
  console.log('📡 Step 1: Testing Elasticsearch connection...');
  const connected = await testConnection();

  if (!connected) {
    console.error('❌ Failed to connect to Elasticsearch');
    console.error('💡 Make sure:');
    console.error('   - Elasticsearch container is running');
    console.error('   - ELASTICSEARCH_URL is set in .env');
    console.error('   - ELASTIC_PASSWORD is set in .env');
    process.exit(1);
  }

  console.log('✅ Connected to Elasticsearch\n');

  // Step 2: Run alias-safe zero-downtime reindex (works for both concrete index & alias)
  console.log('📦 Step 2: Running zero-downtime alias reindex with ES 9.2 mappings...');
  const reindexed = await reindexAllProducts();
  if (!reindexed) {
    console.error('❌ Failed to reindex products');
    process.exit(1);
  }

  // Step 3: Verify settings across concrete indices behind alias
  console.log('\n🔍 Step 3: Verifying index settings...');
  try {
    const settings = await esClient.indices.getSettings({ index: PRODUCT_INDEX });
    const hasSynonyms = JSON.stringify(settings).includes('beauty_synonym_filter');

    if (hasSynonyms) {
      console.log('✅ Synonym filter confirmed in index settings');
    } else {
      console.warn('⚠️  Synonym filter not found in settings — verify manually');
    }
  } catch {
    console.warn('⚠️  Could not verify index settings');
  }

  console.log('\n🎉 Migration completed successfully!\n');
  console.log('📋 What to test next:');
  console.log('');
  console.log('   # 1. Spell correction ("did you mean?")');
  console.log('   curl "http://localhost:3000/api/search?q=lipstik" | jq \'.data.spellSuggestion\'');
  console.log('');
  console.log('   # 2. Synonym expansion');
  console.log('   curl "http://localhost:3000/api/search?q=face%20cream" | jq \'.data.pagination.total\'');
  console.log('   # Should return moisturizers, lotions, etc.');
  console.log('');
  console.log('   # 3. Promotional boosting');
  console.log('   curl "http://localhost:3000/api/search?q=lipstick" | jq \'.data.products[0].isFeatured\'');
  console.log('   # Featured products should rank first');
  console.log('');
  console.log('   # 4. Trending searches');
  console.log('   curl "http://localhost:3000/api/search/suggestions?trending=true" | jq');
  console.log('   # Run some searches first to populate trending data');
  console.log('');
  console.log('💡 Notes:');
  console.log('   - Synonyms apply at query time (search_analyzer), not index time');
  console.log('   - Spell correction uses term suggester with "popular" mode');
  console.log('   - Promotional boosts: Featured 2.0x, Flash Sale 1.8x, New 1.3x');
  console.log('   - Trending data accumulates as users perform searches\n');
}

main()
  .then(() => {
    console.log('✨ Done!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('💥 Fatal error:', error);
    process.exit(1);
  });
