import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import type { PdfViewLog } from '../types';

// Shows the most recent rows rather than the whole (ever-growing) log —
// search narrows within these; see Analytics.tsx for the same tradeoff.
// Comfortably covers today's ~1,185 logged views with room to grow; raise
// this again once the log is consistently brushing up against it.
const LOG_LIMIT = 5000;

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
  const [search, setSearch] = useState('');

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.partyName, r.name, r.email, r.mobile, r.location, r.productName, r.productType]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [rows, search]);

  if (loading) return <div className="page-loading">Loading…</div>;

  return (
    <div className="page dashboard-page logs-page">
      <h1>View Logs</h1>
      <p className="page-sub">
        Every PDF opened in the catalog, read straight from Firestore — no more Google Sheet sync. Showing the most
        recent {LOG_LIMIT.toLocaleString('en-IN')} views (staff's own test views stay visible here too — see
        Analytics for the customer-only numbers).
      </p>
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
            <col style={{ width: '135px' }} />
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
              <th>Viewed At</th>
              <th>Party Name</th>
              <th>Name</th>
              <th>Mobile</th>
              <th>Email</th>
              <th>Location</th>
              <th>Product</th>
              <th>Type</th>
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
