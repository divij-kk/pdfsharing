import type { Product } from '../types';
import StarButton from './StarButton';

// The standard catalog tile: the existing full-card "open this product"
// button, plus an independent star toggle floated over its corner (see
// StarButton for why it's a sibling, not nested inside). Used everywhere a
// product-card button used to be written out directly, so star support
// doesn't need to be re-wired into every grid in Catalog.tsx and Starred.tsx.
export default function ProductTile({
  product,
  starred,
  onOpen,
  onToggleStar,
  className,
}: {
  product: Product;
  starred: boolean;
  onOpen: (p: Product) => void;
  onToggleStar: (p: Product) => void;
  className?: string;
}) {
  return (
    <div className="product-card-wrap">
      <button
        className={'product-card' + (className ? ' ' + className : '')}
        onClick={() => onOpen(product)}
        title={product.name}
      >
        <span className="product-card-name">{product.name}</span>
      </button>
      <StarButton product={product} starred={starred} onToggle={onToggleStar} />
    </div>
  );
}
