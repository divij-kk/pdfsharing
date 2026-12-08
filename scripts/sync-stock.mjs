#!/usr/bin/env node
// One-off / re-runnable helper: pulls each SKU's current stock quantity from
// the live "STOCK" tab (a DIFFERENT tab of the same spreadsheet
// backfill-product-taxonomy.mjs reads from "MASTER STOCK") and writes it onto
// the matching Firestore products/{sku} doc as `stock` — this is what the
// Product Images page's STOCK column displays.
//
// ONE-TIME SETUP: none beyond what backfill-product-taxonomy.mjs already
// needed — same service account, same spreadsheet, just a different tab, and
// that account already has Viewer access to the whole file.
//
// Usage (dry run — reads the live sheet, prints a match report, writes
// nothing to Firestore):
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//     node scripts/sync-stock.mjs
//
// Once the report looks right, add --apply to actually write to Firestore:
//   ...same env var... node scripts/sync-stock.mjs --apply
//
// MATCHING: primarily by BARCODE (the "STOCK" tab's column B) against the
// Firestore doc id (sku) — every row checked lines up this way, and it's a
// cleaner key than name-matching (no collision risk). Any product that
// doesn't match by barcode falls back to a name match against the tab's
// NAME column (same convention as backfill-product-taxonomy.mjs), for the
// handful of rows where the sheet's barcode disagrees with the Firestore doc
// id. A product matched by neither is reported, never guessed.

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
const SHEET_RANGE = "'STOCK'!A1:J";

const serviceAccount = JSON.parse(readFileSync(credPath, 'utf8'));
initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

// Reuses the exact same service account as a Sheets API client — read-only,
// same as backfill-product-taxonomy.mjs.
const sheetsAuth = new google.auth.JWT({
  email: serviceAccount.client_email,
  key: serviceAccount.private_key,
  scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
});
const sheets = google.sheets({ version: 'v4', auth: sheetsAuth });

console.log('Reading the live "STOCK" tab...');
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

// Column positions are looked up by header NAME, not a hardcoded index, so a
// reordered (not renamed) column in the sheet doesn't silently break this.
function colIndex(name) {
  return header.findIndex((h) => (h || '').toString().trim().toUpperCase() === name);
}
const idx = { name: colIndex('NAME'), barcode: colIndex('BARCODE'), stock: colIndex('STOCK') };
const missingCol = Object.entries(idx).find(([, i]) => i === -1);
if (missingCol) {
  console.error(
    `Expected a column in the header row for "${missingCol[0]}" — not found. Has the STOCK tab's header row changed?`
  );
  process.exit(1);
}

function key(v) {
  return (v || '').toString().trim().toLowerCase();
}

const sheetRows = dataRows
  .map((r) => ({ name: r[idx.name] || '', barcode: r[idx.barcode] || '', stock: r[idx.stock] }))
  .filter((r) => r.name || r.barcode);

console.log(`Fetched ${sheetRows.length} row(s) from the live sheet.`);

const byBarcode = new Map();
const byName = new Map();
const barcodeCollisions = new Set();
const nameCollisions = new Set();
for (const row of sheetRows) {
  const bk = key(row.barcode);
  if (bk) {
    if (byBarcode.has(bk)) barcodeCollisions.add(bk);
    else byBarcode.set(bk, row);
  }
  const nk = key(row.name);
  if (nk) {
    if (byName.has(nk)) nameCollisions.add(nk);
    else byName.set(nk, row);
  }
}

const productsSnap = await db.collection('products').get();
const products = productsSnap.docs.map((d) => ({ sku: d.id, ...d.data() }));

const matched = [];
const unmatched = [];
let byBarcodeCount = 0;
let byNameCount = 0;
for (const p of products) {
  const bk = key(p.sku);
  if (bk && byBarcode.has(bk) && !barcodeCollisions.has(bk)) {
    matched.push({ product: p, row: byBarcode.get(bk) });
    byBarcodeCount += 1;
    continue;
  }
  const nk = key(p.name);
  if (nk && byName.has(nk) && !nameCollisions.has(nk)) {
    matched.push({ product: p, row: byName.get(nk) });
    byNameCount += 1;
    continue;
  }
  unmatched.push(p);
}

console.log(
  `${matched.length} of ${products.length} product(s) matched (${byBarcodeCount} by barcode, ${byNameCount} by name fallback).`
);

if (unmatched.length) {
  console.log(`\nNo matching sheet row for these ${unmatched.length} product(s) — check for a renamed/removed SKU:`);
  unmatched.slice(0, 40).forEach((p) => console.log(`  ${p.name} (${p.sku})`));
  if (unmatched.length > 40) console.log(`  ...and ${unmatched.length - 40} more`);
}

if (barcodeCollisions.size || nameCollisions.size) {
  console.log(`\nWARNING: more than one sheet row shares a barcode or name — those rows were skipped:`);
  barcodeCollisions.forEach((k) => console.log(`  barcode: ${k}`));
  nameCollisions.forEach((k) => console.log(`  name: ${k}`));
}

if (!apply) {
  console.log(`\nDry run only — nothing was written. Re-run with --apply once this report looks right.`);
  process.exit(0);
}

console.log(`\nWriting stock for ${matched.length} product(s)...`);
let written = 0;
const failed = [];
for (const { product, row } of matched) {
  const n = Number(row.stock);
  try {
    await db.doc(`products/${product.sku}`).set({ stock: Number.isFinite(n) ? n : 0 }, { merge: true });
    written += 1;
  } catch (err) {
    failed.push({ sku: product.sku, message: err instanceof Error ? err.message : String(err) });
  }
}

console.log('');
console.log(`Wrote stock for ${written} of ${matched.length} product(s).`);
if (failed.length) {
  console.log('Failed:');
  failed.forEach(({ sku, message }) => console.log(`  ${sku}: ${message}`));
}
