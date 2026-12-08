import { useEffect, useMemo, useState } from 'react';
import { collectionGroup, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useUserProfiles } from '../hooks/useUserProfiles';
import LogsTabs from '../components/LogsTabs';

type ColKey = 'party' | 'product' | 'starredAt';
type SortDir = 'asc' | 'desc';

interface StarRow {
  uid: string;
  sku: string;
  productName: string;
  starredAt: unknown;
}

function starredAtMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  const obj = ts as { toMillis?: () => number; toDate?: () => Date };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj.toDate === 'function') return obj.toDate().getTime();
  return 0;
}

function formatStarredAt(ts: unknown): string {
  const ms = starredAtMillis(ts);
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

// Staff-only — every customer's starred SKUs in one place, via a
// collectionGroup query across every users/{uid}/stars subcollection (see
// firestore.rules: the owner-or-staff read rule on that subcollection
// applies per-document, so this query just works for any signed-in staff
// member without a separate rule).
export default function StarredRegister() {
  const [rows, setRows] = useState<StarRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<ColKey>('starredAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const { profiles, loading: profilesLoading } = useUserProfiles();

  useEffect(() => {
    const unsub = onSnapshot(
      collectionGroup(db, 'stars'),
      (snap) => {
        setRows(
          snap.docs.map((d) => {
            // Each doc's path is users/{uid}/stars/{sku}.
            const uid = d.ref.parent.parent?.id ?? '';
            const data = d.data() as { sku?: string; productName?: string; starredAt?: unknown };
            return { uid, sku: data.sku ?? d.id, productName: data.productName ?? '', starredAt: data.starredAt };
          })
        );
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, []);

  function toggleSort(key: ColKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'starredAt' ? 'desc' : 'asc');
    }
  }

  function sortIndicator(key: ColKey) {
    if (key !== sortKey) return '';
    return sortDir === 'asc' ? ' ▲' : ' ▼';
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const withParty = rows.map((r) => {
      const p = profiles.get(r.uid);
      const party = p?.partyName || p?.name || p?.email || 'Unknown';
      return { ...r, party };
    });
    const matched = q
      ? withParty.filter((r) => (r.party + ' ' + r.productName + ' ' + r.sku).toLowerCase().includes(q))
      : withParty;
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      if (sortKey === 'starredAt') return (starredAtMillis(a.starredAt) - starredAtMillis(b.starredAt)) * dir;
      if (sortKey === 'party') return a.party.localeCompare(b.party) * dir;
      return (a.productName || a.sku).localeCompare(b.productName || b.sku) * dir;
    });
  }, [rows, profiles, search, sortKey, sortDir]);

  const uniqueCustomers = useMemo(() => new Set(filtered.map((r) => r.uid)).size, [filtered]);

  if (loading || profilesLoading) return <div className="page-loading">Loading…</div>;

  return (
    <div className="page dashboard-page starred-register-page">
      <h1>Logs</h1>
      <LogsTabs />
      <div className="dashboard-toolbar">
        <input
          type="text"
          placeholder="Search party or umbrella"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="log-search"
        />
      </div>
      <p className="register-summary">
        {filtered.length} star{filtered.length === 1 ? '' : 's'} across {uniqueCustomers} customer
        {uniqueCustomers === 1 ? '' : 's'}
      </p>
      <div className="table-scroll">
        <table className="stock-table">
          <colgroup>
            <col style={{ width: '260px' }} />
            <col style={{ width: '320px' }} />
            <col style={{ width: '160px' }} />
          </colgroup>
          <thead>
            <tr>
              <th className="sortable" onClick={() => toggleSort('party')}>
                Party{sortIndicator('party')}
              </th>
              <th className="sortable" onClick={() => toggleSort('product')}>
                Umbrella Starred{sortIndicator('product')}
              </th>
              <th className="sortable" onClick={() => toggleSort('starredAt')}>
                Starred On{sortIndicator('starredAt')}
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.uid + '::' + r.sku}>
                <td>{r.party}</td>
                <td>{r.productName || r.sku}</td>
                <td>{formatStarredAt(r.starredAt)}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={3}>No stars yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
