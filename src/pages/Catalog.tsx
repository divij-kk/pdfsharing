import { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useProducts } from '../hooks/useProducts';
import { useStarredSkus } from '../hooks/useStarredSkus';
import { useViewLogger } from '../hooks/useViewLogger';
import GoogleSignInGate from '../components/GoogleSignInGate';
import CustomerIntakeForm from '../components/CustomerIntakeForm';
import ProductViewerModal from '../components/ProductViewerModal';
import ProductTile from '../components/ProductTile';
import type { Product } from '../types';

// ---------------------------------------------------------------------
// "Filter Search" — a tiered, cascading filter over the real catalog
// taxonomy (see scripts/backfill-product-taxonomy.mjs / types.ts). Each
// tier only offers values that still have a match given every tier BEFORE
// it in this order; picking a value resets every tier AFTER it, the same
// way a cascading dropdown does. Discontinued SKUs are excluded everywhere
// in this file, not just here.
// ---------------------------------------------------------------------
type TierKey = 'superType' | 'opening' | 'size' | 'type2' | 'pattern' | 'budget';

const TIER_KEYS: TierKey[] = ['superType', 'opening', 'size', 'type2', 'pattern', 'budget'];

const TIER_LABELS: Record<TierKey, string> = {
  superType: 'Type',
  opening: 'Opening',
  size: 'Size',
  type2: 'Sub-Type',
  pattern: 'Pattern',
  budget: 'Budget',
};

// A sensible default order for values we already know about from the real
// sheet — anything else discovered later (a new Super Type, a new Pattern)
// still shows up, just appended alphabetically after these.
const PREFERRED_ORDER: Partial<Record<TierKey, string[]>> = {
  superType: ['STRAIGHT', 'FOLDING', 'KIDS', 'GARDEN'],
  opening: ['MANUAL', 'AUTOMATIC'],
  size: ['REGULAR', 'JUMBO', 'GOLF'],
  type2: ['2 FOLD', '3 FOLD', '22 INCH'],
  pattern: ['BLACK', 'MONO', 'PRINTED'],
};

const EMPTY_FILTERS: Record<TierKey, string> = {
  superType: 'all',
  opening: 'all',
  size: 'all',
  type2: 'all',
  pattern: 'all',
  budget: 'all',
};

function orderValues(key: TierKey, values: string[]): string[] {
  const preferred = PREFERRED_ORDER[key] ?? [];
  const known = preferred.filter((v) => values.includes(v));
  const rest = values.filter((v) => !preferred.includes(v)).sort();
  return [...known, ...rest];
}

function fieldMatches(p: Product, key: TierKey, value: string): boolean {
  if (value === 'all') return true;
  if (key === 'budget') return value === 'BUDGET' ? p.budget === true : true;
  return (p as unknown as Record<TierKey, string | undefined>)[key] === value;
}

// Does p satisfy every tier STRICTLY BEFORE tierIndex (tierIndex itself
// excluded)? Used both to compute each tier's still-reachable values and to
// compute the final filtered product list (tierIndex = TIER_KEYS.length).
function matchesUpTo(p: Product, filters: Record<TierKey, string>, tierIndex: number): boolean {
  for (let i = 0; i < tierIndex; i++) {
    const k = TIER_KEYS[i];
    if (!fieldMatches(p, k, filters[k])) return false;
  }
  return true;
}

