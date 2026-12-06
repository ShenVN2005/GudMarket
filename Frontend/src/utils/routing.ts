export type ViewMode =
  | 'CATALOG'
  | 'PRODUCT_DETAIL'
  | 'CHECKOUT'
  | 'MY_LISTINGS'
  | 'ORDERS'
  | 'WALLET'
  | 'FAVORITES'
  | 'MY_REVIEWS'
  | 'ADMIN'
  | 'LOGIN'
  | 'REGISTER';

export interface CatalogFilters {
  searchTerm: string;
  activeCategory: string;
  selectedLocation: string;
  selectedConditions: string[];
  minPrice: number | null;
  maxPrice: number | null;
  sortBy: 'newest' | 'price_asc' | 'price_desc';
}

export const VIEW_TO_PATH: Record<ViewMode, string> = {
  CATALOG: '/',
  PRODUCT_DETAIL: '/',
  CHECKOUT: '/',
  ORDERS: '/don-hang',
  WALLET: '/vi',
  FAVORITES: '/yeu-thich',
  MY_REVIEWS: '/nhan-xet',
  MY_LISTINGS: '/tin-cua-toi',
  ADMIN: '/quan-tri',
  LOGIN: '/dang-nhap',
  REGISTER: '/dang-ky',
};

export const PROTECTED_VIEWS: ViewMode[] = ['CHECKOUT', 'ORDERS', 'WALLET', 'MY_LISTINGS', 'FAVORITES', 'MY_REVIEWS', 'ADMIN'];

export const CATALOG_CATEGORIES = [
  { id: 'all', name: 'Tất cả' },
  { id: 'tech', name: 'Điện tử & Công nghệ' },
  { id: 'furniture', name: 'Nội thất & Bàn ghế' },
  { id: 'kitchen', name: 'Gia dụng & Nhà bếp' },
  { id: 'fashion', name: 'Thời trang & Phụ kiện' },
  { id: 'camera', name: 'Máy ảnh & Sưu tầm' },
] as const;

export const PRICE_PRESETS: Array<{ id: string; label: string; min: number | null; max: number | null }> = [
  { id: 'under_2m', label: 'Dưới 2 triệu', min: null, max: 2_000_000 },
  { id: '2m_10m', label: 'Từ 2 - 10 triệu', min: 2_000_000, max: 10_000_000 },
  { id: 'over_10m', label: 'Trên 10 triệu', min: 10_000_000, max: null },
];

export function parsePriceParam(raw: string | null): number | null {
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function parseLocation(pathname = window.location.pathname, search = window.location.search) {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  let view: ViewMode = 'CATALOG';
  let productSlugId: string | null = null;

  if (cleanPath === '/don-hang') view = 'ORDERS';
  else if (cleanPath === '/vi') view = 'WALLET';
  else if (cleanPath === '/yeu-thich') view = 'FAVORITES';
  else if (cleanPath === '/nhan-xet') view = 'MY_REVIEWS';
  else if (cleanPath === '/tin-cua-toi') view = 'MY_LISTINGS';
  else if (cleanPath === '/quan-tri') view = 'ADMIN';
  else if (cleanPath === '/dang-nhap') view = 'LOGIN';
  else if (cleanPath === '/dang-ky') view = 'REGISTER';
  else if (cleanPath.startsWith('/san-pham/')) {
    view = 'PRODUCT_DETAIL';
    productSlugId = decodeURIComponent(cleanPath.slice('/san-pham/'.length));
  } else if (cleanPath.startsWith('/thanh-toan/')) {
    view = 'CHECKOUT';
    productSlugId = decodeURIComponent(cleanPath.slice('/thanh-toan/'.length));
  }

  const rawSort = params.get('sort') || 'newest';
  const sortBy: 'newest' | 'price_asc' | 'price_desc' =
    rawSort === 'price_asc' || rawSort === 'price_desc' ? rawSort : 'newest';
  const condParam = params.get('condition');
  const selectedConditions = condParam ? condParam.split(',').filter(Boolean) : [];
  const searchTerm = params.get('q') || '';
  const activeCategory = params.get('category') || 'all';
  const selectedLocation = params.get('location') || 'all';
  const minPrice = parsePriceParam(params.get('minPrice'));
  const maxPrice = parsePriceParam(params.get('maxPrice'));
  const browseFlag = params.get('browse') === '1';
  const hasFilterParams =
    searchTerm.trim() !== '' ||
    activeCategory !== 'all' ||
    selectedLocation !== 'all' ||
    selectedConditions.length > 0 ||
    minPrice !== null ||
    maxPrice !== null ||
    sortBy !== 'newest';

  const filters: CatalogFilters = {
    searchTerm,
    activeCategory,
    selectedLocation,
    selectedConditions,
    minPrice,
    maxPrice,
    sortBy,
  };

  return {
    view,
    productSlugId,
    orderId: params.get('orderId') || undefined,
    redirect: params.get('redirect') || undefined,
    isFilterPage: view === 'CATALOG' && (browseFlag || hasFilterParams),
    filters,
  };
}

export function buildCatalogQueryString(
  filters: CatalogFilters & { isFilterPage?: boolean }
) {
  const params = new URLSearchParams();
  if (filters.searchTerm.trim()) params.set('q', filters.searchTerm.trim());
  if (filters.activeCategory !== 'all') params.set('category', filters.activeCategory);
  if (filters.selectedLocation !== 'all' && filters.selectedLocation !== '') {
    params.set('location', filters.selectedLocation);
  }
  if (filters.selectedConditions.length > 0) {
    params.set('condition', filters.selectedConditions.join(','));
  }
  if (filters.minPrice !== null && filters.minPrice !== undefined) {
    params.set('minPrice', String(filters.minPrice));
  }
  if (filters.maxPrice !== null && filters.maxPrice !== undefined) {
    params.set('maxPrice', String(filters.maxPrice));
  }
  if (filters.sortBy !== 'newest') params.set('sort', filters.sortBy);
  if (!params.toString() && filters.isFilterPage) {
    params.set('browse', '1');
  }
  return params.toString();
}
