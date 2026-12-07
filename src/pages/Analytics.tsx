import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { configFor } from '../lib/categories';
import { useUserProfiles } from '../hooks/useUserProfiles';
import type { PdfViewLog } from '../types';

// MVP: aggregate client-side over the most recent rows rather than reading
// the whole (ever-growing) pdfViews collection. Fine at this data volume;
// worth moving to server-side rollups (a scheduled Cloud Function writing
// daily/weekly summaries) if the log grows into the tens of thousands.
const ROW_LIMIT = 3000;
const LIVE_WINDOW_MS = 10 * 60 * 1000; // "live right now" = viewed in the last 10 minutes
const ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const HOT_WITHIN_MS = 3 * 24 * 60 * 60 * 1000; // last-viewed within 3 days -> "Hot", else "Warm"

type RangeKey = '7d' | '30d' | 'all' | 'custom';

function viewedAtMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  const obj = ts as { toMillis?: () => number; toDate?: () => Date };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj.toDate === 'function') return obj.toDate().getTime();
  return 0;
}

// KK's own staff open PDFs while testing — their Party Name is always
// exactly "KK", so Analytics (unlike View Logs, which shows everything)
// excludes them from every number on this page.
function isInternal(row: PdfViewLog): boolean {
  return (row.partyName || '').trim().toUpperCase() === 'KK';
}

function dayKey(ms: number): string {
  // en-CA gives YYYY-MM-DD in the browser's local time zone — an easy,
  // DST-safe calendar-day bucket without hand-rolling date math.
  return new Date(ms).toLocaleDateString('en-CA');
}

function customerDisplay(partyName?: string, name?: string, email?: string): string {
  return partyName || name || email || 'Unknown';
}

// "Time Spent in App" — there's no session-duration tracking in the data
// model (pdfViews only records a point-in-time viewedAt), so this is an
// honest approximation: consecutive views more than SESSION_GAP_MS apart
// are treated as separate browsing sessions, and each session's length is
// its first-view-to-last-view span (a single view in a session contributes
// 0, since there's no way to know how long they looked at it). This
// undercounts idle browsing and any session with only one view, but needs
// no new tracking or extra Firestore writes.
const SESSION_GAP_MS = 30 * 60 * 1000;

function approximateTimeSpentMs(sortedTimestamps: number[]): number {
  if (sortedTimestamps.length < 2) return 0;
  let total = 0;
  let sessionStart = sortedTimestamps[0];
  let prev = sortedTimestamps[0];
  for (let i = 1; i < sortedTimestamps.length; i++) {
    const t = sortedTimestamps[i];
    if (t - prev > SESSION_GAP_MS) {
      total += prev - sessionStart;
      sessionStart = t;
    }
    prev = t;
  }
  total += prev - sessionStart;
  return total;
}

function fmtTimeSpent(ms: number): string {
  if (ms <= 0) return '—';
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 1) return '<1m';
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

type LeadSortKey = 'party' | 'skusViewed' | 'timeSpentMs' | 'lastMs' | 'status';

// "Long Umbrellas - Manual Open" -> "Long · Manual" — the heatmap's
// columns are narrow, so trade the full catalog-group name for something
// that fits; the bar lists next to it still show the name in full.
function shortGroupLabel(group: string): string {
  if (group === 'Garden Umbrellas') return 'Garden';
  if (group === 'Kids Umbrellas') return 'Kids';
  return group
    .replace('Long Umbrellas', 'Long')
    .replace('Folding Umbrellas', 'Folding')
    .replace(' - ', ' · ')
    .replace(' Open', '');
}

function fmt(n: number): string {
  return n.toLocaleString('en-IN');
}

function niceStep(v: number): number {
  if (v <= 20) return 5;
  if (v <= 60) return 10;
  if (v <= 150) return 25;
  if (v <= 400) return 100;
  return Math.ceil(v / 500) * 500 || 500;
}

interface DailyPoint {
  key: string;
  label: string;
  count: number;
}

