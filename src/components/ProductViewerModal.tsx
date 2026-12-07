import PdfViewerModal from './PdfViewerModal';
import ImageViewerModal from './ImageViewerModal';
import { toViewableUrl } from '../lib/pdfUrl';
import type { Product } from '../types';

// Shared by Catalog and Starred — prefers the preview PNG once a SKU has
// one (faster and lighter than embedding the PDF), falling back to the PDF
// for any SKU that hasn't been migrated yet.
export default function ProductViewerModal({ product, onClose }: { product: Product; onClose: () => void }) {
  if (product.hasImage) {
    return <ImageViewerModal title={product.name} sku={product.sku} onClose={onClose} />;
  }
  return <PdfViewerModal title={product.name} url={toViewableUrl(product.pdfUrl)} onClose={onClose} />;
}
