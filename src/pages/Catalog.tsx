import { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useProducts } from '../hooks/useProducts';
import { useStarredSkus } from '../hooks/useStarredSkus';
import { useViewLogger } from '../hooks/useViewLogger';
import GoogleSignInGate from '../components/GoogleSignInGate';
import CustomerIntakeForm from '../components/CustomerIntakeForm';
import ProductViewerModal from '../components/ProductViewerModal';
import ProductTile from '../components/ProductTile';
import {
  buildCategoryTree,
  groupBySuperGroup,
  buttonLabelFor,
  subHeadingsFor,
  labelButtonText,
  KIDS_GROUP_NAME,
  KIDS_TYPE_ORDER,
  kidsTypeFor,
} from '../lib/categories';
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
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Product | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filters, setFilters] = useState<Record<TierKey, string>>(EMPTY_FILTERS);

  // Customer catalog: only SKUs that have something to show — a PDF, a
  // preview PNG (see ImageViewerModal), or both.
  const viewableProducts = useMemo(() => products.filter((p) => !!p.pdfUrl || p.hasImage), [products]);

  // Everything below this point (grouped browsing, the tiered filter, the
  // search box, the popular carousel) works from this pool — discontinued
  // SKUs never appear anywhere in the customer catalog.
  const filterablePool = useMemo(() => viewableProducts.filter((p) => !p.discontinued), [viewableProducts]);

  // Parent group -> display label -> raw inventory type code(s), built only
  // from types actually present so empty categories never show up.
  const categoryTree = useMemo(() => {
    const rawTypes = Array.from(new Set(filterablePool.map((p) => p.type)));
    return buildCategoryTree(rawTypes);
  }, [filterablePool]);

  const superGroups = useMemo(() => groupBySuperGroup(categoryTree), [categoryTree]);

  const activeGroupData = useMemo(
    () => categoryTree.find((g) => g.group === activeGroup) ?? null,
    [categoryTree, activeGroup]
  );

  const activeLabelData = useMemo(
    () => activeGroupData?.labels.find((l) => l.label === activeLabel) ?? null,
    [activeGroupData, activeLabel]
  );

  const productsInLabel = useMemo(() => {
    if (!activeLabelData) return [];
    return filterablePool
      .filter((p) => activeLabelData.codes.includes(p.type))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [filterablePool, activeLabelData]);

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

  const anyFilterActive = TIER_KEYS.some((k) => filters[k] !== 'all');

  const filteredProducts = useMemo(() => {
    if (!anyFilterActive) return [];
    return filterablePool
      .filter((p) => matchesUpTo(p, filters, TIER_KEYS.length))
      .sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  function selectGroup(group: string | null) {
    setActiveGroup(group);
    if (!group) {
      setActiveLabel(null);
      return;
    }
    // A category with only one sub-type (Garden, Kids) skips straight to
    // its products — no point showing an in-between screen with a single
    // button on it.
    const g = categoryTree.find((x) => x.group === group);
    setActiveLabel(g && g.labels.length === 1 ? g.labels[0].label : null);
  }

  function openProduct(p: Product) {
    setViewing(p);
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
    return <ProductViewerModal product={viewing} onClose={() => setViewing(null)} />;
  }

  // Level 3: products within the selected category (which may roll up more
  // than one raw inventory type code, e.g. Hilton + Hulk).
  if (activeGroupData && activeLabelData) {
    // When the group has only one category, selectGroup() already skipped
    // straight here — so "back" should go all the way to the top rather
    // than to an in-between screen with the same single button on it.
    const singleCategoryGroup = activeGroupData.labels.length === 1;
    const goBack = () => (singleCategoryGroup ? selectGroup(null) : setActiveLabel(null));
    const backLabel = singleCategoryGroup ? 'All categories' : activeGroupData.group;

    // Kids Umbrellas has no further sub-category to drill into — instead of
    // one flat product grid, segregate it by item type (read from the
    // product's name) so each type gets its own heading on this one page.
    if (activeGroupData.group === KIDS_GROUP_NAME) {
      const byType = new Map<string, Product[]>();
      productsInLabel.forEach((p) => {
        const t = kidsTypeFor(p.name);
        if (!byType.has(t)) byType.set(t, []);
        byType.get(t)!.push(p);
      });
      return (
        <div className="page catalog-page">
          <button className="back-link" onClick={goBack}>
            ← {backLabel}
          </button>
          <h1>{activeGroupData.group}</h1>
          {KIDS_TYPE_ORDER.filter((t) => (byType.get(t) ?? []).length > 0).map((t) => (
            <section key={t} className="catalog-section">
              <h2 className="sub-heading">{t}</h2>
              <div className="product-grid">
                {(byType.get(t) ?? []).map((p) => (
                  <ProductTile
                    key={p.sku}
                    product={p}
                    starred={starredSkus.has(p.sku)}
                    onOpen={openProduct}
                    onToggleStar={handleToggleStar}
                  />
                ))}
              </div>
            </section>
          ))}
          {productsInLabel.length === 0 && <p>No products in this category yet.</p>}
        </div>
      );
    }

    return (
      <div className="page catalog-page">
        <button className="back-link" onClick={goBack}>
          ← {backLabel}
        </button>
        <h1>{activeLabelData.label}</h1>
        <div className="product-grid">
          {productsInLabel.map((p) => (
            <ProductTile
              key={p.sku}
              product={p}
              starred={starredSkus.has(p.sku)}
              onOpen={openProduct}
              onToggleStar={handleToggleStar}
            />
          ))}
          {productsInLabel.length === 0 && <p>No products in this category yet.</p>}
        </div>
      </div>
    );
  }

  // Level 2: categories within the selected parent group — some groups
  // bucket their categories under named sub-headings (e.g. Regular Size /
  // Golf Size), the rest show a flat list same as always.
  if (activeGroupData) {
    const subheadings = subHeadingsFor(activeGroupData);
    return (
      <div className="page catalog-page">
        <button className="back-link" onClick={() => selectGroup(null)}>
          ← All categories
        </button>
        <h1>{activeGroupData.group}</h1>
        {subheadings ? (
          subheadings.map((sh) => (
            <section key={sh.heading} className="catalog-section">
              <h2 className="sub-heading">{sh.heading}</h2>
              <div className="product-grid">
                {sh.labels.map((l) => (
                  <button
                    key={l.label}
                    className="product-card type-card"
                    onClick={() => setActiveLabel(l.label)}
                  >
                    {labelButtonText(l.label)}
                  </button>
                ))}
              </div>
            </section>
          ))
        ) : (
          <div className="product-grid">
            {activeGroupData.labels.map((l) => (
              <button key={l.label} className="product-card type-card" onClick={() => setActiveLabel(l.label)}>
                {l.label}
              </button>
            ))}
            {activeGroupData.labels.length === 0 && <p>No products in this category yet.</p>}
          </div>
        )}
      </div>
    );
  }

  // Level 1: home screen — search box, popular carousel, the tiered filter
  // panel, and either grouped browsing (nothing active) or a flat results
  // grid (search typed, or any filter tier set).
  const searching = !!searchQuery.trim();

  return (
    <div className="page catalog-page">
      <h1>KK Umbrellas Catalog</h1>
      <div className="search-wrap">
        <input
          type="text"
          className="search-input"
          placeholder="Search by SKU or product name"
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
                  onOpen={openProduct}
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
              const avail = new Set(availableTierValues[i]);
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
                    {allTierValues[i].map((v) => {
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
                onOpen={openProduct}
                onToggleStar={handleToggleStar}
              />
            ))}
          </div>
          {searchResults.length === 0 && <p>No umbrellas match &quot;{searchQuery.trim()}&quot;.</p>}
        </section>
      ) : anyFilterActive ? (
        <section className="catalog-section">
          <h2 className="catalog-section-heading">
            {filteredProducts.length} of {filterablePool.length} umbrellas
          </h2>
          <div className="product-grid">
            {filteredProducts.map((p) => (
              <ProductTile
                key={p.sku}
                product={p}
                starred={starredSkus.has(p.sku)}
                onOpen={openProduct}
                onToggleStar={handleToggleStar}
              />
            ))}
          </div>
          {filteredProducts.length === 0 && <p>No umbrellas match these filters.</p>}
        </section>
      ) : (
        <>
          {superGroups.map((sg) => (
            <section key={sg.superGroup} className="catalog-section">
              <h2 className="catalog-section-heading">{sg.superGroup}</h2>
              <div className="product-grid">
                {sg.groups.map((g) => (
                  <button key={g.group} className="product-card type-card" onClick={() => selectGroup(g.group)}>
                    {buttonLabelFor(g.group)}
                  </button>
                ))}
              </div>
            </section>
          ))}
          {categoryTree.length === 0 && <p>No products available yet.</p>}
        </>
      )}
    </div>
  );
}
