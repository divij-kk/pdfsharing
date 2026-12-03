import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from './AuthContext';
import { DEFAULT_ACCESS_MATRIX, type AccessMatrix, type Facet, type Role } from '../types';

interface AccessControlValue {
  matrix: AccessMatrix;
  /** True until the config/accessControl doc has resolved at least once
   * (or failed to — then we just keep the default). */
  loading: boolean;
  /** Whether this role may open this facet. Superadmin always can — a
   * hardcoded safety rail, not something the stored matrix can turn off,
   * so there's always a way back in even if the doc is edited badly. */
  canAccess: (facet: Facet, role: Role | null | undefined) => boolean;
}

const AccessControlContext = createContext<AccessControlValue>({
  matrix: DEFAULT_ACCESS_MATRIX,
  loading: true,
  canAccess: (facet, role) => (role ? !!DEFAULT_ACCESS_MATRIX[facet]?.[role] : false),
});

export function AccessControlProvider({ children }: { children: ReactNode }) {
  const { firebaseUser } = useAuth();
  const [matrix, setMatrix] = useState<AccessMatrix>(DEFAULT_ACCESS_MATRIX);
  const [loading, setLoading] = useState(true);

  // Don't read config/accessControl until someone's signed in — the rule
  // requires it, and there's no reason to open the listener for an
  // anonymous visitor on the public catalog.
  useEffect(() => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = onSnapshot(
      doc(db, 'config', 'accessControl'),
      (snap) => {
        const data = snap.exists() ? (snap.data() as { matrix?: Partial<AccessMatrix> }) : null;
        setMatrix(data?.matrix ? { ...DEFAULT_ACCESS_MATRIX, ...data.matrix } : DEFAULT_ACCESS_MATRIX);
        setLoading(false);
      },
      () => {
        // No doc yet, or this role can't read it for some reason — fall
        // back to the baked-in default rather than locking everyone out.
        setMatrix(DEFAULT_ACCESS_MATRIX);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [firebaseUser]);

  function canAccess(facet: Facet, role: Role | null | undefined) {
    if (!role) return false;
    if (role === 'superadmin') return true;
    return !!matrix[facet]?.[role];
  }

  return (
    <AccessControlContext.Provider value={{ matrix, loading, canAccess }}>
      {children}
    </AccessControlContext.Provider>
  );
}

export function useAccessControl() {
  return useContext(AccessControlContext);
}
