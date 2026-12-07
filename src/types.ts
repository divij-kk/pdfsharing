export type Role = 'pending' | 'customer' | 'sales' | 'counter' | 'admin' | 'superadmin';

export interface UserProfile {
  uid: string;
  email: string;
  role: Role;
  createdAt: number;
  // Customer intake fields (collected once, on first catalog visit).
  name?: string;
  mobile?: string;
  location?: string;
  // Admin's own internal note on this account (e.g. which party/business it
  // maps to for their records). Only ever read or shown on the admin Users
  // page — never surfaced anywhere a non-admin user can see it.
  partyName?: string;
}

export interface Product {
  sku: string; // Firestore doc id
  type: string;
  name: string;
  actual: number;
  booked: number;
  ready: number;
  pdfUrl: string; // Firebase Storage download URL, '' if none
  // True once a preview image has been uploaded for this SKU. Unlike
  // pdfUrl, no URL is stored here — the image always lives at the
  // deterministic Storage path `products/<sku>.png`, so replacing it is
  // just overwriting that same file; nothing in Firestore has to change
  // except this flag being set the first time. See ProductImages.tsx and
  // scripts/migrate-product-images.mjs.
  hasImage?: boolean;
}

// One row per PDF opened in the customer catalog — lets staff see who's
// been looking at what, for follow-up.
export interface PdfViewLog {
  id: string; // Firestore doc id
  uid: string;
  name: string;
  mobile: string;
  email: string;
  location: string;
  // Snapshot of the viewer's Party Name at view time (see UserProfile),
  // same denormalization as the other fields above. Used to tell a KK
  // staff member's own test views apart from real customer traffic —
  // Analytics excludes any row whose partyName is "KK".
  partyName?: string;
  productSku: string;
  productName: string;
  productType: string;
  viewedAt: number | null; // epoch ms, null for an instant until the server timestamp lands
}

// ---------------------------------------------------------------------
// Access control: which role can open which part of the app. Stored as a
// single Firestore doc (config/accessControl) so an admin can change it
// without a code deploy. Facet keys match the routes they gate.
// ---------------------------------------------------------------------
export type Facet = 'catalog' | 'users' | 'viewLogs' | 'analytics' | 'accessControl' | 'productImages';

export type AccessMatrix = Record<Facet, Partial<Record<Role, boolean>>>;

export interface FacetInfo {
  key: Facet;
  name: string;
  desc: string;
  /** Roles whose toggle for this facet is always on and can't be edited —
   * a safety rail so the matrix can never lock every admin-level account
   * out of Users or Access Control itself. */
  lockedFor?: Role[];
}

export const FACETS: FacetInfo[] = [
  { key: 'catalog', name: 'Catalog', desc: 'Browse umbrellas, open PDFs' },
  { key: 'users', name: 'Users', desc: 'Edit accounts & roles', lockedFor: ['superadmin'] },
  { key: 'viewLogs', name: 'View Logs', desc: 'Who viewed what, and when' },
  { key: 'analytics', name: 'Analytics', desc: 'Trends, hot items, hot leads' },
  { key: 'accessControl', name: 'Access Control', desc: 'This page', lockedFor: ['superadmin'] },
  { key: 'productImages', name: 'Product Images', desc: 'Upload/replace catalog preview images' },
];

export const ALL_ROLES: Role[] = ['pending', 'customer', 'sales', 'counter', 'admin', 'superadmin'];

// Used until config/accessControl exists in Firestore yet (first load, or a
// fresh project), and as the values a fresh "Save changes" would write.
export const DEFAULT_ACCESS_MATRIX: AccessMatrix = {
  catalog: { pending: false, customer: true, sales: true, counter: true, admin: true, superadmin: true },
  users: { pending: false, customer: false, sales: false, counter: false, admin: true, superadmin: true },
  viewLogs: { pending: false, customer: false, sales: true, counter: true, admin: true, superadmin: true },
  analytics: { pending: false, customer: false, sales: false, counter: false, admin: true, superadmin: true },
  accessControl: { pending: false, customer: false, sales: false, counter: false, admin: true, superadmin: true },
  productImages: { pending: false, customer: false, sales: true, counter: true, admin: true, superadmin: true },
};