export default function Analytics() {
  const [rows, setRows] = useState<PdfViewLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<RangeKey>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [leadSearch, setLeadSearch] = useState('');
  const [leadSortKey, setLeadSortKey] = useState<LeadSortKey>('skusViewed');
  const [leadSortDir, setLeadSortDir] = useState<'asc' | 'desc'>('desc');
  // Forces a recompute every 30s so "2m ago" / "today" stay accurate on a
  // tab left open, without needing a fresh Firestore write to trigger it.
  const [, setTick] = useState(0);
  const { profiles, loading: profilesLoading } = useUserProfiles();

  useEffect(() => {
    const q = query(collection(db, 'pdfViews'), orderBy('viewedAt', 'desc'), limit(ROW_LIMIT));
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

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const now = Date.now();

  // Join each row against the viewer's current profile — so renaming
  // someone's party name / name / location on the Users page is reflected
  // in every chart here, including their past views, not just new ones.
  // Falls back to the row's own snapshot when the account has no live
  // profile (e.g. it was deleted). This also means the KK-exclusion check
  // below (isInternal) always goes by the current party name, not whatever
  // it was at view time.
  const liveRows = useMemo(() => {
    if (!profiles.size) return rows;
    return rows.map((r) => {
      const p = profiles.get(r.uid);
      if (!p) return r;
      return {
        ...r,
        partyName: p.partyName ?? r.partyName,
        name: p.name ?? r.name,
        location: p.location ?? r.location,
      };
    });
  }, [rows, profiles]);

  // Real customer traffic only — every tile and chart on this page is
  // computed from this, never from `rows`/`liveRows` directly.
  const realRows = useMemo(() => liveRows.filter((r) => !isInternal(r)), [liveRows]);

  const rangeBounds = useMemo((): { from: number; to: number } => {
    if (range === '7d') return { from: now - 7 * 86400000, to: now };
    if (range === '30d') return { from: now - 30 * 86400000, to: now };
    if (range === 'custom') {
      const from = customFrom ? new Date(customFrom + 'T00:00:00').getTime() : 0;
      const to = customTo ? new Date(customTo + 'T23:59:59').getTime() : now;
      return { from, to };
    }
    return { from: 0, to: now }; // all / beginning of time
  }, [range, customFrom, customTo, now]);

  const rangeRows = useMemo(
    () =>
      realRows.filter((r) => {
        const ms = viewedAtMillis(r.viewedAt);
        return ms >= rangeBounds.from && ms <= rangeBounds.to;
      }),
    [realRows, rangeBounds]
  );

  const daily = useMemo((): DailyPoint[] => {
    if (!rangeRows.length) return [];
    const counts = new Map<string, number>();
    let minMs = Infinity;
    let maxMs = -Infinity;
    rangeRows.forEach((r) => {
      const ms = viewedAtMillis(r.viewedAt);
      if (!ms) return;
      const k = dayKey(ms);
      counts.set(k, (counts.get(k) || 0) + 1);
      if (ms < minMs) minMs = ms;
      if (ms > maxMs) maxMs = ms;
    });
    if (!isFinite(minMs)) return [];
    // "Beginning of time" / "last 30 days" can span a lot of days once the
    // app's been live a while — cap the series so the chart stays
    // readable rather than drawing years of near-zero points.
    const spanDays = Math.round((maxMs - minMs) / 86400000) + 1;
    const cappedStart = spanDays > 120 ? maxMs - 119 * 86400000 : minMs;
    const points: DailyPoint[] = [];
    for (let t = cappedStart; t <= maxMs; t += 86400000) {
      const k = dayKey(t);
      points.push({
        key: k,
        label: new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
        count: counts.get(k) || 0,
      });
    }
    return points;
  }, [rangeRows]);

  const totalViews = rangeRows.length;
  const uniqueAccounts = useMemo(() => new Set(realRows.map((r) => r.uid)).size, [realRows]);

  const activeViewers7d = useMemo(() => {
    const uids = new Set<string>();
    realRows.forEach((r) => {
      if (now - viewedAtMillis(r.viewedAt) <= ACTIVE_WINDOW_MS) uids.add(r.uid);
    });
    return uids.size;
  }, [realRows, now]);

  const viewsToday = useMemo(() => {
    const today = dayKey(now);
    return realRows.filter((r) => dayKey(viewedAtMillis(r.viewedAt)) === today).length;
  }, [realRows, now]);

  const lastViewLabel = useMemo(() => {
    const latest = realRows.reduce((max, r) => Math.max(max, viewedAtMillis(r.viewedAt)), 0);
    if (!latest) return null;
    return new Date(latest).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  }, [realRows]);

  const hotItems = useMemo(() => {
    const byProduct = new Map<string, number>();
    rangeRows.forEach((r) => byProduct.set(r.productName, (byProduct.get(r.productName) || 0) + 1));
    return Array.from(byProduct.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [rangeRows]);

  const demandByCategory = useMemo(() => {
    const byGroup = new Map<string, number>();
    rangeRows.forEach((r) => {
      const group = configFor(r.productType).group;
      byGroup.set(group, (byGroup.get(group) || 0) + 1);
    });
    return Array.from(byGroup.entries()).sort((a, b) => b[1] - a[1]);
  }, [rangeRows]);

  const topCategory = demandByCategory[0] ?? null;

  const geography = useMemo(() => {
    const byLoc = new Map<string, number>();
    rangeRows.forEach((r) => {
      const loc = r.location || 'Unknown';
      byLoc.set(loc, (byLoc.get(loc) || 0) + 1);
    });
    return Array.from(byLoc.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [rangeRows]);

  const heatmap = useMemo(() => {
    const groups = demandByCategory.slice(0, 6).map(([g]) => g);
    const locs = geography.slice(0, 7).map(([l]) => l);
    const cell = new Map<string, number>();
    rangeRows.forEach((r) => {
      const loc = r.location || 'Unknown';
      const group = configFor(r.productType).group;
      if (!locs.includes(loc) || !groups.includes(group)) return;
      const k = loc + '::' + group;
      cell.set(k, (cell.get(k) || 0) + 1);
    });
    const max = Math.max(1, ...Array.from(cell.values()));
    return { groups, locs, cell, max };
  }, [rangeRows, demandByCategory, geography]);

  const hotLeads = useMemo(() => {
    const byUid = new Map<
      string,
      {
        uid: string;
        partyName?: string;
        name?: string;
        email?: string;
        skus: Set<string>;
        timestamps: number[];
        lastMs: number;
      }
    >();
    rangeRows.forEach((r) => {
      const ms = viewedAtMillis(r.viewedAt);
      let existing = byUid.get(r.uid);
      if (!existing) {
        existing = { uid: r.uid, partyName: r.partyName, name: r.name, email: r.email, skus: new Set(), timestamps: [], lastMs: 0 };
        byUid.set(r.uid, existing);
      }
      existing.skus.add(r.productSku);
      existing.timestamps.push(ms);
      if (ms > existing.lastMs) {
        existing.lastMs = ms;
        existing.partyName = r.partyName;
        existing.name = r.name;
        existing.email = r.email;
      }
    });
    return Array.from(byUid.values()).map((l) => ({
      uid: l.uid,
      partyName: l.partyName,
      name: l.name,
      email: l.email,
      skusViewed: l.skus.size,
      timeSpentMs: approximateTimeSpentMs([...l.timestamps].sort((a, b) => a - b)),
      lastMs: l.lastMs,
    }));
  }, [rangeRows]);

  const visibleLeads = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    const withDisplay = hotLeads.map((l) => {
      const who = customerDisplay(l.partyName, l.name, l.email);
      const status: 'hot' | 'warm' = now - l.lastMs <= HOT_WITHIN_MS ? 'hot' : 'warm';
      return { ...l, who, status };
    });
    const matched = q
      ? withDisplay.filter((l) => (l.who + ' ' + (l.email || '')).toLowerCase().includes(q))
      : withDisplay;
    const dir = leadSortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      if (leadSortKey === 'party') return a.who.localeCompare(b.who) * dir;
      if (leadSortKey === 'status') return a.status.localeCompare(b.status) * dir;
      if (leadSortKey === 'skusViewed') return (a.skusViewed - b.skusViewed) * dir;
      if (leadSortKey === 'timeSpentMs') return (a.timeSpentMs - b.timeSpentMs) * dir;
      return (a.lastMs - b.lastMs) * dir;
    });
  }, [hotLeads, leadSearch, leadSortKey, leadSortDir, now]);

  function toggleLeadSort(key: LeadSortKey) {
    if (key === leadSortKey) {
      setLeadSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setLeadSortKey(key);
      setLeadSortDir('desc');
    }
  }

  function leadSortIndicator(key: LeadSortKey) {
    if (key !== leadSortKey) return '';
    return leadSortDir === 'asc' ? ' ▲' : ' ▼';
  }

  const liveNow = useMemo(() => {
    const byUid = new Map<string, { uid: string; partyName?: string; name?: string; email?: string; ms: number }>();
    realRows.forEach((r) => {
      const ms = viewedAtMillis(r.viewedAt);
      if (now - ms > LIVE_WINDOW_MS) return;
      const existing = byUid.get(r.uid);
      if (!existing || ms > existing.ms) {
        byUid.set(r.uid, { uid: r.uid, partyName: r.partyName, name: r.name, email: r.email, ms });
      }
    });
    return Array.from(byUid.values()).sort((a, b) => b.ms - a.ms);
  }, [realRows, now]);

  const topTwoShare = useMemo(() => {
    const byUid = new Map<string, { views: number; partyName?: string; name?: string; email?: string }>();
    rangeRows.forEach((r) => {
      const existing = byUid.get(r.uid);
      if (existing) existing.views += 1;
      else byUid.set(r.uid, { views: 1, partyName: r.partyName, name: r.name, email: r.email });
    });
    const sorted = Array.from(byUid.values()).sort((a, b) => b.views - a.views);
    if (!sorted.length) return null;
    const top2 = sorted.slice(0, 2).reduce((s, l) => s + l.views, 0);
    const total = rangeRows.length || 1;
    const pct = Math.round((top2 / total) * 100);
    if (pct < 25) return null;
    return { pct, names: sorted.slice(0, 2).map((l) => customerDisplay(l.partyName, l.name, l.email)) };
  }, [rangeRows]);

  const rangeLabel =
    range === '7d'
      ? 'Last 7 days'
      : range === '30d'
        ? 'Last 30 days'
        : range === 'all'
          ? 'All time'
          : customFrom && customTo
            ? `Custom · ${customFrom} to ${customTo}`
            : 'Custom range';

  if (loading || profilesLoading) return <div className="page-loading">Loading…</div>;

  return (
    <div className="page dashboard-page analytics-page">
      <div className="page-head-row">
        <div>
          <h1>Analytics</h1>
          <p className="page-sub">
            <b>{rangeLabel}</b>
          </p>
        </div>
        <div>
          <div className="range-tabs">
            <button className={range === '7d' ? 'active' : undefined} onClick={() => setRange('7d')}>
              Last 7 days
            </button>
            <button className={range === '30d' ? 'active' : undefined} onClick={() => setRange('30d')}>
              Last 30 days
            </button>
            <button className={range === 'all' ? 'active' : undefined} onClick={() => setRange('all')}>
              Beginning of time
            </button>
            <button className={range === 'custom' ? 'active' : undefined} onClick={() => setRange('custom')}>
              Custom
            </button>
          </div>
          {range === 'custom' && (
            <div className="custom-range">
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
              <span>to</span>
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
          )}
        </div>
      </div>

      <div className="section card">
        <h2>Who's live right now</h2>
        <p className="hint">Last view within the past 10 minutes</p>
        <div className="live-list">
          {liveNow.length === 0 && <div className="live-empty">No one's opened the catalog in the last 10 minutes.</div>}
          {liveNow.map((v) => {
            const who = customerDisplay(v.partyName, v.name, v.email);
            const sub = who === v.email ? '' : v.email;
            const minsAgo = Math.max(0, Math.round((now - v.ms) / 60000));
            return (
              <div className="live-row" key={v.uid}>
                <span className="live-dot-wrap">
                  <span className="ring" />
                  <span className="core" />
                </span>
                <span className="live-who">
                  <span className="live-name">{who}</span>
                  {sub && <span className="live-sub">{sub}</span>}
                </span>
                <span className="live-time">{minsAgo === 0 ? 'Just now' : `${minsAgo}m ago`}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="kpi-row">
        <div className="kpi">
          <div className="label">Total views</div>
          <div className="value-row">
            <span className="value">{fmt(totalViews)}</span>
          </div>
          <div className="foot">{fmt(uniqueAccounts)} unique catalog accounts (all time)</div>
        </div>
        <div className="kpi">
          <div className="label">Active viewers (7d)</div>
          <div className="value-row">
            <span className="value">{fmt(activeViewers7d)}</span>
            <span className="delta">of {fmt(uniqueAccounts)} total</span>
          </div>
        </div>
        <div className="kpi">
          <div className="label">Views today</div>
          <div className="value-row">
            <span className="value">{fmt(viewsToday)}</span>
          </div>
          {lastViewLabel && <div className="foot">as of the last logged view, {lastViewLabel}</div>}
        </div>
        <div className="kpi">
          <div className="label">Top category{range !== 'all' ? ` (${rangeLabel.toLowerCase()})` : ''}</div>
          {topCategory ? (
            <>
              <div className="value-row">
                <span className="value kpi-value-sm">{topCategory[0]}</span>
              </div>
              <div className="foot">
                {fmt(topCategory[1])} views — {totalViews ? Math.round((topCategory[1] / totalViews) * 100) : 0}% of
                everything opened
              </div>
            </>
          ) : (
            <div className="foot">No views in this window yet.</div>
          )}
        </div>
      </div>

      <div className="section card">
        <h2>Daily views</h2>
        <p className="hint">Hover any point for the exact count</p>
        <TrendChart daily={daily} />
      </div>

      <div className="section grid-2">
        <div className="card">
          <h2>Hot items</h2>
          <p className="hint">Most-opened products in this window</p>
          <BarList data={hotItems} />
        </div>
        <div className="card">
          <h2>Demand by category</h2>
          <p className="hint">Views rolled up to catalog category</p>
          <BarList data={demandByCategory} />
        </div>
      </div>

      <div className="section card">
        <h2>Hot leads</h2>
        {topTwoShare && (
          <div className="lead-note">
            <span className="big">{topTwoShare.pct}%</span> of all views come from just 2 accounts —{' '}
            {topTwoShare.names.join(' and ')}.
          </div>
        )}
        <div className="dashboard-toolbar leads-toolbar">
          <input
            type="text"
            placeholder="Search party or email"
            value={leadSearch}
            onChange={(e) => setLeadSearch(e.target.value)}
            className="log-search"
          />
        </div>
        <table className="analytics-table sortable-table" id="leads-table">
          <thead>
            <tr>
              <th className="sortable" onClick={() => toggleLeadSort('party')}>
                Party{leadSortIndicator('party')}
              </th>
              <th className="num sortable" onClick={() => toggleLeadSort('skusViewed')}>
                SKUs Viewed{leadSortIndicator('skusViewed')}
              </th>
              <th className="num sortable" onClick={() => toggleLeadSort('timeSpentMs')}>
                Time Spent in App{leadSortIndicator('timeSpentMs')}
              </th>
              <th className="sortable" onClick={() => toggleLeadSort('lastMs')}>
                Last Viewed{leadSortIndicator('lastMs')}
              </th>
              <th className="sortable" onClick={() => toggleLeadSort('status')}>
                Status{leadSortIndicator('status')}
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleLeads.map((l) => {
              const daysAgo = Math.floor((now - l.lastMs) / 86400000);
              const lastLabel =
                daysAgo <= 0 ? 'Today' : daysAgo === 1 ? 'Yesterday' : new Date(l.lastMs).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
              return (
                <tr key={l.uid}>
                  <td>
                    <span className="lead-name">{l.who}</span>
                    {l.who !== l.email && <span className="lead-email">{l.email}</span>}
                  </td>
                  <td className="num col-skus">{fmt(l.skusViewed)}</td>
                  <td className="num col-time">{fmtTimeSpent(l.timeSpentMs)}</td>
                  <td className="last">{lastLabel}</td>
                  <td className="status-cell">
                    <span className={'chip chip-' + l.status}>{l.status === 'hot' ? 'Hot' : 'Warm'}</span>
                  </td>
                </tr>
              );
            })}
            {visibleLeads.length === 0 && (
              <tr>
                <td colSpan={5}>No matching leads in this window.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="section grid-2">
        <div className="card">
          <h2>Geography</h2>
          <p className="hint">Views by customer location</p>
          <BarList data={geography} />
        </div>
        <div className="card">
          <h2>Location × category affinity</h2>
          <p className="hint">What each region is actually browsing</p>
          <Heatmap groups={heatmap.groups} locs={heatmap.locs} cell={heatmap.cell} max={heatmap.max} />
        </div>
      </div>
    </div>
  );
}

function BarList({ data }: { data: [string, number][] }) {
  const max = Math.max(1, ...data.map((d) => d[1]));
  if (!data.length) return <p className="hint">No views in this window yet.</p>;
  return (
    <div className="bar-list">
      {data.map(([label, value]) => {
        const pct = Math.max(4, Math.round((value / max) * 100));
        return (
          <div className="bar-row" key={label}>
            <span className="name" title={label}>
              {label}
            </span>
            <span className="track">
              <span className="fill" style={{ width: pct + '%' }} />
            </span>
            <span className="val">{fmt(value)}</span>
          </div>
        );
      })}
    </div>
  );
}

function TrendChart({ daily }: { daily: DailyPoint[] }) {
  if (!daily.length) return <p className="hint">No views in this window yet.</p>;

  const W = 900;
  const H = 220;
  const padL = 40;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const vals = daily.map((d) => d.count);
  const rawMax = Math.max(1, ...vals);
  const step = niceStep(rawMax);
  const max = Math.ceil((rawMax * 1.08) / step) * step || step;
  const xstep = daily.length > 1 ? plotW / (daily.length - 1) : 0;
  const x = (i: number) => padL + i * xstep;
  const y = (v: number) => padT + plotH - (v / max) * plotH;

  const pts = vals.map((v, i) => [x(i), y(v)] as const);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  const area =
    line +
    ' L' +
    pts[pts.length - 1][0].toFixed(1) +
    ',' +
    (padT + plotH) +
    ' L' +
    pts[0][0].toFixed(1) +
    ',' +
    (padT + plotH) +
    ' Z';

  const gridTicks: number[] = [];
  for (let t = 0; t <= max; t += step) gridTicks.push(t);

  const labelStep = Math.max(1, Math.round(daily.length / 8));
  const peakI = vals.indexOf(Math.max(...vals));
  const lastP = pts[pts.length - 1];
  const peakP = pts[peakI];

  return (
    <div className="trend-wrap">
      <svg viewBox={`0 0 ${W} ${H}`}>
        {gridTicks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--kk-border)" strokeWidth={1} />
            <text x={padL - 8} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--kk-muted)" fontWeight={600}>
              {t}
            </text>
          </g>
        ))}
        <path d={area} fill="var(--kk-primary)" opacity={0.1} />
        <path d={line} fill="none" stroke="var(--kk-primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        {pts.map((p, i) => (
          <g key={i}>
            <circle cx={p[0]} cy={p[1]} r={9} fill="transparent">
              <title>
                {daily[i].label}: {daily[i].count} views
              </title>
            </circle>
            <circle cx={p[0]} cy={p[1]} r={3} fill="var(--kk-primary)" stroke="var(--kk-card)" strokeWidth={2} />
          </g>
        ))}
        {daily.map(
          (d, i) =>
            (i % labelStep === 0 || i === daily.length - 1) && (
              <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize={10} fill="var(--kk-muted)" fontWeight={600}>
                {d.label}
              </text>
            )
        )}
        {peakI !== daily.length - 1 && (
          <>
            <circle cx={peakP[0]} cy={peakP[1]} r={4.5} fill="var(--kk-primary)" stroke="var(--kk-card)" strokeWidth={2} />
            <text x={peakP[0]} y={peakP[1] - 12} textAnchor="middle" className="trend-callout">
              <tspan className="em">
                {daily[peakI].label} · {daily[peakI].count}
              </tspan>{' '}
              biggest day
            </text>
          </>
        )}
        <text x={lastP[0]} y={lastP[1] - 10} textAnchor="end" className="trend-callout">
          {daily[daily.length - 1].count} {dayKey(Date.now()) === daily[daily.length - 1].key ? 'today' : ''}
        </text>
      </svg>
    </div>
  );
}

function Heatmap({
  groups,
  locs,
  cell,
  max,
}: {
  groups: string[];
  locs: string[];
  cell: Map<string, number>;
  max: number;
}) {
  if (!groups.length || !locs.length) return <p className="hint">No views in this window yet.</p>;
  function stepFor(v: number) {
    return Math.min(5, Math.max(1, Math.round((v / max) * 5)));
  }
  return (
    <div className="heatmap-wrap">
      <table className="heatmap">
        <thead>
          <tr>
            <th className="row-label-head" />
            {groups.map((g) => (
              <th key={g}>{shortGroupLabel(g)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {locs.map((loc) => (
            <tr key={loc}>
              <td className="row-label">{loc}</td>
              {groups.map((g) => {
                const v = cell.get(loc + '::' + g) || 0;
                if (v === 0) return (
                  <td className="cell" key={g} style={{ background: 'var(--kk-bg)', color: 'var(--kk-muted)' }}>
                    —
                  </td>
                );
                const stepN = stepFor(v);
                return (
                  <td className="cell" key={g} data-step={stepN}>
                    {v}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="heatmap-legend">
        Fewer views
        <span className="heatmap-ramp">
          <span className="step1" />
          <span className="step2" />
          <span className="step3" />
          <span className="step4" />
          <span className="step5" />
        </span>
        More views
      </div>
    </div>
  );
}
