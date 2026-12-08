import { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useProducts } from '../hooks/useProducts';
import { useStarredSkus } from '../hooks/useStarredSkus';
import { useViewLogger } from '../hooks/useViewLogger';
import ProductViewerModal from '../components/ProductViewerModal';
import ProductTile from '../components/ProductTile';
import type { Product } from '../types';

// Customer-facing — a filtered view of the same catalog, gated by
// ProtectedRoute (facet="catalog", same permission as the Catalog page
// itself) so it's not a separately admin-toggleable area.
export default function Starred() {
  const { firebaseUser } = useAuth();
  const { products, loading } = useProducts(!!firebaseUser);
  const { starredSkus, loading: starsLoading, toggleStar } = useStarredSkus(firebaseUser?.uid);
  const logView = useViewLogger();
  const [viewing, setViewing] = useState<Product | null>(null);

  // Grouped by SKU type (the sheet's "TYPE" column, col F of MASTER STOCK)
  // first, then by name within each type — easier to scan than one long
  // alphabetical list once a customer has starred umbrellas across several
  // types.
  const starredProducts = useMemo(
    () =>
      products
        .filter((p) => starredSkus.has(p.sku))
        .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)),
    [products, starredSkus]
  );

  function openProduct(p: Product) {
    setViewing(p);
    logView(p);
  }

  function handleNavigate(p: Product) {
    setViewing(p);
    logView(p);
  }

  function handleToggleStar(p: Product) {
    toggleStar(p).catch(() => {
      // Best-effort — a failed star toggle isn't worth interrupting browsing for.
    });
  }

  if (loading || starsLoading) return <div className="page-loading">Loading…</div>;

  if (viewing) {
    return (
      <ProductViewerModal
        product={viewing}
        products={starredProducts}
        starred
        onToggleStar={handleToggleStar}
        onNavigate={handleNavigate}
        onClose={() => setViewing(null)}
      />
    );
  }

  return (
    <div className="page catalog-page starred-page">
      <h1>★ Starred</h1>
      {starredProducts.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-mark">★</div>
          <h3>Nothing starred yet</h3>
        </div>
      ) : (
        <div className="product-grid">
          {starredProducts.map((p) => (
            <ProductTile
              key={p.sku}
              product={p}
              starred
              onOpen={openProduct}
              onToggleStar={handleToggleStar}
            />
          ))}
        </div>
      )}
    </div>
  );
}
