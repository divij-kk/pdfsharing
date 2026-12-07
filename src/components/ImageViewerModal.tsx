import { useEffect, useState } from 'react';
import { ref, getDownloadURL } from 'firebase/storage';
import { storage } from '../firebase';

// Mirrors PdfViewerModal, but for a product whose preview is a PNG in
// Storage at the deterministic path products/<sku>.png rather than a PDF
// URL stored on the product doc. Resolving the actual download URL here
// (instead of ever storing one in Firestore) is what lets replacing a
// product's image be a plain file overwrite — nothing else to update.
export default function ImageViewerModal({
  title,
  sku,
  onClose,
}: {
  title: string;
  sku: string;
  onClose: () => void;
}) {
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {error ? (
          <div className="modal-image-error">Couldn't load this image. Please try again.</div>
        ) : url ? (
          <img src={url} alt={title} className="modal-image" />
        ) : (
          <div className="modal-image-loading">Loading…</div>
        )}
      </div>
    </div>
  );
}
