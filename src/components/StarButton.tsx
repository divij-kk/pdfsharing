import type { Product } from '../types';

// A standalone sibling to the product tile's own click target, never nested
// inside it — the tile itself is a <button>, and a <button> inside a
// <button> is invalid HTML (and double-fires clicks). See ProductTile.tsx
// for how the two are positioned together.
export default function StarButton({
  product,
  starred,
  onToggle,
}: {
  product: Product;
  starred: boolean;
  onToggle: (p: Product) => void;
}) {
  return (
    <button
      type="button"
      className={'star-btn' + (starred ? ' on' : '')}
      aria-label={starred ? `Remove ${product.name} from Starred` : `Star ${product.name}`}
      aria-pressed={starred}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(product);
      }}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill={starred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
      </svg>
    </button>
  );
}
