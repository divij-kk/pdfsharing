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

// Date-only (no time) — used to bucket the "Date of Image Upload" filter
// dropdown into a manageable list of distinct days rather than one entry
// per exact upload timestamp.
function formatUploadedAtDate(ts: unknown): string {
  const ms = uploadedAtMillis(ts);
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatStock(stock: number | undefined): string {
  return typeof stock === 'number' ? stock.toLocaleString('en-IN') : '—';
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
type StockFilter = 'all' | 'in-stock' | 'out-of-stock';
type PopularFilter = 'all' | 'shown' | 'hidden';

interface ColFilters {
  preview: ImageFilter;
  product: string;
  type: string;
  stock: StockFilter;
  uploadedAt: string;
  popular: PopularFilter;
}

const EMPTY_FILTERS: ColFilters = {
  preview: 'all',
  product: '',
  type: '',
  stock: 'all',
  uploadedAt: '',
  popular: 'all',
};

type SortKey = 'preview' | 'product' | 'type' | 'stock' | 'uploadedAt' | 'popular';
type SortDir = 'asc' | 'desc';

export default function ProductImages() {
  const { products, loading } = useProducts();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<ColFilters>(EMPTY_FILTERS);
  const [sortKey, setSortKey] = useState<SortKey>('product');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [uploadingSku, setUploadingSku] = useState<string | null>(null);
  const [error, setError] = useState('');

  function setFilter<K extends keyof ColFilters>(key: K, value: ColFilters[K]) {
    setFilters((f) => ({ ...f, [key]: value }));
  }

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  function sortIndicator(key: SortKey) {
    if (key !== sortKey) return '';
    return sortDir === 'asc' ? ' ▲' : ' ▼';
  }

  // Dropdown option lists are built from the full product list, not the
  // currently-filtered subset, so picking one filter never makes another
  // filter's own option list shrink out from under it.
  const productOptions = useMemo(
    () => Array.from(new Set(products.map((p) => p.name))).sort((a, b) => a.localeCompare(b)),
    [products]
  );
  const typeOptions = useMemo(
    () =>
      Array.from(new Set(products.map((p) => p.type).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [products]
  );
  const uploadedAtOptions = useMemo(() => {
    const latestForLabel = new Map<string, number>();
    let hasNone = false;
    for (const p of products) {
      const ms = uploadedAtMillis(p.imageUploadedAt);
      if (!ms) {
        hasNone = true;
        continue;
      }
      const label = formatUploadedAtDate(p.imageUploadedAt);
      const prev = latestForLabel.get(label);
      if (prev === undefined || ms > prev) latestForLabel.set(label, ms);
    }
    const dated = Array.from(latestForLabel.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([label]) => label);
    return hasNone ? [...dated, '—'] : dated;
  }, [products]);

  const sorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = products.filter((p) => {
      if (q && !([p.sku, p.name, p.type].join(' ').toLowerCase().includes(q))) return false;
      if (filters.preview === 'no-image' && p.hasImage) return false;
      if (filters.preview === 'has-image' && !p.hasImage) return false;
      if (filters.product && p.name !== filters.product) return false;
      if (filters.type && (p.type || '') !== filters.type) return false;
      if (filters.stock === 'in-stock' && !((p.stock ?? 0) > 0)) return false;
      if (filters.stock === 'out-of-stock' && (p.stock ?? 0) > 0) return false;
      if (filters.uploadedAt && formatUploadedAtDate(p.imageUploadedAt) !== filters.uploadedAt) return false;
      if (filters.popular === 'shown' && !p.popular) return false;
      if (filters.popular === 'hidden' && p.popular) return false;
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      switch (sortKey) {
        case 'preview':
          return ((a.hasImage ? 1 : 0) - (b.hasImage ? 1 : 0)) * dir || a.name.localeCompare(b.name);
        case 'type':
          return (a.type || '').localeCompare(b.type || '') * dir || a.name.localeCompare(b.name);
        case 'stock':
          return ((a.stock ?? -1) - (b.stock ?? -1)) * dir || a.name.localeCompare(b.name);
        case 'uploadedAt':
          return (uploadedAtMillis(a.imageUploadedAt) - uploadedAtMillis(b.imageUploadedAt)) * dir ||
            a.name.localeCompare(b.name);
        case 'popular':
          return ((a.popular ? 1 : 0) - (b.popular ? 1 : 0)) * dir || a.name.localeCompare(b.name);
        case 'product':
        default:
          return a.name.localeCompare(b.name) * dir;
      }
    });
  }, [products, search, filters, sortKey, sortDir]);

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
            <col style={{ width: '260px' }} />
            <col style={{ width: '110px' }} />
            <col style={{ width: '90px' }} />
            <col style={{ width: '190px' }} />
            <col style={{ width: '160px' }} />
            <col style={{ width: '90px' }} />
          </colgroup>
          <thead>
            <tr>
              <th className="sortable col-head-filter">
                <div className="th-sort-label" onClick={() => toggleSort('preview')}>
                  Preview
                  {sortIndicator('preview')}
                </div>
                <select
                  className="col-filter-input"
                  value={filters.preview}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setFilter('preview', e.target.value as ImageFilter)}
                >
                  <option value="all">All</option>
                  <option value="no-image">No image</option>
                  <option value="has-image">Has image</option>
                </select>
              </th>
              <th className="sortable col-head-filter">
                <div className="th-sort-label" onClick={() => toggleSort('product')}>
                  Product
                  {sortIndicator('product')}
                </div>
                <select
                  className="col-filter-input"
                  value={filters.product}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setFilter('product', e.target.value)}
                >
                  <option value="">All</option>
                  {productOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </th>
              <th className="sortable col-head-filter">
                <div className="th-sort-label" onClick={() => toggleSort('type')}>
                  Type
                  {sortIndicator('type')}
                </div>
                <select
                  className="col-filter-input"
                  value={filters.type}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setFilter('type', e.target.value)}
                >
                  <option value="">All</option>
                  {typeOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </th>
              <th className="sortable col-head-filter">
                <div className="th-sort-label" onClick={() => toggleSort('stock')}>
                  Stock
                  {sortIndicator('stock')}
                </div>
                <select
                  className="col-filter-input"
                  value={filters.stock}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setFilter('stock', e.target.value as StockFilter)}
                >
                  <option value="all">All</option>
                  <option value="in-stock">In stock</option>
                  <option value="out-of-stock">Out of stock</option>
                </select>
              </th>
              <th className="sortable col-head-filter">
                <div className="th-sort-label" onClick={() => toggleSort('uploadedAt')}>
                  Date of Image Upload
                  {sortIndicator('uploadedAt')}
                </div>
                <select
                  className="col-filter-input"
                  value={filters.uploadedAt}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setFilter('uploadedAt', e.target.value)}
                >
                  <option value="">All</option>
                  {uploadedAtOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </th>
              <th>Upload PNG</th>
              <th className="sortable col-head-filter">
                <div className="th-sort-label" onClick={() => toggleSort('popular')}>
                  Popular
                  {sortIndicator('popular')}
                </div>
                <select
                  className="col-filter-input"
                  value={filters.popular}
                  onClick={(e) => e.stopPropagation()}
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
                <td>{formatStock(p.stock)}</td>
                <td>{formatUploadedAt(p.imageUploadedAt)}</td>
                <td>
                  <label className={'upload-btn' + (uploadingSku === p.sku ? ' disabled' : '')}>
                    {uploadingSku === p.sku ? 'Uploading…' : 'Choose File'}
                    <input
                      type="file"
                      accept="image/png"
                      disabled={uploadingSku === p.sku}
                      className="file-input-hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) handleFile(p, file);
                      }}
                    />
                  </label>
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
                <td colSpan={7}>No matching products.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
