#!/usr/bin/env node
// One-off migration helper: bulk-upload a folder of already-converted PNGs
// (e.g. from a "Batch PDF to PNG conversion" run) into Firebase Storage,
// and flag each matching product as having an image.
//
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//   FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app \
//     node scripts/migrate-product-images.mjs ./path/to/pngs
//
// - FIREBASE_STORAGE_BUCKET is the same value already set as
//   VITE_FIREBASE_STORAGE_BUCKET wherever the app's env vars live (your
//   .env file / Cloudflare Pages project settings) — copy it from there.
// - Every file must be named exactly "<sku>.png" (the SKU is the Firestore
//   doc id in the products collection — same codes you already use, e.g.
//   12K.png). Anything else (wrong extension, no matching product) is
//   skipped and reported, never guessed at.
// - Each file is uploaded to Storage at products/<sku>.png — the same
//   deterministic path the app always looks at for that SKU — so running
//   this again later for updated images is just overwriting; nothing else
//   to change afterwards.
// - Uses the Firebase Admin SDK, which bypasses Firestore/Storage Security
//   Rules entirely (same as the other scripts here). Never commit the
//   service account JSON to git.

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, basename, join } from 'node:path';

const [, , folderArg] = process.argv;
if (!folderArg) {
  console.error('Usage: node scripts/migrate-product-images.mjs <path-to-png-folder>');
  process.exit(1);
}

const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credPath) {
  console.error('Set GOOGLE_APPLICATION_CREDENTIALS to the service account JSON path.');
  process.exit(1);
}

const bucketName = process.env.FIREBASE_STORAGE_BUCKET;
if (!bucketName) {
  console.error('Set FIREBASE_STORAGE_BUCKET (same value as VITE_FIREBASE_STORAGE_BUCKET in your .env).');
  process.exit(1);
}

const serviceAccount = JSON.parse(readFileSync(credPath, 'utf8'));
initializeApp({ credential: cert(serviceAccount), storageBucket: bucketName });

const db = getFirestore();
const bucket = getStorage().bucket();

const files = readdirSync(folderArg).filter((f) => extname(f).toLowerCase() === '.png');
if (files.length === 0) {
  console.error(`No .png files found in ${folderArg}.`);
  process.exit(1);
}

let uploaded = 0;
const skippedNoProduct = [];
const failed = [];

for (const file of files) {
  const sku = basename(file, extname(file));
  const productRef = db.doc(`products/${sku}`);
  const snap = await productRef.get();
  if (!snap.exists) {
    skippedNoProduct.push(sku);
    continue;
  }

  try {
    await bucket.upload(join(folderArg, file), {
      destination: `products/${sku}.png`,
      contentType: 'image/png',
    });
    await productRef.set({ hasImage: true }, { merge: true });
    uploaded += 1;
    console.log(`✓ ${sku}`);
  } catch (err) {
    failed.push({ sku, message: err instanceof Error ? err.message : String(err) });
  }
}

console.log('');
console.log(`Uploaded ${uploaded} of ${files.length} file(s).`);
if (skippedNoProduct.length) {
  console.log(`Skipped (no matching product doc for this SKU): ${skippedNoProduct.join(', ')}`);
}
if (failed.length) {
  console.log('Failed:');
  failed.forEach(({ sku, message }) => console.log(`  ${sku}: ${message}`));
}
