import { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { db, storage } from '../firebase';
import { useProducts } from '../hooks/useProducts';
import type { Product } from '../types';

// Firestore resolves a serverTimestamp() field to a Timestamp object once
// read back from a snapshot (toMillis()/toDate()), not a plain number — same
// pattern as AdminUsers' createdAt / ViewLogs' viewedAt.
function uploadedAtMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  const obj = ts as { toMillis?: () => number; toDate?: () => Date };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj.toDate === 'function') return obj.toDate().getTime();
  return 0;
}

function formatUploadedAt(ts: unknown): string {
  const ms = uploadedAtMillis(ts);
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

// Small thumbnail that resolves its own download URL on mount — only for
// rows that actually have an image, so a fresh catalog (mostly hasImage:
// false) doesn't fire a wave of Storage lookups for nothing.
function Thumb({ sku, hasImage }: { sku: string; hasImage?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setUrl(null);
    setFailed(false);
    if (!hasImage) return;
    let cancelled = false;
    getDownloadURL(ref(storage, `products/${sku}.png`))
      .then((u) => {
        if (!cancelled) setUrl(u);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sku, hasImage]);

  if (!hasImage) return <div className="img-thumb img-thumb-empty">No image</div>;
  if (failed) return <div className="img-thumb img-thumb-empty">Missing file</div>;
  if (!url) return <div className="img-thumb img-thumb-empty">…</div>;
  return <img src={url} alt="" className="img-thumb" />;
}

type ImageFilter = 'all' | 'no-image' | 'has-image';
type PopularFilter = 'all' | 'shown' | 'hidden';

interface ColFilters {
  preview: ImageFilter;
  product: string;
  type: string;
  uploadedAt: string;
  popular: PopularFilter;
}

const EMPTY_FILTERS: ColFilters = { preview: 'all', product: '', type: '', uploadedAt: '', popular: 'all' };

export default function ProductImages() {
  const { products, loading } = useProducts();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<ColFilters>(EMPTY_FILTERS);
  const [uploadingSku, setUploadingSku] = useState<string | null>(null);
  const [error, setError] = useState('');

  function setFilter<K extends keyof ColFilters>(key: K, value: ColFilters[K]) {
    setFilters((f) => ({ ...f, [key]: value }));
  }

  const sorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = products.filter((p) => {
      if (q && !([p.sku, p.name, p.type].join(' ').toLowerCase().includes(q))) return false;
      if (filters.preview === 'no-image' && p.hasImage) return false;
      if (filters.preview === 'has-image' && !p.hasImage) return false;
      const product = filters.product.trim().toLowerCase();
      if (product && !p.name.toLowerCase().includes(product)) return false;
      const type = filters.type.trim().toLowerCase();
      if (type && !(p.type || '').toLowerCase().includes(type)) return false;
      const uploadedAt = filters.uploadedAt.trim().toLowerCase();
      if (uploadedAt && !formatUploadedAt(p.imageUploadedAt).toLowerCase().includes(uploadedAt)) return false;
      if (filters.popular === 'shown' && !p.popular) return false;
      if (filters.popular === 'hidden' && p.popular) return false;
      return true;
    });
    return [...rows].sort((a, b) => a.name.localeCompare(b.name));
  }, [products, search, filters]);

  async function togglePopular(p: Product) {
    setError('');
    try {
      await updateDoc(doc(db, 'products', p.sku), { popular: !p.popular });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update that.');
    }
  }

  async function handleFile(p: Product, file: File) {
    setError('');
    if (file.type !== 'image/png') {
      setError(`${p.name}: please choose a PNG file (got ${file.type || 'an unknown file type'}).`);
      return;
    }
    setUploadingSku(p.sku);
    try {
      // Always the same path for this SKU — this *replaces* whatever was
      // there before, which is the whole point: no URL to update anywhere,
      // just overwrite the file.
      await uploadBytes(ref(storage, `products/${p.sku}.png`), file, { contentType: 'image/png' });
      await updateDoc(doc(db, 'products', p.sku), { hasImage: true, imageUploadedAt: serverTimestamp() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingSku(null);
    }
  }

  if (loading) return <div className="page-loading">Loading…</div>;

  return (
    <div className="page dashboard-page product-images-page">
      <h1>Product Images</h1>
      {error && <p className="auth-error">{error}</p>}
      <div className="dashboard-toolbar">
        <input
          type="text"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="log-search"
        />
      </div>
      <div className="table-scroll">
        <table className="stock-table">
          <colgroup>
            <col style={{ width: '100px' }} />
            <col style={{ width: '250px' }} />
            <col style={{ width: '130px' }} />
            <col style={{ width: '190px' }} />
            <col style={{ width: '190px' }} />
            <col style={{ width: '90px' }} />
          </colgroup>
          <thead>
            <tr>
              <th className="col-head-filter">
                <div className="th-sort-label">Preview</div>
                <select
                  className="col-filter-input"
                  value={filters.preview}
                  onChange={(e) => setFilter('preview', e.target.value as ImageFilter)}
                >
                  <option value="all">All</option>
                  <option value="no-image">No image</option>
                  <option value="has-image">Has image</option>
                </select>
              </th>
              <th className="col-head-filter">
                <div className="th-sort-label">Product</div>
                <input
                  type="text"
                  className="col-filter-input"
                  placeholder="Filter"
                  value={filters.product}
                  onChange={(e) => setFilter('product', e.target.value)}
                />
              </th>
              <th className="col-head-filter">
                <div className="th-sort-label">Type</div>
                <input
                  type="text"
                  className="col-filter-input"
                  placeholder="Filter"
                  value={filters.type}
                  onChange={(e) => setFilter('type', e.target.value)}
                />
              </th>
              <th className="col-head-filter">
                <div className="th-sort-label">Date of Image Upload</div>
                <input
                  type="text"
                  className="col-filter-input"
                  placeholder="Filter"
                  value={filters.uploadedAt}
                  onChange={(e) => setFilter('uploadedAt', e.target.value)}
                />
              </th>
              <th>Upload PNG</th>
              <th className="col-head-filter">
                <div className="th-sort-label">Popular</div>
                <select
                  className="col-filter-input"
                  value={filters.popular}
                  onChange={(e) => setFilter('popular', e.target.value as PopularFilter)}
                >
                  <option value="all">All</option>
                  <option value="shown">Shown</option>
                  <option value="hidden">Hidden</option>
                </select>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((p) => (
              <tr key={p.sku}>
                <td>
                  <Thumb sku={p.sku} hasImage={p.hasImage} />
                </td>
                <td title={p.sku}>{p.name}</td>
                <td>{p.type}</td>
                <td>{formatUploadedAt(p.imageUploadedAt)}</td>
                <td>
                  <input
                    type="file"
                    accept="image/png"
                    disabled={uploadingSku === p.sku}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) handleFile(p, file);
                    }}
                  />
                  {uploadingSku === p.sku && <span className="uploading-label">Uploading…</span>}
                </td>
                <td>
                  <label className="popular-toggle">
                    <input type="checkbox" checked={!!p.popular} onChange={() => togglePopular(p)} />
                    <span>{p.popular ? 'Shown' : 'Hidden'}</span>
                  </label>
                </td>
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={6}>No matching products.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
