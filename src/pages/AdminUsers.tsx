import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { ALL_ROLES, type Role, type UserProfile } from '../types';

const ROLES: Role[] = ALL_ROLES;

type EditableKey = 'partyName' | 'name' | 'mobile' | 'location';
type SortKey = EditableKey | 'email' | 'role' | 'createdAt';
type SortDir = 'asc' | 'desc';

// createdAt is written via Firestore's serverTimestamp() (see
// CustomerIntakeForm), which resolves to a Firestore Timestamp object once
// read back from a snapshot — not a plain number — even though the type
// declares it loosely. `new Date(timestamp)` on that object silently
// produces an Invalid Date, so convert through its own toMillis()/toDate()
// first; a plain number (or anything else already in the wild) still works.
function createdAtMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  const obj = ts as { toMillis?: () => number; toDate?: () => Date };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj.toDate === 'function') return obj.toDate().getTime();
  return 0;
}

function formatDate(ts: unknown): string {
  const ms = createdAtMillis(ts);
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

// An inline-editable table cell. Kept as a separate, top-level component
// (not nested inside AdminUsers) so React doesn't remount it — and lose
// whatever's being typed — on every parent re-render. Only syncs its draft
// from the live Firestore value while the field isn't focused, so an
// onSnapshot update from someone else's edit never clobbers what the admin
// is actively typing.
function EditableCell({
  uid,
  field,
  value,
  placeholder,
  disabled,
  onSave,
}: {
  uid: string;
  field: EditableKey;
  value: string;
  placeholder: string;
  disabled: boolean;
  onSave: (uid: string, field: EditableKey, value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);

  function commit() {
    setFocused(false);
    const trimmed = draft.trim();
    if (trimmed !== (value || '')) onSave(uid, field, trimmed);
  }

  return (
    <input
      className="cell-input"
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export default function AdminUsers() {
  const { profile: myProfile } = useAuth();
  // Only a super admin may change roles — a plain admin can still see this
  // page and edit everyone's other fields, but the role cell is read-only
  // for them (matches the firestore.rules restriction on the role field).
  const canChangeRoles = myProfile?.role === 'superadmin';
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | Role>('all');
  const [sortKey, setSortKey] = useState<SortKey>('createdAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        setUsers(snap.docs.map((d) => d.data() as UserProfile));
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, []);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return [u.partyName, u.name, u.email, u.mobile, u.location]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sortKey === 'createdAt') {
        const an = createdAtMillis(a.createdAt);
        const bn = createdAtMillis(b.createdAt);
        if (an === bn) return a.email.localeCompare(b.email);
        return (an - bn) * dir;
      }
      const av = (a[sortKey] || '').toString().toLowerCase();
      const bv = (b[sortKey] || '').toString().toLowerCase();
      if (av === bv) return a.email.localeCompare(b.email);
      return av.localeCompare(bv) * dir;
    });
  }, [users, search, roleFilter, sortKey, sortDir]);

  async function saveField(uid: string, field: EditableKey, value: string) {
    setError('');
    setSavingUid(uid);
    try {
      await updateDoc(doc(db, 'users', uid), { [field]: value });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that change.');
    } finally {
      setSavingUid(null);
    }
  }

  async function changeRole(uid: string, role: Role) {
    setError('');
    setSavingUid(uid);
    try {
      await updateDoc(doc(db, 'users', uid), { role });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update role.');
    } finally {
      setSavingUid(null);
    }
  }

  if (loading) return <div className="page-loading">Loading…</div>;

  return (
    <div className="page dashboard-page users-page">
      <h1>Users</h1>
      {error && <p className="auth-error">{error}</p>}
      <div className="dashboard-toolbar">
        <input
          type="text"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="log-search"
        />
        <select
          className="role-select"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as 'all' | Role)}
        >
          <option value="all">All roles</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>
      <div className="table-scroll">
      <table className="stock-table">
        <colgroup>
          <col style={{ width: '130px' }} />
          <col style={{ width: '170px' }} />
          <col style={{ width: '205px' }} />
          <col style={{ width: '165px' }} />
          <col style={{ width: '250px' }} />
          <col style={{ width: '200px' }} />
          <col style={{ width: '140px' }} />
        </colgroup>
        <thead>
          <tr>
            <th className="sortable" onClick={() => toggleSort('createdAt')}>
              Date of Joining{sortIndicator('createdAt')}
            </th>
            <th className="sortable" onClick={() => toggleSort('partyName')}>
              Party Name{sortIndicator('partyName')}
            </th>
            <th className="sortable" onClick={() => toggleSort('name')}>
              Name{sortIndicator('name')}
            </th>
            <th className="sortable" onClick={() => toggleSort('mobile')}>
              Mobile{sortIndicator('mobile')}
            </th>
            <th className="sortable" onClick={() => toggleSort('email')}>
              Email{sortIndicator('email')}
            </th>
            <th className="sortable" onClick={() => toggleSort('location')}>
              Location{sortIndicator('location')}
            </th>
            <th className="sortable" onClick={() => toggleSort('role')}>
              Role{sortIndicator('role')}
            </th>
          </tr>
        </thead>
        <tbody>
          {filtered.map((u) => (
            <tr key={u.uid}>
              <td>{formatDate(u.createdAt)}</td>
              <td>
                <EditableCell
                  uid={u.uid}
                  field="partyName"
                  value={u.partyName || ''}
                  placeholder="—"
                  disabled={savingUid === u.uid}
                  onSave={saveField}
                />
              </td>
              <td>
                <EditableCell
                  uid={u.uid}
                  field="name"
                  value={u.name || ''}
                  placeholder="—"
                  disabled={savingUid === u.uid}
                  onSave={saveField}
                />
              </td>
              <td>
                <EditableCell
                  uid={u.uid}
                  field="mobile"
                  value={u.mobile || ''}
                  placeholder="—"
                  disabled={savingUid === u.uid}
                  onSave={saveField}
                />
              </td>
              <td>{u.email}</td>
              <td>
                <EditableCell
                  uid={u.uid}
                  field="location"
                  value={u.location || ''}
                  placeholder="—"
                  disabled={savingUid === u.uid}
                  onSave={saveField}
                />
              </td>
              <td>
                {canChangeRoles ? (
                  <select
                    className="role-select"
                    value={u.role}
                    disabled={savingUid === u.uid}
                    onChange={(e) => changeRole(u.uid, e.target.value as Role)}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="role-readonly">{u.role}</span>
                )}
              </td>
            </tr>
          ))}
          {filtered.length === 0 && (
            <tr>
              <td colSpan={7}>No matching users.</td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
    </div>
  );
}
