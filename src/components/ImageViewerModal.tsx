import { useEffect, useState } from 'react';
import { ref, getDownloadURL } from 'firebase/storage';
import { storage } from '../firebase';

// Mirrors PdfViewerModal, but for a product whose preview is a PNG in
// Storage at the deterministic path products/<sku>.png rather than a PDF
// URL stored on the product doc. Resolving the actual download URL here
// (instead of ever storing one in Firestore) is what lets replacing a
// product's image be a plain file overwrite — nothing else to update.
//
// Renders only the image/loading/error content — the modal chrome (header,
// close button, nav, star) lives in ProductViewerModal, which is the only
// thing that renders this.
export default function ImageViewerModal({ title, sku }: { title: string; sku: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setError(false);
    getDownloadURL(ref(storage, `products/${sku}.png`))
      .then((u) => {
        if (!cancelled) setUrl(u);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sku]);

  if (error) {
    return <div className="modal-image-error">Couldn't load this image. Please try again.</div>;
  }
  if (!url) {
    return <div className="modal-image-loading">Loading…</div>;
  }
  return <img src={url} alt={title} className="modal-image" />;
}
