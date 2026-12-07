#!/usr/bin/env node
// One-off migration helper: backfill each product's real catalog taxonomy —
// Super Type / Opening / Size / Sub-Type / Pattern / Budget / discontinued —
// from a snapshot of the real MASTER STOCK sheet, so the Catalog page's
// "Filter Search" panel has real data to work from, and discontinued SKUs
// can be excluded everywhere in the customer catalog.
//
// Usage (dry run — prints a match report, writes nothing):
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//     node scripts/backfill-product-taxonomy.mjs
//
// Once the report looks right, add --apply to actually write:
//   ...same env var... node scripts/backfill-product-taxonomy.mjs --apply
//
// MATCHING: by product name against scripts/data/master-stock.json (an
// exported snapshot of the sheet's MASTER STOCK tab — its STOCK column),
// compared case-insensitively and trimmed — same convention as
// scripts/migrate-product-images.mjs. A product that doesn't match any
// sheet row is reported, never guessed; a sheet row whose name is shared by
// more than one row is skipped and flagged rather than picked at random.
//
// The data file is a point-in-time snapshot (exported into the chat this
// script was written in) — if the sheet has changed since (new SKUs,
// renames, a product newly marked DISCONTINUED), re-export MASTER STOCK and
// replace scripts/data/master-stock.json before re-running this with
// --apply; this script never reads the live sheet itself.
//
// Uses the Firebase Admin SDK, which bypasses Firestore Security Rules
// entirely (same as the other scripts here). Never commit the service
// account JSON to git.

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const apply = args.includes('--apply');

const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credPath) {
  console.error('Set GOOGLE_APPLICATION_CREDENTIALS to the service account JSON path.');
  process.exit(1);
}

const serviceAccount = JSON.parse(readFileSync(credPath, 'utf8'));
initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

const sheetRows = JSON.parse(readFileSync(join(__dirname, 'data', 'master-stock.json'), 'utf8'));

function key(name) {
  return (name || '').trim().toLowerCase();
}

const byNameKey = new Map(); // name key -> sheet row
const collisions = new Set();
for (const row of sheetRows) {
  const k = key(row.name);
  if (!k) continue;
  if (byNameKey.has(k)) {
    collisions.add(k);
  } else {
    byNameKey.set(k, row);
  }
}

const productsSnap = await db.collection('products').get();
const products = productsSnap.docs.map((d) => ({ sku: d.id, ...d.data() }));

const matched = [];
const unmatched = [];
for (const p of products) {
  const k = key(p.name);
  if (!k || collisions.has(k)) {
    unmatched.push(p);
    continue;
  }
  const row = byNameKey.get(k);
  if (row) {
    matched.push({ product: p, row });
  } else {
    unmatched.push(p);
  }
}

console.log(`${matched.length} of ${products.length} product(s) in Firestore matched a row in the sheet snapshot by name.`);

if (unmatched.length) {
  console.log(`\nNo matching sheet row for these ${unmatched.length} product(s) — check for a renamed/newer SKU not yet in the snapshot:`);
  unmatched.slice(0, 40).forEach((p) => console.log(`  ${p.name} (${p.sku})`));
  if (unmatched.length > 40) console.log(`  ...and ${unmatched.length - 40} more`);
}

if (collisions.size) {
  console.log(`\nWARNING: more than one sheet row shares this same name — skipped, needs manual review:`);
  collisions.forEach((k) => console.log(`  ${k}`));
}

const discontinuedCount = matched.filter((m) => m.row.discontinued).length;
console.log(`\n${discontinuedCount} matched product(s) are marked DISCONTINUED and will be excluded from the customer catalog everywhere.`);

if (!apply) {
  console.log(`\nDry run only — nothing was written. Re-run with --apply once this report looks right.`);
  process.exit(0);
}

console.log(`\nWriting taxonomy for ${matched.length} product(s)...`);
let written = 0;
const failed = [];
for (const { product, row } of matched) {
  try {
    await db.doc(`products/${product.sku}`).set(
      {
        superType: row.superType || '',
        opening: row.opening || '',
        size: row.size || '',
        type2: row.type2 || '',
        pattern: row.pattern || '',
        budget: !!row.budget,
        discontinued: !!row.discontinued,
      },
      { merge: true }
    );
    written += 1;
  } catch (err) {
    failed.push({ sku: product.sku, message: err instanceof Error ? err.message : String(err) });
  }
}

console.log('');
console.log(`Wrote taxonomy for ${written} of ${matched.length} product(s).`);
if (failed.length) {
  console.log('Failed:');
  failed.forEach(({ sku, message }) => console.log(`  ${sku}: ${message}`));
}