export default function Catalog() {
  const { firebaseUser, profile, loading: authLoading } = useAuth();
  // Don't start the products listener until we actually have a signed-in
  // user — see useProducts' comment for why starting it earlier can leave
  // the catalog permanently blank until a hard refresh.
  const { products, loading } = useProducts(!!firebaseUser);
  const { starredSkus, toggleStar } = useStarredSkus(firebaseUser?.uid);
  const logView = useViewLogger();
  // Which product is open, plus which on-screen list it was opened from —
  // left/right navigation in the viewer moves through that same list.
  const [viewing, setViewing] = useState<{ product: Product; list: Product[] } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filters, setFilters] = useState<Record<TierKey, string>>(EMPTY_FILTERS);

  // Customer catalog: only SKUs that have something to show — a PDF, a
  // preview PNG (see ImageViewerModal), or both.
  const viewableProducts = useMemo(() => products.filter((p) => !!p.pdfUrl || p.hasImage), [products]);

  // Everything below this point (grouped browsing, the tiered filter, the
  // search box, the popular carousel) works from this pool — discontinued
  // SKUs never appear anywhere in the customer catalog.
  const filterablePool = useMemo(() => viewableProducts.filter((p) => !p.discontinued), [viewableProducts]);

  // Popular Items — manually curated by staff (Product Images page), never
  // computed from view counts or any other metric, so what shows here is
  // always a deliberate choice.
  const popularProducts = useMemo(() => {
    return filterablePool
      .filter((p) => p.popular)
      .sort((a, b) => (a.popularOrder ?? 9999) - (b.popularOrder ?? 9999) || a.name.localeCompare(b.name));
  }, [filterablePool]);

  // The full universe of values ever seen for each tier — this is what gets
  // rendered as chips, so a chip never disappears as other tiers change
  // (only its enabled/disabled state does).
  const allTierValues = useMemo((): string[][] => {
    return TIER_KEYS.map((key) => {
      if (key === 'budget') return ['BUDGET'];
      const raw = Array.from(
        new Set(filterablePool.map((p) => (p as unknown as Record<TierKey, string | undefined>)[key]).filter(Boolean))
      ) as string[];
      return orderValues(key, raw);
    });
  }, [filterablePool]);

  // Which of those values still has at least one match, given every tier
  // BEFORE this one — recomputed whenever a filter changes.
  const availableTierValues = useMemo((): string[][] => {
    return TIER_KEYS.map((key, i) => {
      const pool = filterablePool.filter((p) => matchesUpTo(p, filters, i));
      if (key === 'budget') return pool.some((p) => p.budget === true) ? ['BUDGET'] : [];
      const raw = Array.from(
        new Set(pool.map((p) => (p as unknown as Record<TierKey, string | undefined>)[key]).filter(Boolean))
      ) as string[];
      return raw;
    });
  }, [filterablePool, filters]);

  // Sub-Type means something different per Type (2 FOLD/3 FOLD for
  // Folding, rib counts for Straight, etc.), so unlike the other tiers it
  // doesn't show a stable catalog-wide value list — it's hidden until a
  // Type is chosen, and then only offers values that actually occur within
  // that Type.
  const subTypeOptions = useMemo((): string[] => {
    if (filters.superType === 'all') return [];
    const raw = Array.from(
      new Set(
        filterablePool
          .filter((p) => p.superType === filters.superType)
          .map((p) => p.type2)
          .filter(Boolean)
      )
    ) as string[];
    return orderValues('type2', raw);
  }, [filterablePool, filters.superType]);

  const anyFilterActive = TIER_KEYS.some((k) => filters[k] !== 'all');

  // With every tier left at "all" this simply returns everything in
  // filterablePool — there's no separate "unfiltered" branch anymore, the
  // flat grid always renders from this one list.
  const filteredProducts = useMemo(() => {
    return filterablePool
      .filter((p) => matchesUpTo(p, filters, TIER_KEYS.length))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [filterablePool, filters]);

  function setTier(tierIndex: number, value: string) {
    setFilters((prev) => {
      const next = { ...prev };
      next[TIER_KEYS[tierIndex]] = value;
      for (let j = tierIndex + 1; j < TIER_KEYS.length; j++) next[TIER_KEYS[j]] = 'all';
      return next;
    });
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
  }

  // Search by product name, across the whole catalog regardless of what's
  // filtered or which category you'd otherwise be browsing.
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return filterablePool.filter((p) => p.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  }, [filterablePool, searchQuery]);

  function openProduct(p: Product, list: Product[]) {
    setViewing({ product: p, list });
    logView(p);
  }

  function handleNavigate(p: Product) {
    setViewing((prev) => (prev ? { product: p, list: prev.list } : prev));
    logView(p);
  }

  function handleToggleStar(p: Product) {
    toggleStar(p).catch(() => {
      // Best-effort — a failed star toggle isn't worth interrupting browsing for.
    });
  }

  if (authLoading) {
    return <div className="page-loading">Loading…</div>;
  }

  // Not signed in yet — everyone (customers and staff alike) signs up with
  // Google now.
  if (!firebaseUser) {
    return <GoogleSignInGate />;
  }

  // Signed in with Google but no saved profile yet — collect the couple of
  // details Google doesn't give us before unlocking the catalog.
  if (!profile) {
    return <CustomerIntakeForm firebaseUser={firebaseUser} />;
  }

  if (loading) return <div className="page-loading">Loading catalog…</div>;

  if (viewing) {
    return (
      <ProductViewerModal
        product={viewing.product}
        products={viewing.list}
        starred={starredSkus.has(viewing.product.sku)}
        onToggleStar={handleToggleStar}
        onNavigate={handleNavigate}
        onClose={() => setViewing(null)}
      />
    );
  }

  // Home screen — search box, popular carousel, the tiered filter panel,
  // and a flat results grid (grouped category browsing was removed; the
  // grid always reflects the current filters, or everything when none are
  // set).
  const searching = !!searchQuery.trim();

  return (
    <div className="page catalog-page">
      <h1>KK Umbrellas Catalog</h1>
      <div className="search-wrap">
        <input
          type="text"
          className="search-input"
          placeholder="Search by product name"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {!searching && popularProducts.length > 0 && (
        <section className="catalog-section popular-section">
          <h2 className="catalog-section-heading">✨ POPULAR ITEMS</h2>
          <div className="carousel">
            {popularProducts.map((p) => (
              <div className="carousel-item" key={p.sku}>
                <ProductTile
                  product={p}
                  starred={starredSkus.has(p.sku)}
                  onOpen={(product) => openProduct(product, popularProducts)}
                  onToggleStar={handleToggleStar}
                  className="carousel-card"
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {!searching && (
        <section className="filter-panel">
          <div className="filter-panel-head">
            <h2>FILTER SEARCH</h2>
            {anyFilterActive && (
              <button className="clear-filters" onClick={clearFilters}>
                CLEAR FILTERS
              </button>
            )}
          </div>
          <div className="filter-tiers">
            {TIER_KEYS.map((key, i) => {
              // Sub-Type is meaningless until a Type is picked (2 FOLD and
              // 12 RIBS have nothing to do with each other) — hide the
              // whole row until then.
              if (key === 'type2' && filters.superType === 'all') return null;
              const avail = new Set(availableTierValues[i]);
              const values = key === 'type2' ? subTypeOptions : allTierValues[i];
              return (
                <div className="filter-tier" key={key}>
                  <span className="filter-label">{TIER_LABELS[key]}</span>
                  <div className="chip-row">
                    <button
                      type="button"
                      className={'chip' + (filters[key] === 'all' ? ' active' : '')}
                      onClick={() => setTier(i, 'all')}
                    >
                      ALL
                    </button>
                    {values.map((v) => {
                      const disabled = !avail.has(v);
                      const active = filters[key] === v;
                      const text = key === 'budget' ? 'BUDGET' : v.toUpperCase();
                      return (
                        <button
                          type="button"
                          key={v}
                          className={'chip' + (active ? ' active' : '') + (disabled ? ' chip-disabled' : '')}
                          disabled={disabled}
                          onClick={() => setTier(i, v)}
                        >
                          {text}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {searching ? (
        <section className="catalog-section">
          <h2 className="catalog-section-heading">
            {searchResults.length} result{searchResults.length === 1 ? '' : 's'} for &quot;{searchQuery.trim()}&quot;
          </h2>
          <div className="product-grid">
            {searchResults.map((p) => (
              <ProductTile
                key={p.sku}
                product={p}
                starred={starredSkus.has(p.sku)}
                onOpen={(product) => openProduct(product, searchResults)}
                onToggleStar={handleToggleStar}
              />
            ))}
          </div>
          {searchResults.length === 0 && <p>No umbrellas match &quot;{searchQuery.trim()}&quot;.</p>}
        </section>
      ) : (
        <section className="catalog-section">
          <h2 className="catalog-section-heading">
            {anyFilterActive
              ? `${filteredProducts.length} of ${filterablePool.length} umbrellas`
              : `${filterablePool.length} umbrellas`}
          </h2>
          <div className="product-grid">
            {filteredProducts.map((p) => (
              <ProductTile
                key={p.sku}
                product={p}
                starred={starredSkus.has(p.sku)}
                onOpen={(product) => openProduct(product, filteredProducts)}
                onToggleStar={handleToggleStar}
              />
            ))}
          </div>
          {filteredProducts.length === 0 && <p>No umbrellas match these filters.</p>}
        </section>
      )}
    </div>
  );
}
