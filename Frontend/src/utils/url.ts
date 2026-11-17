import { removeVietnameseTones } from '../constants/locations';

const UUID_SUFFIX_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildProductPath(product: { id: string; title: string }): string {
  const slug =
    removeVietnameseTones(product.title)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'san-pham';
  return `/san-pham/${slug}--${product.id}`;
}

export function extractIdFromSlug(slugId: string): string {
  const trimmed = slugId.trim();
  const uuidMatch = trimmed.match(UUID_SUFFIX_REGEX);
  if (uuidMatch) return uuidMatch[0];

  const parts = trimmed.split('--').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : trimmed;
}
