import { useEffect, useMemo, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { db, storage } from '../firebase';
import { useProducts } from '../hooks/useProducts';
import type { Product } from '../types';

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

export default function ProductImages() {
  const { products, loading } = useProducts();
  const [search, setSearch] = useState('');
  const [uploadingSku, setUploadingSku] = useState<string | null>(null);
  const [error, setError] = useState('');

  const sorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = q
      ? products.filter((p) => [p.sku, p.name, p.type].join(' ').toLowerCase().includes(q))
      : products;
    return [...rows].sort((a, b) => a.name.localeCompare(b.name));
  }, [products, search]);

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
      await updateDoc(doc(db, 'products', p.sku), { hasImage: true });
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
            <col style={{ width: '110px' }} />
            <col style={{ width: '280px' }} />
            <col style={{ width: '200px' }} />
            <col style={{ width: '220px' }} />
            <col style={{ width: '90px' }} />
          </colgroup>
          <thead>
            <tr>
              <th>Preview</th>
              <th>Product</th>
              <th>SKU / Type</th>
              <th>Upload PNG</th>
              <th>Popular</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((p) => (
              <tr key={p.sku}>
                <td>
                  <Thumb sku={p.sku} hasImage={p.hasImage} />
                </td>
                <td>{p.name}</td>
                <td>
                  {p.sku} <span className="muted">({p.type})</span>
                </td>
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
                <td colSpan={5}>No matching products.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
