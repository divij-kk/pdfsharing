import { useEffect, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAccessControl } from '../context/AccessControlContext';
import { ALL_ROLES, DEFAULT_ACCESS_MATRIX, FACETS, type AccessMatrix, type Facet, type Role } from '../types';

const ROLE_LABEL: Record<Role, string> = {
  pending: 'Pending',
  customer: 'Customer',
  sales: 'Sales',
  counter: 'Counter',
  admin: 'Admin',
  superadmin: 'Super Admin',
};

export default function AccessControl() {
  const { matrix: liveMatrix, loading: acLoading } = useAccessControl();
  const [draft, setDraft] = useState<AccessMatrix>(DEFAULT_ACCESS_MATRIX);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');

  useEffect(() => {
    if (!acLoading) setDraft(liveMatrix);
    // Only seed the draft from the live doc once it's finished loading —
    // after that this page owns `draft` until Save, so toggling doesn't
    // fight with the live listener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acLoading]);

  function toggle(facetKey: Facet, role: Role) {
    const facet = FACETS.find((f) => f.key === facetKey);
    if (facet?.lockedFor?.includes(role)) return;
    setDraft((prev) => ({
      ...prev,
      [facetKey]: { ...prev[facetKey], [role]: !prev[facetKey]?.[role] },
    }));
  }

  async function save() {
    setSaving(true);
    setToast('');
    try {
      // Belt-and-braces: force every locked cell true no matter what the
      // draft says, so a stray bug here can never write a matrix that
      // locks every admin-level account out of Users or Access Control.
      const safe: AccessMatrix = JSON.parse(JSON.stringify(draft));
      FACETS.forEach((f) => {
        f.lockedFor?.forEach((role) => {
          safe[f.key] = { ...safe[f.key], [role]: true };
        });
      });
      await setDoc(doc(db, 'config', 'accessControl'), { matrix: safe });
      setDraft(safe);
      setToast('Saved.');
    } catch (err) {
      setToast(err instanceof Error ? `Could not save: ${err.message}` : 'Could not save changes.');
    } finally {
      setSaving(false);
      setTimeout(() => setToast(''), 3000);
    }
  }

  if (acLoading) return <div className="page-loading">Loading…</div>;

  return (
    <div className="page dashboard-page access-page">
      <h1>Access Control</h1>
      <p className="page-sub">Which user type can open which part of the app — change it here instead of in code.</p>
      <div className="card">
        <div className="matrix-wrap">
          <table className="matrix">
            <thead>
              <tr>
                <th className="facet-head">Facet</th>
                {ALL_ROLES.map((r) => (
                  <th className="role-head" key={r}>
                    {ROLE_LABEL[r]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FACETS.map((f) => (
                <tr key={f.key}>
                  <td className="facet-cell">
                    {f.name}
                    <span className="facet-desc">{f.desc}</span>
                  </td>
                  {ALL_ROLES.map((r) => {
                    const locked = !!f.lockedFor?.includes(r);
                    const on = locked || !!draft[f.key]?.[r];
                    return (
                      <td className="toggle-cell" key={r}>
                        <button
                          type="button"
                          className={'toggle' + (on ? ' on' : '') + (locked ? ' locked' : '')}
                          disabled={locked}
                          onClick={() => toggle(f.key, r)}
                          aria-label={`${f.name} access for ${ROLE_LABEL[r]}`}
                        />
                        {locked && <span className="lock-icon">🔒</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="matrix-notes">
          <div className="matrix-note">
            🔒{' '}
            <span>
              <b>Super Admin</b> stays locked on for every facet, Users and Access Control included — the one
              account that can never be locked out, so there's always a way back in. <b>Admin</b>'s access to those
              two is adjustable here.
            </span>
          </div>
          <div className="matrix-note">
            ⓘ{' '}
            <span>
              <b>Catalog</b> can't be fully switched off for Customer either — that's the self-serve sign-up flow
              itself, not a page you navigate to, so it isn't gated by this matrix.
            </span>
          </div>
        </div>
        <div className="save-row">
          <button className="save-btn" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
          {toast && <span className="save-toast show">{toast}</span>}
        </div>
      </div>
    </div>
  );
}
