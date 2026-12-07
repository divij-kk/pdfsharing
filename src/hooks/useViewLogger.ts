import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import type { Product } from '../types';

// Logs every PDF/PNG a customer opens — wherever they open it from
// (Catalog's own browsing/search/filters, or the Starred page) — so staff
// can see who's been looking at what and follow up. Best-effort: a failed
// log write never blocks the viewer from opening.
export function useViewLogger() {
  const { firebaseUser, profile } = useAuth();

  return function logView(p: Product) {
    if (!firebaseUser || !profile) return;
    addDoc(collection(db, 'pdfViews'), {
      uid: firebaseUser.uid,
      name: profile.name ?? '',
      mobile: profile.mobile ?? '',
      email: profile.email ?? '',
      location: profile.location ?? '',
      partyName: profile.partyName ?? '',
      productSku: p.sku,
      productName: p.name,
      productType: p.type,
      viewedAt: serverTimestamp(),
    }).catch(() => {
      // Best-effort logging — never block the user from viewing the PDF.
    });
  };
}
