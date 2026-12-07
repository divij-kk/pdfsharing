#!/usr/bin/env node
// One-off migration helper: backfill each product's real catalog taxonomy —
// Super Type / Opening / Size / Sub-Type / Pattern / Budget / discontinued —
// by reading the LIVE "MASTER STOCK" tab of the real Google Sheet every time
// this runs, so the Catalog page's "Filter Search" panel always reflects
// whatever the sheet currently says, and discontinued SKUs stay excluded
// everywhere in the customer catalog.
//
// ONE-TIME SETUP (both free, both in Google Cloud Console for this Firebase
// project — same project the service account JSON belongs to):
//   1. Enable the "Google Sheets API".
//   2. Share the MASTER STOCK spreadsheet with this service account's
//      email (it's the "client_email" field inside the JSON key file) —
//      Viewer access is enough, this script never writes to the sheet.
//
// Usage (dry run — reads the live sheet, prints a match report, writes
// nothing to Firestore):
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//     node scripts/backfill-product-taxonomy.mjs
//
// Once the report looks right, add --apply to actually write to Firestore:
//   ...same env var... node scripts/backfill-product-taxonomy.mjs --apply
//
// The spreadsheet ID is hardcoded below to the real MASTER STOCK sheet;
// override it with MASTER_STOCK_SHEET_ID if that sheet ever moves.
//
// MATCHING: by product name against the sheet's STOCK column, compared
// case-insensitively and trimmed — same convention as
// scripts/migrate-product-images.mjs. A product that doesn't match any
// sheet row is reported, never guessed; a sheet row whose name is shared by
// more than one row is skipped and flagged rather than picked at random.
//
// Uses the Firebase Admin SDK for Firestore, which bypasses Security Rules
// entirely (same as the other scripts here). Never commit the service
// account JSON to git.

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { google } from 'googleapis';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');

const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credPath) {
  console.error('Set GOOGLE_APPLICATION_CREDENTIALS to the service account JSON path.');
  process.exit(1);
}

const SPREADSHEET_ID = process.env.MASTER_STOCK_SHEET_ID || '10Cnv2RfTSQ7B6rTpuXOeQNxgd0VFMkXtB_Gk8VULvOc';
const SHEET_RANGE = "'MASTER STOCK'!A1:M";

const serviceAccount = JSON.parse(readFileSync(credPath, 'utf8'));
initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

// Reuses the exact same service account as a Sheets API client — it only
// needs read access, and only to this one spreadsheet (see the setup notes
// above for sharing it with this account's email).
const sheetsAuth = new google.auth.JWT({
  email: serviceAccount.client_email,
  key: serviceAccount.private_key,
  scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
});
const sheets = google.sheets({ version: 'v4', auth: sheetsAuth });

console.log('Reading the live "MASTER STOCK" tab...');
let values;
try {
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: SHEET_RANGE });
  values = res.data.values || [];
} catch (err) {
  console.error('\nCould not read the sheet:', err instanceof Error ? err.message : String(err));
  console.error(`\nMake sure:`);
  console.error(`  - the sheet is shared with ${serviceAccount.client_email} (Viewer is enough)`);
  console.error(`  - the Google Sheets API is enabled for this project in Google Cloud Console`);
  process.exit(1);
}

if (values.length < 2) {
  console.error('The sheet came back with no data rows — check SHEET_RANGE / the tab name.');
  process.exit(1);
}

const [header, ...dataRows] = values;

// Column positions are looked up by header NAME, not a hardcoded index, so
// a reordered (not renamed) column in the sheet doesn't silently break this.
function colIndex(name) {
  return header.findIndex((h) => (h || '').toString().trim().toUpperCase() === name);
}
const idx = {
  stock: colIndex('STOCK'),
  budget: colIndex('BUDGET'),
  superType: colIndex('SUPER TYPE'),
  type2: colIndex('TYPE 2'),
  size: colIndex('SIZE'),
  relevance: colIndex('RELEVANCE'),
  pattern: colIndex('PATTERN'),
  opening: colIndex('OPENING'),
};
const missingCol = Object.entries(idx).find(([, i]) => i === -1);
if (missingCol) {
  console.error(`Expected a column in the header row for "${missingCol[0]}" — not found. Has MASTER STOCK's header row changed?`);
  process.exit(1);
}

const sheetRows = dataRows
  .filter((r) => (r[idx.stock] || '').toString().trim())
  .map((r) => ({
    name: r[idx.stock],
    superType: r[idx.superType] || '',
    opening: r[idx.opening] || '',
    size: r[idx.size] || '',
    type2: r[idx.type2] || '',
    pattern: r[idx.pattern] || '',
    budget: (r[idx.budget] || '') === 'BUDGET',
    discontinued: (r[idx.relevance] || '') === 'DISCONTINUED',
  }));

console.log(`Fetched ${sheetRows.length} row(s) from the live sheet.`);

function key(name) {
  return (name || '').toString().trim().toLowerCase();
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

console.log(`${matched.length} of ${products.length} product(s) in Firestore matched a row in the live sheet by name.`);

if (unmatched.length) {
  console.log(`\nNo matching sheet row for these ${unmatched.length} product(s) — check for a renamed/removed SKU:`);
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
