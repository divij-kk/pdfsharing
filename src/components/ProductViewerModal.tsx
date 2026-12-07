import { useEffect } from 'react';
import PdfViewerModal from './PdfViewerModal';
import ImageViewerModal from './ImageViewerModal';
import StarButton from './StarButton';
import { toViewableUrl } from '../lib/pdfUrl';
import type { Product } from '../types';

// Shared by Catalog and Starred — prefers the preview PNG once a SKU has
// one (faster and lighter than embedding the PDF), falling back to the PDF
// for any SKU that hasn't been migrated yet. Also owns the modal chrome
// (header, close button, left/right navigation and the star toggle) so
// ImageViewerModal/PdfViewerModal only need to render their own content.
//
// `products` is whatever list was on screen when this was opened (search
// results, the filtered grid, the popular carousel, the Starred grid) —
// left/right moves to that list's previous/next entry, wrapping neither
// direction (there's simply no button past either end).
export default function ProductViewerModal({
  product,
  products,
  starred,
  onToggleStar,
  onNavigate,
  onClose,
}: {
  product: Product;
  products: Product[];
  starred: boolean;
  onToggleStar: (p: Product) => void;
  onNavigate: (p: Product) => void;
  onClose: () => void;
}) {
  const index = products.findIndex((p) => p.sku === product.sku);
  const prev = index > 0 ? products[index - 1] : null;
  const next = index !== -1 && index < products.length - 1 ? products[index + 1] : null;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft' && prev) onNavigate(prev);
      else if (e.key === 'ArrowRight' && next) onNavigate(next);
      else if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prev, next, onNavigate, onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{product.name}</h2>
          <button onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        {product.hasImage ? (
          <ImageViewerModal title={product.name} sku={product.sku} />
        ) : (
          <PdfViewerModal title={product.name} url={toViewableUrl(product.pdfUrl)} />
        )}

        {prev && (
          <button
            type="button"
            className="modal-nav modal-nav-prev"
            aria-label={`Previous: ${prev.name}`}
            onClick={() => onNavigate(prev)}
          >
            ‹
          </button>
        )}
        {next && (
          <button
            type="button"
            className="modal-nav modal-nav-next"
            aria-label={`Next: ${next.name}`}
            onClick={() => onNavigate(next)}
          >
            ›
          </button>
        )}

        <StarButton product={product} starred={starred} onToggle={onToggleStar} />
      </div>
    </div>
  );
}
