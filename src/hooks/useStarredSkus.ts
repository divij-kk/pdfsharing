import { useCallback, useEffect, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import type { Product } from '../types';

// A customer's own starred SKUs — lives at users/{uid}/stars/{sku}, one doc
// per starred product (doc id = sku, so starring twice is a no-op and
// un-starring is just deleting that doc). Denormalizes the product name onto
// the star doc so the staff Starred Register page (and this page's own
// empty/loading states) never need a second round-trip to the products
// collection just to show what was starred.
export function useStarredSkus(uid: string | undefined) {
  const [starredSkus, setStarredSkus] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!uid) {
      setStarredSkus(new Set());
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = onSnapshot(
      collection(db, 'users', uid, 'stars'),
      (snap) => {
        setStarredSkus(new Set(snap.docs.map((d) => d.id)));
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, [uid]);

  const toggleStar = useCallback(
    async (product: Product) => {
      if (!uid) return;
      const ref = doc(db, 'users', uid, 'stars', product.sku);
      if (starredSkus.has(product.sku)) {
        await deleteDoc(ref);
      } else {
        await setDoc(ref, {
          sku: product.sku,
          productName: product.name,
          starredAt: serverTimestamp(),
        });
      }
    },
    [uid, starredSkus]
  );

  return { starredSkus, loading, toggleStar };
}
