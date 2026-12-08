import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { useUserProfiles } from '../hooks/useUserProfiles';
import LogsTabs from '../components/LogsTabs';
import type { PdfViewLog } from '../types';

// Shows the most recent rows rather than the whole (ever-growing) log —
// the column filters below narrow within these; see Analytics.tsx for the
// same tradeoff. Comfortably covers today's ~1,185 logged views with room
// to grow; raise this again once the log is consistently brushing up
// against it.
const LOG_LIMIT = 5000;

type ColKey = 'viewedAt' | 'partyName' | 'name' | 'mobile' | 'email' | 'location' | 'productName' | 'productType';
type SortDir = 'asc' | 'desc';

const COLUMNS: { key: ColKey; label: string }[] = [
  { key: 'viewedAt', label: 'Viewed At' },
  { key: 'partyName', label: 'Party Name' },
  { key: 'name', label: 'Name' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'email', label: 'Email' },
  { key: 'location', label: 'Location' },
  { key: 'productName', label: 'Product' },
  { key: 'productType', label: 'Type' },
];

const EMPTY_FILTERS: Record<ColKey, string> = {
  viewedAt: '',
  partyName: '',
  name: '',
  mobile: '',
  email: '',
  location: '',
  productName: '',
  productType: '',
};

function viewedAtMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  const obj = ts as { toMillis?: () => number; toDate?: () => Date };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj.toDate === 'function') return obj.toDate().getTime();
  return 0;
}

function formatViewedAt(ts: unknown): string {
  const ms = viewedAtMillis(ts);
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export default function ViewLogs() {
  const [rows, setRows] = useState<PdfViewLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<Record<ColKey, string>>(EMPTY_FILTERS);
  const [sortKey, setSortKey] = useState<ColKey>('viewedAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const { profiles, loading: profilesLoading } = useUserProfiles();

  useEffect(() => {
    const q = query(collection(db, 'pdfViews'), orderBy('viewedAt', 'desc'), limit(LOG_LIMIT));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PdfViewLog));
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, []);

  // Join each row against the viewer's current profile, so editing a party
  // name / name / mobile / location on the Users page is reflected on every
  // past view by that account too, not just new ones — rather than only
  // ever showing whatever got snapshotted onto the pdfViews doc at view
  // time. Falls back to that snapshot when the account has no live profile
  // (e.g. it was deleted).
  const liveRows = useMemo(() => {
    if (!profiles.size) return rows;
    return rows.map((r) => {
      const p = profiles.get(r.uid);
      if (!p) return r;
      return {
        ...r,
        partyName: p.partyName ?? r.partyName,
        name: p.name ?? r.name,
        mobile: p.mobile ?? r.mobile,
        location: p.location ?? r.location,
      };
    });
  }, [rows, profiles]);

  function toggleSort(key: ColKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'viewedAt' ? 'desc' : 'asc');
    }
  }

  function sortIndicator(key: ColKey) {
    if (key !== sortKey) return '';
    return sortDir === 'asc' ? ' ▲' : ' ▼';
  }

  function setFilter(key: ColKey, value: string) {
    setFilters((f) => ({ ...f, [key]: value }));
  }

  // A row's display text for a column — what the filter box searches
  // against. "Viewed At" filters on the formatted string the user actually
  // sees, not the raw timestamp.
  function cellText(r: PdfViewLog, key: ColKey): string {
    if (key === 'viewedAt') return formatViewedAt(r.viewedAt);
    return (r[key] || '').toString();
  }

  const filtered = useMemo(() => {
    const rowsFiltered = liveRows.filter((r) =>
      COLUMNS.every((c) => {
        const f = filters[c.key].trim().toLowerCase();
        if (!f) return true;
        return cellText(r, c.key).toLowerCase().includes(f);
      })
    );
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...rowsFiltered].sort((a, b) => {
      if (sortKey === 'viewedAt') {
        return (viewedAtMillis(a.viewedAt) - viewedAtMillis(b.viewedAt)) * dir;
      }
      const av = (a[sortKey] || '').toString().toLowerCase();
      const bv = (b[sortKey] || '').toString().toLowerCase();
      if (av === bv) return 0;
      return av.localeCompare(bv) * dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveRows, filters, sortKey, sortDir]);

  if (loading || profilesLoading) return <div className="page-loading">Loading…</div>;

  return (
    <div className="page dashboard-page logs-page">
      <h1>Logs</h1>
      <LogsTabs />
      <div className="table-scroll">
        <table className="stock-table">
          <colgroup>
            <col style={{ width: '150px' }} />
            <col style={{ width: '170px' }} />
            <col style={{ width: '180px' }} />
            <col style={{ width: '140px' }} />
            <col style={{ width: '230px' }} />
            <col style={{ width: '170px' }} />
            <col style={{ width: '230px' }} />
            <col style={{ width: '110px' }} />
          </colgroup>
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.key} className="sortable col-head-filter">
                  <div className="th-sort-label" onClick={() => toggleSort(c.key)}>
                    {c.label}
                    {sortIndicator(c.key)}
                  </div>
                  <input
                    type="text"
                    className="col-filter-input"
                    placeholder="Filter"
                    value={filters[c.key]}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setFilter(c.key, e.target.value)}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id}>
                <td>{formatViewedAt(r.viewedAt)}</td>
                <td>{r.partyName || '—'}</td>
                <td>{r.name || '—'}</td>
                <td>{r.mobile || '—'}</td>
                <td>{r.email}</td>
                <td>{r.location || '—'}</td>
                <td>{r.productName}</td>
                <td>{r.productType}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8}>No matching views.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
