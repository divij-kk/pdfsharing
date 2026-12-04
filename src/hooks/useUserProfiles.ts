import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import type { UserProfile } from '../types';

// Live uid -> current profile, kept up to date via onSnapshot. View Logs and
// Analytics both show per-view customer details (party name, name,
// location) that were originally snapshotted onto each pdfViews doc at view
// time — so editing a user's party name on the Users page never used to
// change how their past views looked. This hook lets those pages join each
// row against the user's *current* profile instead, so an edit on the Users
// page is reflected everywhere immediately. A uid with no live profile
// (e.g. the account was deleted) has no entry in the map — callers should
// fall back to the row's own snapshot fields in that case.
export function useUserProfiles() {
  const [profiles, setProfiles] = useState<Map<string, UserProfile>>(new Map());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const map = new Map<string, UserProfile>();
        snap.docs.forEach((d) => map.set(d.id, d.data() as UserProfile));
        setProfiles(map);
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, []);

  return { profiles, loading };
}
