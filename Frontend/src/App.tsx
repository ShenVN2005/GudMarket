import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { ShieldCheck, Wallet, Flame, Armchair, Zap, Plus } from 'lucide-react';
import type { Product, Order, User, ProductStatus, WalletTransaction, WithdrawRequest } from './api/types';
import { formatCurrency } from './api/types';
import { AtmosphericBackground } from './components/AtmosphericBackground';
import { CreateListingModal } from './components/CreateListingModal';
import { DisputeModal } from './components/DisputeModal';
import { UserMenuDropdown } from './components/UserMenuDropdown';
import { SearchableLocationSelect } from './components/SearchableLocationSelect';
import { removeVietnameseTones } from './constants/locations';
import { MyListingsView } from './pages/MyListingsView';
import { OrdersView } from './pages/OrdersView';
import { WalletView } from './pages/WalletView';
import { AdminDashboardView } from './pages/AdminDashboardView';
import { AuthPage } from './pages/AuthPage';
import { ProductDetailView } from './pages/ProductDetailView';
import { CheckoutView } from './pages/CheckoutView';
import { apiClient, setAuthToken, getAuthToken } from './api/client';
import { buildProductPath, extractIdFromSlug } from './utils/url';

type ViewMode =
  | 'CATALOG'
  | 'PRODUCT_DETAIL'
  | 'CHECKOUT'
  | 'MY_LISTINGS'
  | 'ORDERS'
  | 'WALLET'
  | 'ADMIN'
  | 'LOGIN'
  | 'REGISTER';

const VIEW_TO_PATH: Record<ViewMode, string> = {
  CATALOG: '/',
  PRODUCT_DETAIL: '/',
  CHECKOUT: '/',
  ORDERS: '/don-hang',
  WALLET: '/vi',
  MY_LISTINGS: '/tin-cua-toi',
  ADMIN: '/quan-tri',
  LOGIN: '/dang-nhap',
  REGISTER: '/dang-ky',
};

const PROTECTED_VIEWS: ViewMode[] = ['CHECKOUT', 'ORDERS', 'WALLET', 'MY_LISTINGS', 'ADMIN'];

const CATALOG_CATEGORIES = [
  { id: 'all', name: 'Tất cả' },
  { id: 'tech', name: 'Điện tử & Công nghệ' },
  { id: 'furniture', name: 'Nội thất & Bàn ghế' },
  { id: 'kitchen', name: 'Gia dụng & Nhà bếp' },
  { id: 'fashion', name: 'Thời trang & Phụ kiện' },
  { id: 'camera', name: 'Máy ảnh & Sưu tầm' },
] as const;

const PRICE_PRESETS: Array<{ id: string; label: string; min: number | null; max: number | null }> = [
  { id: 'under_2m', label: 'Dưới 2 triệu', min: null, max: 2_000_000 },
  { id: '2m_10m', label: 'Từ 2 - 10 triệu', min: 2_000_000, max: 10_000_000 },
  { id: 'over_10m', label: 'Trên 10 triệu', min: 10_000_000, max: null },
];

function parsePriceParam(raw: string | null): number | null {
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function parseLocation(pathname = window.location.pathname, search = window.location.search) {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  let view: ViewMode = 'CATALOG';
  let productSlugId: string | null = null;

  if (cleanPath === '/don-hang') view = 'ORDERS';
  else if (cleanPath === '/vi') view = 'WALLET';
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
  const selectedConditions = condParam
    ? condParam.split(',').filter(Boolean)
    : [];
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

  return {
    view,
    productSlugId,
    orderId: params.get('orderId') || undefined,
    redirect: params.get('redirect') || undefined,
    isFilterPage: view === 'CATALOG' && (browseFlag || hasFilterParams),
    filters: {
      searchTerm,
      activeCategory,
      selectedLocation,
      selectedConditions,
      minPrice,
      maxPrice,
      sortBy,
    },
  };
}

function buildCatalogQueryString(filters: {
  searchTerm: string;
  activeCategory: string;
  selectedLocation: string;
  selectedConditions: string[];
  minPrice?: number | null;
  maxPrice?: number | null;
  sortBy: 'newest' | 'price_asc' | 'price_desc';
  isFilterPage?: boolean;
}) {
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

export function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(() => Boolean(getAuthToken()));
  const [currentView, setCurrentView] = useState<ViewMode>(() => parseLocation().view);
  const [isFilterPage, setIsFilterPage] = useState<boolean>(() => parseLocation().isFilterPage);
  const [activeProductId, setActiveProductId] = useState<string | null>(() => {
    const parsed = parseLocation();
    return parsed.productSlugId ? extractIdFromSlug(parsed.productSlugId) : null;
  });
  const [checkoutOrderId, setCheckoutOrderId] = useState<string | undefined>(() => parseLocation().orderId);
  const [redirectParam, setRedirectParam] = useState<string | undefined>(() => parseLocation().redirect);
  const [products, setProducts] = useState<Product[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState<boolean>(true);
  const [orders, setOrders] = useState<Order[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawRequests, setWithdrawRequests] = useState<WithdrawRequest[]>([]);
  const [disputeModalOrder, setDisputeModalOrder] = useState<Order | null>(null);
  const [searchTerm, setSearchTerm] = useState(() => parseLocation().filters.searchTerm);
  const [searchInput, setSearchInput] = useState(() => parseLocation().filters.searchTerm);
  const [activeCategory, setActiveCategory] = useState(() => parseLocation().filters.activeCategory);
  const [selectedLocation, setSelectedLocation] = useState(() => parseLocation().filters.selectedLocation);
  const [selectedConditions, setSelectedConditions] = useState<string[]>(() => parseLocation().filters.selectedConditions);
  const [minPrice, setMinPrice] = useState<number | null>(() => parseLocation().filters.minPrice);
  const [maxPrice, setMaxPrice] = useState<number | null>(() => parseLocation().filters.maxPrice);
  const [minPriceInput, setMinPriceInput] = useState<string>(() => {
    const val = parseLocation().filters.minPrice;
    return val !== null ? String(val) : '';
  });
  const [maxPriceInput, setMaxPriceInput] = useState<string>(() => {
    const val = parseLocation().filters.maxPrice;
    return val !== null ? String(val) : '';
  });
  const [sortBy, setSortBy] = useState<'newest' | 'price_asc' | 'price_desc'>(() => parseLocation().filters.sortBy);

  // Modals & Home Hero Carousel
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isCreateListingOpen, setIsCreateListingOpen] = useState(false);
  const [heroSlide, setHeroSlide] = useState(0);

  const currentUserRef = useRef<User | null>(currentUser);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const syncRouteFromLocation = useCallback((overrideUser?: User | null) => {
    const urlObj = new URL(window.location.href);
    const parsed = parseLocation(urlObj.pathname, urlObj.search);
    const activeUser = overrideUser !== undefined ? overrideUser : currentUserRef.current;

    if (PROTECTED_VIEWS.includes(parsed.view) && !getAuthToken() && !activeUser) {
      const loginPath = `/dang-nhap?redirect=${encodeURIComponent(urlObj.pathname + urlObj.search)}`;
      window.history.replaceState(null, '', loginPath);
      setCurrentView('LOGIN');
      setRedirectParam(urlObj.pathname + urlObj.search);
      return;
    }

    if (parsed.view === 'ADMIN' && activeUser && activeUser.role !== 'ADMIN') {
      window.history.replaceState(null, '', '/');
      setCurrentView('CATALOG');
      return;
    }

    setCurrentView(parsed.view);
    setActiveProductId(parsed.productSlugId ? extractIdFromSlug(parsed.productSlugId) : null);
    setCheckoutOrderId(parsed.orderId);
    setRedirectParam(parsed.redirect);

    if (parsed.view === 'CATALOG') {
      setIsFilterPage(parsed.isFilterPage);
      setSearchTerm(parsed.filters.searchTerm);
      setSearchInput(parsed.filters.searchTerm);
      setActiveCategory(parsed.filters.activeCategory);
      setSelectedLocation(parsed.filters.selectedLocation);
      setSelectedConditions(parsed.filters.selectedConditions);
      setMinPrice(parsed.filters.minPrice);
      setMaxPrice(parsed.filters.maxPrice);
      setMinPriceInput(parsed.filters.minPrice !== null ? String(parsed.filters.minPrice) : '');
      setMaxPriceInput(parsed.filters.maxPrice !== null ? String(parsed.filters.maxPrice) : '');
      setSortBy(parsed.filters.sortBy);
    }
  }, []);

  const navigateTo = useCallback((path: string, replace = false, overrideUser?: User | null) => {
    const currentFull = window.location.pathname + window.location.search;
    if (currentFull !== path) {
      window.history[replace ? 'replaceState' : 'pushState'](null, '', path);
    }
    syncRouteFromLocation(overrideUser);
  }, [syncRouteFromLocation]);

  const navigateView = (view: ViewMode, replace = false) => {
    if (view === 'CATALOG') {
      const qs = buildCatalogQueryString({
        searchTerm,
        activeCategory,
        selectedLocation,
        selectedConditions,
        minPrice,
        maxPrice,
        sortBy,
        isFilterPage,
      });
      navigateTo(qs ? `/?${qs}` : '/', replace);
      return;
    }
    navigateTo(VIEW_TO_PATH[view], replace);
  };

  const loadUserData = useCallback(async () => {
    const token = getAuthToken();
    if (!token) {
      setIsAuthLoading(false);
      return;
    }
    try {
      const [me, userOrders, wds] = await Promise.all([
        apiClient.getMe(),
        apiClient.getOrders(),
        apiClient.getWithdrawals(),
      ]);

      if (me?.user) {
        setCurrentUser(me.user);
        currentUserRef.current = me.user;
        setWalletTransactions(me.transactions || []);
        const parsed = parseLocation();
        if (parsed.view === 'ADMIN' && me.user.role !== 'ADMIN') {
          navigateTo('/', true, me.user);
        }
      }
      if (userOrders) {
        setOrders(userOrders);
      }
      if (wds) {
        setWithdrawRequests(wds);
      }
    } catch {
      setAuthToken(null);
      setCurrentUser(null);
      currentUserRef.current = null;
      const parsed = parseLocation();
      if (PROTECTED_VIEWS.includes(parsed.view)) {
        navigateTo(
          `/dang-nhap?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`,
          true,
          null
        );
      }
    } finally {
      setIsAuthLoading(false);
    }
  }, [navigateTo]);

  // Initial load from real Backend API + focus/popstate routing sync
  useEffect(() => {
    let isMounted = true;

    const refreshTabSession = () => {
      apiClient
        .getProducts({ status: 'all' })
        .then((liveProds) => {
          if (isMounted && liveProds) setProducts(liveProds);
        })
        .catch(() => {})
        .finally(() => {
          if (isMounted) setIsLoadingProducts(false);
        });

      if (getAuthToken()) {
        loadUserData();
      } else {
        setCurrentUser(null);
        currentUserRef.current = null;
        setIsAuthLoading(false);
        const parsed = parseLocation();
        if (PROTECTED_VIEWS.includes(parsed.view)) {
          navigateTo(
            `/dang-nhap?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`,
            true,
            null
          );
        }
      }
    };

    const handlePopState = () => {
      syncRouteFromLocation();
    };

    refreshTabSession();
    window.addEventListener('focus', refreshTabSession);
    window.addEventListener('popstate', handlePopState);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', refreshTabSession);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [loadUserData, navigateTo, syncRouteFromLocation]);

  // Sync catalog filters to URL query params when on '/'
  useEffect(() => {
    if (currentView !== 'CATALOG') {
      return;
    }

    const qs = buildCatalogQueryString({
      searchTerm,
      activeCategory,
      selectedLocation,
      selectedConditions,
      minPrice,
      maxPrice,
      sortBy,
      isFilterPage,
    });
    const target = qs ? `/?${qs}` : '/';
    if (window.location.pathname + window.location.search !== target) {
      window.history.replaceState(null, '', target);
    }
  }, [currentView, searchTerm, activeCategory, selectedLocation, selectedConditions, minPrice, maxPrice, sortBy, isFilterPage]);

  const availableProducts = useMemo(
    () => products.filter((p) => p.status === 'AVAILABLE'),
    [products]
  );

  const likeNewShowcase = useMemo(
    () => availableProducts.filter((p) => (p.condition || 'good') === 'like_new').slice(0, 4),
    [availableProducts]
  );

  const heroSlides = useMemo(() => {
    const techItems = availableProducts.filter((p) => ['tech', 'camera'].includes(p.category || 'tech'));
    const techImgs = (techItems.length >= 2 ? techItems : availableProducts).slice(0, 2);
    const minTechPrice = techItems.length > 0 ? Math.min(...techItems.map((p) => p.price)) : 1_650_000;

    const furnitureItems = availableProducts.filter((p) => (p.category || 'tech') === 'furniture');
    const furnitureImgs = (furnitureItems.length > 0 ? furnitureItems : availableProducts).slice(0, 2);
    const minFurniturePrice = furnitureItems.length > 0 ? Math.min(...furnitureItems.map((p) => p.price)) : 1_200_000;

    return [
      {
        id: 'tech',
        category: 'tech',
        bgClass: 'bg-gradient-to-r from-zinc-900 via-emerald-950 to-teal-900 text-white',
        badgeIcon: 'zap' as const,
        badge: 'DEAL CÔNG NGHỆ LƯỚT',
        badgeClass: 'bg-amber-400 text-emerald-950',
        title: 'Nâng cấp góc máy — Tiết kiệm tới 40%',
        desc: 'Bàn phím cơ, MacBook, Tai nghe, Máy ảnh còn như mới 99%.',
        ctaLabel: 'Khám phá ngay',
        ctaClass: 'bg-amber-400 hover:bg-amber-300 text-emerald-950',
        priceLabel: `Từ ${formatCurrency(minTechPrice)}`,
        images: techImgs,
      },
      {
        id: 'furniture',
        category: 'furniture',
        bgClass: 'bg-gradient-to-r from-amber-900 via-stone-900 to-zinc-800 text-white',
        badgeIcon: 'armchair' as const,
        badge: 'NỘI THẤT & GÓC LÀM VIỆC',
        badgeClass: 'bg-orange-400 text-zinc-950',
        title: 'Dọn phòng đón đồ mới — Sofa & Bàn làm việc giá hời',
        desc: 'Sofa nỉ, bàn ghế làm việc gỗ tự nhiên được kiểm tra 48 giờ.',
        ctaLabel: 'Xem đồ nội thất',
        ctaClass: 'bg-amber-400 hover:bg-amber-300 text-zinc-950',
        priceLabel: `Từ ${formatCurrency(minFurniturePrice)}`,
        images: furnitureImgs,
      },
    ];
  }, [availableProducts]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setHeroSlide((prev) => (prev + 1) % heroSlides.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [heroSlides.length]);

  const activeOrdersCount = useMemo(() => {
    if (!currentUser) return 0;
    return orders.filter(
      (o) =>
        (o.buyerId === currentUser.id || o.sellerId === currentUser.id) &&
        !['COMPLETED', 'CLOSED_REFUNDED', 'CANCELLED', 'EXPIRED'].includes(o.status)
    ).length;
  }, [orders, currentUser]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      // 1. Status: only available on catalog
      if (p.status !== 'AVAILABLE') return false;

      // 2. Search query
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const matches = p.title.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
        if (!matches) return false;
      }

      // 3. Category
      if (activeCategory !== 'all') {
        const prodCat = p.category || 'tech';
        if (prodCat !== activeCategory) return false;
      }

      // 4. Location
      if (selectedLocation !== 'all' && selectedLocation !== '') {
        const targetNorm = removeVietnameseTones(selectedLocation);
        const prodLocNorm = removeVietnameseTones(p.sellerLocation || '');
        if (!prodLocNorm.includes(targetNorm) && !targetNorm.includes(prodLocNorm)) return false;
      }

      // 5. Condition
      if (selectedConditions.length > 0) {
        const prodCond = p.condition || 'good';
        if (!selectedConditions.includes(prodCond)) return false;
      }

      // 6. Price range
      if (minPrice !== null && p.price < minPrice) return false;
      if (maxPrice !== null && p.price > maxPrice) return false;

      return true;
    }).sort((a, b) => {
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'price_desc') return b.price - a.price;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [products, searchTerm, activeCategory, selectedLocation, selectedConditions, minPrice, maxPrice, sortBy]);

  const openProductDetail = (p: Product) => {
    navigateTo(buildProductPath(p));
  };

  const handleBuyProduct = (p: Product) => {
    if (!currentUser) {
      navigateTo(`/dang-nhap?redirect=${encodeURIComponent(`/thanh-toan/${p.id}`)}`);
      return;
    }
    navigateTo(`/thanh-toan/${p.id}`);
  };

  const handleUpdateTrackingCode = async (orderId: string, trackingCode: string) => {
    try {
      await apiClient.shipOrder(orderId, trackingCode);
      const refreshedOrders = await apiClient.getOrders();
      setOrders(refreshedOrders);
      alert('Đã cập nhật mã vận đơn! Đơn hàng đang trên đường giao.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể cập nhật mã vận đơn');
    }
  };

  const handleSyncOrderPayment = async (orderId: string) => {
    try {
      const updated = await apiClient.syncPayment(orderId);
      if (updated) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
        await loadUserData();
        alert('Đã xác nhận thanh toán thành công! GudMarket đang giữ tiền an toàn.');
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể kiểm tra thanh toán');
    }
  };

  const handleMarkDelivered = async (orderId: string, evidenceUrls?: string[]) => {
    try {
      await apiClient.markDelivered(orderId, evidenceUrls);
      const refreshedOrders = await apiClient.getOrders();
      setOrders(refreshedOrders);
      alert('Đã xác nhận kiện hàng phát tới nơi! Bắt đầu đếm ngược 48 giờ kiểm tra hàng.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái');
    }
  };

  const handleConfirmReceived = async (orderId: string) => {
    try {
      await apiClient.confirmDelivery(orderId);
      await loadUserData();
      alert('Đã xác nhận nhận hàng đúng mô tả! Tiền đã được chuyển vào số dư ví của người bán.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể xác nhận nhận hàng');
    }
  };

  const handleOpenDispute = (order: Order) => {
    setDisputeModalOrder(order);
  };

  const handleSubmitDispute = async (orderId: string, reason: string, evidenceUrls: string[]) => {
    try {
      await apiClient.fileDispute(orderId, reason, evidenceUrls);
      const refreshedOrders = await apiClient.getOrders();
      setOrders(refreshedOrders);
      setDisputeModalOrder(null);
      alert('Đã gửi yêu cầu khiếu nại! Tiền của đơn hàng này đang được GudMarket bảo vệ an toàn.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể gửi khiếu nại');
    }
  };

  const handleSubmitReturnTracking = async (orderId: string, returnCode: string) => {
    try {
      await apiClient.submitReturnTracking(orderId, returnCode);
      const refreshedOrders = await apiClient.getOrders();
      setOrders(refreshedOrders);
      alert('Đã cập nhật mã vận đơn gửi trả hàng thành công!');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể cập nhật mã vận đơn trả hàng');
    }
  };

  const handleConfirmReturnReceived = async (orderId: string) => {
    try {
      await apiClient.confirmReturnReceived(orderId);
      await loadUserData();
      alert('Đã xác nhận nhận lại hàng thành công! Hệ thống đã hoàn tiền cho người mua.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể xác nhận nhận hàng trả');
    }
  };

  const handleDisputeReturn = async (orderId: string) => {
    const reason = prompt('Nhập lý do hàng trả bị hư hỏng hoặc tráo đổi:');
    if (!reason?.trim()) return;
    try {
      await apiClient.disputeReturn(orderId, reason.trim());
      const refreshedOrders = await apiClient.getOrders();
      setOrders(refreshedOrders);
      alert('Đã ghi nhận báo cáo hàng trả bị hư hỏng/tráo đổi! Admin GudMarket sẽ trực tiếp kiểm tra và xử lý.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể khiếu nại hàng trả');
    }
  };

  const handleRequestWithdraw = async (
    amount: number,
    bankName: string,
    accountNo: string,
    accountName: string
  ) => {
    try {
      await apiClient.createWithdrawal({ amount, bankName, accountNo, accountName });
      await loadUserData();
      alert('Tạo yêu cầu rút tiền thành công! Admin sẽ duyệt và chuyển khoản cho bạn.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể tạo yêu cầu rút tiền');
    }
  };

  // Admin Operations Handlers
  const handleAdminApproveProduct = async (productId: string) => {
    try {
      await apiClient.updateProductStatus(productId, 'AVAILABLE');
      const refreshed = await apiClient.getProducts({ status: 'all' });
      setProducts(refreshed);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể duyệt sản phẩm');
    }
  };

  const handleAdminRejectProduct = async (productId: string) => {
    try {
      await apiClient.updateProductStatus(productId, 'REJECTED');
      const refreshed = await apiClient.getProducts({ status: 'all' });
      setProducts(refreshed);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể từ chối sản phẩm');
    }
  };

  const handleAdminResolveDispute = async (
    orderId: string,
    decision: 'REFUND_BUYER' | 'PAY_SELLER' | 'REQUIRE_RETURN',
    note: string
  ) => {
    try {
      await apiClient.resolveDispute(orderId, decision, note);
      await loadUserData();
      alert('Đã xử lý phán quyết khiếu nại thành công!');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể giải quyết khiếu nại');
    }
  };

  const handleAdminApproveWithdraw = async (requestId: string) => {
    try {
      await apiClient.processWithdrawal(requestId, 'COMPLETED');
      await loadUserData();
      alert('Đã duyệt yêu cầu rút tiền thành công!');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể duyệt rút tiền');
    }
  };

  const handleAdminRejectWithdraw = async (requestId: string, reason?: string) => {
    try {
      await apiClient.processWithdrawal(requestId, 'REJECTED', reason);
      await loadUserData();
      alert('Đã từ chối yêu cầu rút tiền và hoàn lại số dư.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể từ chối rút tiền');
    }
  };

  const handleCreateProduct = async (data: {
    title: string;
    description: string;
    price: number;
    location: string;
    category: string;
    condition: string;
    imageUrls: string[];
  }) => {
    try {
      const created = await apiClient.createProduct(data);
      setProducts((prev) => [created, ...prev]);
      alert('Đăng bán thành công! Món đồ của bạn đã hiển thị trên GudMarket.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Đăng bán thất bại');
    }
  };

  const handleToggleListingStatus = async (productId: string, newStatus: ProductStatus) => {
    try {
      await apiClient.updateProductStatus(productId, newStatus);
      setProducts((prev) =>
        prev.map((item) => (item.id === productId ? { ...item, status: newStatus } : item))
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể thay đổi trạng thái');
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    setCurrentUser(null);
    currentUserRef.current = null;
    setOrders([]);
    setWalletTransactions([]);
    setWithdrawRequests([]);
    navigateView('CATALOG');
  };

  const hasActiveFilterCriteria =
    searchTerm.trim() !== '' ||
    activeCategory !== 'all' ||
    selectedLocation !== 'all' ||
    selectedConditions.length > 0 ||
    minPrice !== null ||
    maxPrice !== null;

  const isDefaultHome = !isFilterPage && !hasActiveFilterCriteria;
  const hasActiveFilters = hasActiveFilterCriteria || sortBy !== 'newest';

  const clearAllFilterFields = () => {
    setSearchTerm('');
    setSearchInput('');
    setActiveCategory('all');
    setSelectedLocation('all');
    setSelectedConditions([]);
    setMinPrice(null);
    setMaxPrice(null);
    setMinPriceInput('');
    setMaxPriceInput('');
    setSortBy('newest');
  };

  const resetFilters = () => {
    clearAllFilterFields();
  };

  const goHome = () => {
    clearAllFilterFields();
    setIsFilterPage(false);
    navigateTo('/');
  };

  const applyPriceInputs = () => {
    const cleanMin = minPriceInput.replace(/\D/g, '');
    const cleanMax = maxPriceInput.replace(/\D/g, '');
    let nextMin = cleanMin ? Number(cleanMin) : null;
    let nextMax = cleanMax ? Number(cleanMax) : null;
    if (nextMin !== null && nextMax !== null && nextMin > nextMax) {
      [nextMin, nextMax] = [nextMax, nextMin];
    }
    setMinPrice(nextMin);
    setMaxPrice(nextMax);
    setMinPriceInput(nextMin !== null ? String(nextMin) : '');
    setMaxPriceInput(nextMax !== null ? String(nextMax) : '');
  };

  const selectPricePreset = (presetMin: number | null, presetMax: number | null) => {
    if (minPrice === presetMin && maxPrice === presetMax) {
      setMinPrice(null);
      setMaxPrice(null);
      setMinPriceInput('');
      setMaxPriceInput('');
      return;
    }
    setMinPrice(presetMin);
    setMaxPrice(presetMax);
    setMinPriceInput(presetMin !== null ? String(presetMin) : '');
    setMaxPriceInput(presetMax !== null ? String(presetMax) : '');
  };

  const activeCatLabel = CATALOG_CATEGORIES.find((c) => c.id === activeCategory)?.name;
  const activeBreadcrumbLabel = searchTerm.trim()
    ? `Tìm kiếm "${searchTerm.trim()}"`
    : activeCategory !== 'all' && activeCatLabel
    ? activeCatLabel
    : hasActiveFilters
    ? 'Lọc sản phẩm'
    : 'Tất cả sản phẩm';

  const renderProductCard = (p: Product) => {
    const isAvailable = p.status === 'AVAILABLE';
    const isReserved = p.status === 'RESERVED';
    const isSold = p.status === 'SOLD';
    const conditionText = (p.condition || 'good') === 'like_new' ? 'Như mới' : 'Đang dùng tốt';
    const shortDate = new Date(p.createdAt).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
    });

    return (
      <article
        key={p.id}
        className={`group relative bg-white rounded-xl overflow-hidden shadow-sm hover:shadow-md transition-shadow flex flex-col ${
          isReserved
            ? 'ring-2 ring-emerald-500/70'
            : isSold
            ? 'opacity-75'
            : ''
        }`}
      >
        <div className="aspect-square bg-zinc-100 overflow-hidden relative">
          <img
            src={p.imageUrls[0]}
            alt={p.title}
            loading="lazy"
            className={`w-full h-full object-cover ${isSold ? 'grayscale' : ''}`}
          />
          <span className="absolute top-2 left-2 text-[11px] font-medium px-2 py-0.5 rounded bg-black/60 text-white backdrop-blur-sm">
            {conditionText}
          </span>
          {!isAvailable && (
            <span className="absolute top-2 right-2 backdrop-blur-md bg-white/90 text-zinc-900 border border-black/5 text-[11px] font-medium px-2 py-0.5 rounded-full">
              {isReserved ? 'Đang giao dịch' : 'Đã bán'}
            </span>
          )}
        </div>

        <div className="p-2.5 flex flex-col gap-1.5 flex-1">
          <h2 className="text-xs leading-4 min-h-[2rem] h-8 sm:text-sm sm:leading-5 sm:min-h-[2.5rem] sm:h-10 font-medium text-zinc-900 overflow-hidden">
            <button
              type="button"
              onClick={() => openProductDetail(p)}
              className="block w-full text-left line-clamp-2 after:absolute after:inset-0 cursor-pointer"
            >
              {p.title}
            </button>
          </h2>

          <div className="flex flex-wrap items-center justify-between gap-1">
            <p
              className={`text-sm sm:text-base font-bold tabular-nums leading-tight ${
                isSold ? 'line-through text-zinc-400' : 'text-amber-700'
              }`}
            >
              {formatCurrency(p.price)}
            </p>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[10px] font-medium whitespace-nowrap">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" aria-hidden="true" />
              <span>Giữ tiền 48h</span>
            </span>
          </div>

          <div className="mt-auto pt-1 border-t border-zinc-100 flex items-center justify-between gap-1.5 text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1 min-w-0 truncate">
              <svg width="11" height="11" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" className="flex-shrink-0 text-zinc-400" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
              </svg>
              <span className="truncate">{p.sellerName || 'Người bán'}</span>
            </span>
            <span className="flex-shrink-0 truncate max-w-[55%] text-right tabular-nums">
              {p.sellerLocation || 'Toàn quốc'} · {shortDate}
            </span>
          </div>
        </div>
      </article>
    );
  };

  const renderCatalogBody = (gridClassName: string, skeletonCount: number) => {
    if (isLoadingProducts && products.length === 0) {
      return (
        <div
          aria-busy="true"
          aria-label="Đang tải danh sách sản phẩm"
          className={gridClassName}
        >
          {Array.from({ length: skeletonCount }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white rounded-xl border border-zinc-200/80 overflow-hidden animate-pulse"
            >
              <div className="aspect-square bg-zinc-200/70" />
              <div className="p-2.5 space-y-2">
                <div className="h-3.5 bg-zinc-200/80 rounded w-11/12" />
                <div className="h-3.5 bg-zinc-200/70 rounded w-2/3" />
                <div className="h-4 bg-zinc-200/90 rounded w-1/2 mt-1" />
                <div className="h-3 bg-zinc-100 rounded w-full pt-1" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (filteredProducts.length === 0) {
      return (
        <div
          role="status"
          className="bg-white rounded-xl border border-zinc-200/80 py-12 px-4 text-center space-y-3"
        >
          <div className="w-11 h-11 mx-auto rounded-full bg-zinc-100 text-zinc-400 flex items-center justify-center">
            <svg width="20" height="20" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
          </div>
          <h2 className="text-sm font-semibold text-zinc-900">
            {hasActiveFilters
              ? 'Chưa có sản phẩm nào khớp bộ lọc — Xóa bộ lọc để xem tất cả'
              : 'Chưa có sản phẩm nào đang mở bán'}
          </h2>
          <p className="text-xs text-zinc-500 max-w-md mx-auto">
            {hasActiveFilters
              ? 'Thay đổi từ khóa, chọn khu vực khác hoặc xóa bộ lọc hiện tại.'
              : 'Hãy quay lại sau hoặc bấm Đăng tin để rao bán món đồ đầu tiên.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-9 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      );
    }

    return (
      <div id="catalog-listing" className={gridClassName}>
        {filteredProducts.map(renderProductCard)}
      </div>
    );
  };

  const activeHero = heroSlides[heroSlide % heroSlides.length];

  return (
    <div className="min-h-screen flex flex-col font-sans pb-16 bg-[#F4F5F7] text-zinc-900 selection:bg-zinc-900 selection:text-white">
      <AtmosphericBackground />

      {/* 1. HEADER */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-zinc-200/80 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 md:py-0 md:h-[76px] flex flex-wrap md:flex-nowrap items-center justify-between gap-3 md:gap-5">
          <button
            type="button"
            onClick={goHome}
            className="flex items-center gap-2.5 flex-shrink-0 rounded-lg cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl bg-zinc-900 text-white text-sm font-bold inline-flex items-center justify-center tracking-tight">
              GM
            </span>
            <span className="text-lg sm:text-xl font-bold tracking-tight text-zinc-900">GudMarket</span>
          </button>

          {/* Centered Search Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = searchInput.trim();
              setIsFilterPage(true);
              setSearchTerm(trimmed);
              if (currentView !== 'CATALOG') {
                const qs = buildCatalogQueryString({
                  searchTerm: trimmed,
                  activeCategory,
                  selectedLocation,
                  selectedConditions,
                  minPrice,
                  maxPrice,
                  sortBy,
                  isFilterPage: true,
                });
                navigateTo(qs ? `/?${qs}` : '/');
              }
            }}
            role="search"
            className="order-3 md:order-none w-full md:flex-1 md:max-w-2xl md:mx-auto"
          >
            <label htmlFor="search-input" className="sr-only">Tìm kiếm sản phẩm</label>
            <div className="flex items-center bg-white border-2 border-emerald-600 rounded-xl p-1 pl-3.5 gap-1.5 focus-within:ring-2 focus-within:ring-emerald-600/20">
              <input
                id="search-input"
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Tìm điện thoại, laptop, bàn ghế, máy ảnh…"
                className="flex-1 min-w-0 h-9 sm:h-10 bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setSearchTerm('');
                  }}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="w-6 h-6 rounded text-zinc-400 hover:text-zinc-900 inline-flex items-center justify-center text-xs cursor-pointer flex-shrink-0"
                >
                  ✕
                </button>
              )}
              <span aria-hidden="true" className="h-5 w-px bg-zinc-200 flex-shrink-0" />
              <SearchableLocationSelect
                id="location-filter-header"
                variant="header"
                value={selectedLocation}
                onChange={(loc) => {
                  if (loc !== 'all') setIsFilterPage(true);
                  setSelectedLocation(loc);
                  if (currentView !== 'CATALOG') {
                    const qs = buildCatalogQueryString({
                      searchTerm,
                      activeCategory,
                      selectedLocation: loc,
                      selectedConditions,
                      minPrice,
                      maxPrice,
                      sortBy,
                      isFilterPage: isFilterPage || loc !== 'all',
                    });
                    navigateTo(qs ? `/?${qs}` : '/');
                  }
                }}
                includeAll
                placeholder="Toàn quốc"
              />
              <button
                type="submit"
                aria-label="Tìm kiếm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer flex-shrink-0 inline-flex items-center gap-1.5"
              >
                <svg
                  width="15"
                  height="15"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="2.3"
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
                <span className="hidden sm:inline">Tìm kiếm</span>
              </button>
            </div>
          </form>

          {/* Right Action Group: Primary CTA + Wallet + Account */}
          <nav aria-label="Điều hướng người dùng" className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => (currentUser ? setIsCreateListingOpen(true) : navigateView('LOGIN'))}
              className="h-10 px-3.5 sm:px-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-semibold shadow-2xs transition-colors cursor-pointer"
            >
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" strokeWidth="2.4" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              <span>Đăng tin</span>
            </button>

            {currentUser ? (
              <>
                <button
                  type="button"
                  onClick={() => navigateView('WALLET')}
                  aria-label="Xem ví GudMarket"
                  className={`inline-flex h-10 px-3 items-center gap-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    currentView === 'WALLET'
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'text-zinc-700 bg-zinc-100/90 hover:bg-zinc-200/80 border-zinc-200/80'
                  }`}
                >
                  <span className="hidden lg:inline">Ví:</span>
                  <span className="font-bold tabular-nums">
                    {formatCurrency(currentUser.balance)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateView('ORDERS')}
                  className={`h-10 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    currentView === 'ORDERS' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/80'
                  }`}
                >
                  <span className="hidden sm:inline">Đơn hàng</span>
                  <span className="sm:hidden">Đơn</span>
                  {activeOrdersCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full tabular-nums leading-none ${
                        currentView === 'ORDERS'
                          ? 'bg-white text-zinc-900'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {activeOrdersCount}
                    </span>
                  )}
                </button>

                {/* User Avatar Pill with Dropdown Panel */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                    aria-label="Menu tài khoản"
                    className={`h-10 px-2.5 rounded-lg flex items-center gap-2 transition-colors cursor-pointer border ${
                      currentUser.role === 'ADMIN'
                        ? 'bg-emerald-50 border-emerald-300/90 hover:bg-emerald-100/80 text-emerald-950'
                        : 'border-zinc-200/80 hover:bg-zinc-100 text-zinc-900'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-full text-white text-xs font-bold flex items-center justify-center ${
                        currentUser.role === 'ADMIN' ? 'bg-emerald-700' : 'bg-zinc-900'
                      }`}
                    >
                      {currentUser.fullName
                        ? currentUser.fullName
                            .split(' ')
                            .map((w) => w[0])
                            .slice(-2)
                            .join('')
                            .toUpperCase()
                        : 'U'}
                    </div>
                    <span
                      className={`hidden md:inline text-xs font-semibold max-w-[90px] truncate ${
                        currentUser.role === 'ADMIN' ? 'text-emerald-950' : 'text-zinc-900'
                      }`}
                    >
                      {currentUser.fullName.split(' ').slice(-1)[0]}
                    </span>
                    <svg
                      width="12"
                      height="12"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2.5"
                      stroke="currentColor"
                      className={currentUser.role === 'ADMIN' ? 'text-emerald-700' : 'text-zinc-400'}
                      aria-hidden="true"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                    </svg>
                  </button>

                  <UserMenuDropdown
                    user={currentUser}
                    isOpen={isUserMenuOpen}
                    onClose={() => setIsUserMenuOpen(false)}
                    onLogout={handleLogout}
                    onOpenAccount={() => navigateView('WALLET')}
                    onOpenMyOrders={() => navigateView('ORDERS')}
                    onOpenMyListings={() => navigateView('MY_LISTINGS')}
                    onOpenAdmin={() => navigateView('ADMIN')}
                  />
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => navigateView('LOGIN')}
                className="h-10 px-4 text-xs sm:text-sm font-semibold text-zinc-900 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors cursor-pointer"
              >
                Đăng nhập
              </button>
            )}
          </nav>
        </div>
      </header>

      {/* 3. MAIN BODY */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 flex-1 w-full">
        {PROTECTED_VIEWS.includes(currentView) && isAuthLoading ? (
          <div className="py-16 text-center text-sm text-zinc-500">
            Đang tải dữ liệu tài khoản...
          </div>
        ) : currentView === 'LOGIN' || currentView === 'REGISTER' ? (
          <AuthPage
            mode={currentView}
            redirectUrl={redirectParam}
            onSwitchMode={(newMode) => {
              const target = newMode === 'LOGIN' ? '/dang-nhap' : '/dang-ky';
              const suffix = redirectParam ? `?redirect=${encodeURIComponent(redirectParam)}` : '';
              navigateTo(`${target}${suffix}`);
            }}
            onSuccess={(user, redirectTo) => {
              setCurrentUser(user);
              currentUserRef.current = user;
              setIsAuthLoading(false);
              loadUserData();
              navigateTo(redirectTo || '/', true, user);
            }}
            onBackToCatalog={() => navigateView('CATALOG')}
          />
        ) : currentView === 'PRODUCT_DETAIL' && activeProductId ? (
          <ProductDetailView
            key={activeProductId}
            productId={activeProductId}
            initialProduct={products.find((p) => p.id === activeProductId) || null}
            currentUser={currentUser}
            onBack={() => navigateView('CATALOG')}
            onSelectCategory={(cat) => {
              setIsFilterPage(true);
              setActiveCategory(cat);
              const qs = buildCatalogQueryString({
                searchTerm,
                activeCategory: cat,
                selectedLocation,
                selectedConditions,
                minPrice,
                maxPrice,
                sortBy,
                isFilterPage: true,
              });
              navigateTo(qs ? `/?${qs}` : '/');
            }}
            onBuyProduct={handleBuyProduct}
            onOpenMyListings={() => navigateView('MY_LISTINGS')}
          />
        ) : currentView === 'CHECKOUT' && activeProductId && currentUser ? (
          <CheckoutView
            key={`${activeProductId}-${checkoutOrderId || 'new'}`}
            productId={activeProductId}
            orderId={checkoutOrderId}
            initialProduct={products.find((p) => p.id === activeProductId) || null}
            existingOrder={checkoutOrderId ? orders.find((o) => o.id === checkoutOrderId) || null : null}
            currentUser={currentUser}
            onBackToProduct={(prod) => {
              const targetProd = prod || products.find((p) => p.id === activeProductId);
              if (targetProd) navigateTo(buildProductPath(targetProd));
              else navigateView('CATALOG');
            }}
            onOpenOrders={() => navigateView('ORDERS')}
            onBackToMarketplace={() => navigateView('CATALOG')}
            onOrderUpdated={loadUserData}
          />
        ) : currentView === 'MY_LISTINGS' ? (
          <MyListingsView
            listings={products.filter((p) => p.sellerId === currentUser?.id || p.sellerName === currentUser?.fullName)}
            onOpenCreateModal={() => setIsCreateListingOpen(true)}
            onToggleListingStatus={handleToggleListingStatus}
          />
        ) : currentView === 'ORDERS' ? (
          <OrdersView
            orders={orders}
            currentUserId={currentUser?.id || ''}
            onBackToMarketplace={() => navigateView('CATALOG')}
            onUpdateTrackingCode={handleUpdateTrackingCode}
            onConfirmReceived={handleConfirmReceived}
            onRequestDispute={handleOpenDispute}
            onPayOrder={(order) => navigateTo(`/thanh-toan/${order.productId}?orderId=${order.id}`)}
            onSubmitReturnTracking={handleSubmitReturnTracking}
            onConfirmReturnReceived={handleConfirmReturnReceived}
            onDisputeReturn={handleDisputeReturn}
            onMarkDelivered={handleMarkDelivered}
            onSyncPayment={handleSyncOrderPayment}
          />
        ) : currentView === 'WALLET' && currentUser ? (
          <WalletView
            user={currentUser}
            transactions={walletTransactions}
            withdrawRequests={withdrawRequests}
            onBackToMarketplace={() => navigateView('CATALOG')}
            onRequestWithdraw={handleRequestWithdraw}
          />
        ) : currentView === 'ADMIN' ? (
          <AdminDashboardView
            products={products}
            orders={orders}
            withdrawRequests={withdrawRequests}
            onApproveProduct={handleAdminApproveProduct}
            onRejectProduct={handleAdminRejectProduct}
            onResolveDispute={handleAdminResolveDispute}
            onApproveWithdraw={handleAdminApproveWithdraw}
            onRejectWithdraw={handleAdminRejectWithdraw}
            onBackToMarketplace={() => navigateView('CATALOG')}
          />
        ) : (
          <div className="space-y-4">
            {/* Home Storefront Blocks (only when isDefaultHome === true) */}
            {isDefaultHome && (
              <div className="space-y-4">
                {/* Block 1: E-commerce Promotional Hero Banner (2/3 Promo Carousel + 1/3 Escrow & Sell Sub-banners) */}
                <section aria-label="Khuyến mãi và dịch vụ nổi bật" className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
                  {/* Left: Promo Carousel */}
                  <div
                    className={`lg:col-span-2 rounded-2xl p-5 relative overflow-hidden flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm transition-colors ${activeHero.bgClass}`}
                  >
                    <div className="space-y-2.5 min-w-0 z-10 pb-4 sm:pb-3">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide ${activeHero.badgeClass}`}
                      >
                        {activeHero.badgeIcon === 'zap' ? (
                          <Zap className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                        ) : (
                          <Armchair className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                        )}
                        <span>{activeHero.badge}</span>
                      </span>
                      <h2 className="text-xl sm:text-2xl font-bold tracking-tight leading-snug max-w-md">
                        {activeHero.title}
                      </h2>
                      <p className="text-xs sm:text-sm text-white/80 max-w-md leading-relaxed">
                        {activeHero.desc}
                      </p>
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setIsFilterPage(true);
                            setActiveCategory(activeHero.category);
                          }}
                          className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-colors cursor-pointer ${activeHero.ctaClass}`}
                        >
                          {activeHero.ctaLabel}
                        </button>
                      </div>
                    </div>

                    {/* Right Product Collage */}
                    <div className="relative flex items-center justify-center flex-shrink-0 self-center sm:self-auto pr-1 z-10">
                      {activeHero.images.length > 0 ? (
                        activeHero.images.map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => openProductDetail(item)}
                            title={item.title}
                            className={`relative rounded-xl shadow-2xl border-2 border-white/20 overflow-hidden bg-zinc-800 cursor-pointer flex-shrink-0 ${
                              idx === 0
                                ? '-rotate-6 z-10 w-28 h-28 sm:w-36 sm:h-36'
                                : 'rotate-3 -ml-10 sm:-ml-12 z-20 w-28 h-28 sm:w-36 sm:h-36'
                            }`}
                          >
                            <img
                              src={item.imageUrls[0]}
                              alt={item.title}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        ))
                      ) : (
                        <div className="w-32 h-32 sm:w-36 sm:h-36 rounded-xl border-2 border-white/20 bg-white/10" />
                      )}
                      <span className="absolute -bottom-2 right-0 z-30 bg-white text-zinc-900 font-bold text-[11px] sm:text-xs px-2.5 py-1 rounded-full shadow-lg tabular-nums">
                        {activeHero.priceLabel}
                      </span>
                    </div>

                    {/* Carousel Dots */}
                    <div
                      role="tablist"
                      aria-label="Chọn slide quảng cáo"
                      className="absolute bottom-3 left-5 sm:left-6 flex items-center gap-1.5 z-20"
                    >
                      {heroSlides.map((s, idx) => {
                        const isActive = idx === heroSlide % heroSlides.length;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-label={`Slide ${idx + 1}: ${s.title}`}
                            onClick={() => setHeroSlide(idx)}
                            className={`h-2 rounded-full transition-all cursor-pointer ${
                              isActive ? 'w-6 bg-amber-400' : 'w-2 bg-white/40 hover:bg-white/70'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Right: 2 Stacked Sub-Banners */}
                  <div className="lg:col-span-1 flex flex-col gap-3.5 h-full">
                    {/* Top: Escrow 48h Protection */}
                    <div className="bg-gradient-to-r from-emerald-50 to-teal-100/70 border border-emerald-200 rounded-2xl p-3.5 sm:p-4 flex-1 flex items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/95 text-emerald-800 border border-emerald-200/80 shadow-2xs text-[10px] font-bold tracking-wide">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" aria-hidden="true" />
                          <span>AN TÂM MUA SẮM</span>
                        </span>
                        <h3 className="text-sm sm:text-base font-bold text-emerald-950 leading-snug">
                          Giữ tiền hộ 48 giờ
                        </h3>
                        <p className="text-xs text-emerald-900/80 leading-snug">
                          Nhận hàng kiểm tra đúng mô tả mới giải ngân cho người bán.
                        </p>
                      </div>
                      <span className="w-11 h-11 rounded-xl bg-white/80 text-emerald-600 flex items-center justify-center flex-shrink-0 shadow-2xs">
                        <ShieldCheck className="w-5 h-5 text-emerald-600" aria-hidden="true" />
                      </span>
                    </div>

                    {/* Bottom: Invite to Sell */}
                    <button
                      type="button"
                      onClick={() => (currentUser ? setIsCreateListingOpen(true) : navigateView('LOGIN'))}
                      className="w-full text-left bg-gradient-to-r from-amber-50 to-orange-100/70 border border-amber-200 rounded-2xl p-3.5 sm:p-4 flex-1 flex items-center justify-between gap-3 cursor-pointer hover:shadow-sm transition-shadow"
                    >
                      <div className="space-y-1 min-w-0">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-orange-600 text-white text-[10px] font-bold tracking-wide">
                          <Wallet className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                          <span>BÁN ĐỒ NHANH</span>
                        </span>
                        <h3 className="text-sm sm:text-base font-bold text-zinc-900 leading-snug">
                          Dọn nhà thanh lý đồ cũ?
                        </h3>
                        <span className="inline-block text-xs font-semibold text-orange-700">
                          Đăng tin miễn phí ngay →
                        </span>
                      </div>
                      <span className="w-11 h-11 rounded-xl bg-white/80 text-orange-600 flex items-center justify-center flex-shrink-0 shadow-2xs">
                        <Plus className="w-5 h-5" aria-hidden="true" />
                      </span>
                    </button>
                  </div>
                </section>

                {/* Block 2: Explore by Category Strip (5 main categories) */}
                <section aria-label="Khám phá theo danh mục">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    {[
                      {
                        id: 'tech',
                        name: 'Điện tử & Công nghệ',
                        iconBgClass: 'bg-blue-50 text-blue-600',
                        iconPath:
                          'M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25',
                      },
                      {
                        id: 'furniture',
                        name: 'Nội thất & Bàn ghế',
                        iconBgClass: 'bg-amber-50 text-amber-600',
                        iconPath:
                          'M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z',
                      },
                      {
                        id: 'kitchen',
                        name: 'Gia dụng & Nhà bếp',
                        iconBgClass: 'bg-orange-50 text-orange-600',
                        iconPath:
                          'M15.362 5.214A8.252 8.252 0 0112 21 8.25 8.25 0 016.038 7.048 8.287 8.287 0 009 9.6a8.983 8.983 0 013.361-6.867 8.21 8.21 0 003 2.48z',
                      },
                      {
                        id: 'fashion',
                        name: 'Thời trang & Phụ kiện',
                        iconBgClass: 'bg-rose-50 text-rose-600',
                        iconPath:
                          'M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z',
                      },
                      {
                        id: 'camera',
                        name: 'Máy ảnh & Sưu tầm',
                        iconBgClass: 'bg-purple-50 text-purple-600',
                        iconPath:
                          'M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z',
                      },
                    ].map((cat) => {
                      const count = availableProducts.filter((p) => (p.category || 'tech') === cat.id).length;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            setIsFilterPage(true);
                            setActiveCategory(cat.id);
                          }}
                          className="bg-white shadow-sm hover:shadow-md transition-shadow border-0 rounded-xl p-3 text-left flex items-center gap-3 cursor-pointer"
                        >
                          <span className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${cat.iconBgClass}`}>
                            <svg width="18" height="18" fill="none" viewBox="0 0 24 24" strokeWidth="1.9" stroke="currentColor" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" d={cat.iconPath} />
                            </svg>
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold text-zinc-900 truncate">{cat.name}</span>
                            <span className="block text-[11px] text-zinc-500 tabular-nums">{count} sản phẩm</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {isDefaultHome ? (
              <div className="space-y-6">
                {/* Section 1: Like-New Showcase */}
                {!isLoadingProducts && likeNewShowcase.length > 0 && (
                  <section
                    aria-label="Săn đồ như mới, giao dịch đảm bảo"
                    className="bg-gradient-to-r from-amber-50/80 to-orange-50/50 border border-amber-200/60 rounded-2xl p-5 space-y-3.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-orange-600 text-white text-[11px] font-bold tracking-wide flex-shrink-0">
                          <Flame className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                          <span>CHỌN LỌC</span>
                        </span>
                        <h2 className="text-base sm:text-lg font-bold text-zinc-900 tracking-tight">
                          Săn đồ như mới · Giao dịch đảm bảo
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsFilterPage(true);
                          setSelectedConditions(['like_new']);
                        }}
                        className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 transition-colors cursor-pointer flex-shrink-0"
                      >
                        Xem tất cả →
                      </button>
                    </div>
                    <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-4">
                      {likeNewShowcase.map(renderProductCard)}
                    </div>
                  </section>
                )}

                {/* Section 2: Recent Listings Full-Width 5-Col Grid + Horizontal Quick Filter */}
                <section aria-label="Tin mới đăng gần đây" className="space-y-3.5">
                  <div className="pb-3 border-b border-zinc-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-baseline gap-2.5">
                      <h1 className="text-lg sm:text-xl font-bold text-zinc-900 tracking-tight">
                        Tin mới đăng gần đây
                      </h1>
                      <span className="text-xs text-zinc-500 tabular-nums">
                        {filteredProducts.length} sản phẩm
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-zinc-500 font-medium hidden sm:inline">Lọc nhanh:</span>
                      <div className="w-40 sm:w-44">
                        <SearchableLocationSelect
                          id="location-filter-home"
                          value={selectedLocation}
                          onChange={(loc) => {
                            if (loc !== 'all') setIsFilterPage(true);
                            setSelectedLocation(loc);
                          }}
                          includeAll
                          placeholder="Toàn quốc"
                        />
                      </div>

                      <div role="group" aria-label="Lọc nhanh tình trạng" className="flex items-center gap-1.5 flex-wrap">
                        {[
                          { id: 'all', label: 'Tất cả', active: selectedConditions.length === 0, onClick: () => setSelectedConditions([]) },
                          { id: 'like_new', label: 'Còn như mới', active: selectedConditions.length === 1 && selectedConditions[0] === 'like_new', onClick: () => { setIsFilterPage(true); setSelectedConditions(['like_new']); } },
                          { id: 'good', label: 'Đang dùng tốt', active: selectedConditions.length === 1 && selectedConditions[0] === 'good', onClick: () => { setIsFilterPage(true); setSelectedConditions(['good']); } },
                        ].map((pill) => (
                          <button
                            key={pill.id}
                            type="button"
                            aria-pressed={pill.active}
                            onClick={pill.onClick}
                            className={`h-9 px-3 rounded-lg font-medium transition-colors cursor-pointer ${
                              pill.active
                                ? 'bg-zinc-900 text-white'
                                : 'bg-white border border-zinc-200/90 hover:border-zinc-300 text-zinc-700'
                            }`}
                          >
                            {pill.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5 ml-auto lg:ml-1">
                        <label htmlFor="sort-by" className="text-zinc-500 font-medium hidden sm:inline">
                          Sắp xếp theo:
                        </label>
                        <select
                          id="sort-by"
                          value={sortBy}
                          onChange={(e) => setSortBy(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
                          className="h-9 bg-white border border-zinc-200/90 hover:border-zinc-300 rounded-lg px-2.5 text-xs font-medium text-zinc-800 cursor-pointer transition-colors"
                        >
                          <option value="newest">Mới đăng gần nhất</option>
                          <option value="price_asc">Giá thấp đến cao</option>
                          <option value="price_desc">Giá cao đến thấp</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {renderCatalogBody('grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4', 10)}
                </section>
              </div>
            ) : (
              <>
            {/* Mobile Compact Filter Bar (< md) to avoid pushing product grid below the fold */}
            <section aria-label="Bộ lọc nhanh trên di động" className="md:hidden space-y-2">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {CATALOG_CATEGORIES.map((cat) => {
                  const active = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveCategory(cat.id)}
                      className={`h-8 px-3 rounded-full text-xs font-medium flex-shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-emerald-700 text-white'
                          : 'bg-white border border-zinc-200/80 text-zinc-700'
                      }`}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <SearchableLocationSelect
                    id="location-filter-mobile"
                    value={selectedLocation}
                    onChange={setSelectedLocation}
                    includeAll
                    placeholder="Toàn quốc"
                  />
                </div>
                <select
                  aria-label="Sắp xếp sản phẩm"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
                  className="h-9 bg-white border border-zinc-200/90 rounded-lg px-2 text-xs font-medium text-zinc-800 cursor-pointer"
                >
                  <option value="newest">Mới nhất</option>
                  <option value="price_asc">Giá tăng</option>
                  <option value="price_desc">Giá giảm</option>
                </select>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="h-9 px-2.5 rounded-lg bg-zinc-100 text-zinc-700 hover:bg-zinc-200 text-xs font-semibold flex-shrink-0 cursor-pointer"
                  >
                    Đặt lại
                  </button>
                )}
              </div>
            </section>

            {/* Desktop 2-Column E-Commerce Layout (Left Filter Sidebar + Right Product Grid) */}
            <div className="grid grid-cols-1 md:grid-cols-[210px_minmax(0,1fr)] lg:grid-cols-[235px_minmax(0,1fr)] gap-5 lg:gap-6 items-start">
              {/* LEFT SIDEBAR FILTER (Desktop >= md, fixed in place while scrolling) */}
              <div className="hidden md:block">
                <aside
                  aria-label="Bộ lọc sản phẩm"
                  className="md:fixed md:top-24 md:w-[210px] lg:w-[235px] bg-white p-3.5 rounded-xl shadow-sm space-y-3 text-xs z-20"
                >
                {/* Categories */}
                <div>
                  <h2 className="text-xs font-bold text-zinc-900 mb-1.5">Danh mục liên quan</h2>
                  <ul className="space-y-0.5">
                    {CATALOG_CATEGORIES.map((cat) => {
                      const active = activeCategory === cat.id;
                      const count =
                        cat.id === 'all'
                          ? availableProducts.length
                          : availableProducts.filter((p) => (p.category || 'tech') === cat.id).length;
                      return (
                        <li key={cat.id}>
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => setActiveCategory(cat.id)}
                            className={`w-full py-0.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              active
                                ? 'text-emerald-700 font-semibold'
                                : 'text-zinc-600 hover:text-zinc-900'
                            }`}
                          >
                            <span className="truncate">{cat.name}</span>
                            <span className="text-[11px] text-zinc-400 tabular-nums">{count}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {/* Location */}
                <div className="pt-2.5 border-t border-zinc-100 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="location-filter" className="text-xs font-bold text-zinc-900">
                      Khu vực
                    </label>
                    {selectedLocation !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setSelectedLocation('all')}
                        className="text-[11px] text-emerald-700 hover:underline cursor-pointer"
                      >
                        Tất cả
                      </button>
                    )}
                  </div>
                  <SearchableLocationSelect
                    id="location-filter"
                    value={selectedLocation}
                    onChange={setSelectedLocation}
                    includeAll
                    placeholder="Toàn quốc"
                  />
                </div>

                {/* Price Range */}
                <fieldset className="pt-2.5 border-t border-zinc-100 space-y-2">
                  <legend className="text-xs font-bold text-zinc-900">Khoảng giá</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {PRICE_PRESETS.map((preset) => {
                      const active = minPrice === preset.min && maxPrice === preset.max;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => selectPricePreset(preset.min, preset.max)}
                          className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200'
                              : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 border border-transparent'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Giá tối thiểu"
                      value={minPriceInput}
                      onChange={(e) => setMinPriceInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyPriceInputs();
                        }
                      }}
                      placeholder="Từ ₫"
                      className="w-full min-w-0 h-7 px-2 rounded-md border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-emerald-600 tabular-nums"
                    />
                    <span className="text-zinc-400 flex-shrink-0">-</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Giá tối đa"
                      value={maxPriceInput}
                      onChange={(e) => setMaxPriceInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyPriceInputs();
                        }
                      }}
                      placeholder="Đến ₫"
                      className="w-full min-w-0 h-7 px-2 rounded-md border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-emerald-600 tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={applyPriceInputs}
                    className="w-full h-7 px-3 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Áp dụng
                  </button>
                </fieldset>

                {/* Condition */}
                <fieldset className="pt-2.5 border-t border-zinc-100 space-y-1.5">
                  <legend className="text-xs font-bold text-zinc-900">Tình trạng</legend>
                  <div className="space-y-1">
                    {[
                      { id: 'like_new', label: 'Còn như mới (95–99%)' },
                      { id: 'good', label: 'Đang dùng tốt' },
                    ].map((cond) => {
                      const checked = selectedConditions.includes(cond.id);
                      return (
                        <label
                          key={cond.id}
                          className="flex items-center gap-2 text-xs text-zinc-700 hover:text-zinc-900 cursor-pointer select-none"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedConditions((prev) => [...prev, cond.id]);
                              } else {
                                setSelectedConditions((prev) => prev.filter((c) => c !== cond.id));
                              }
                            }}
                            className="w-3.5 h-3.5 rounded border-zinc-300 accent-emerald-700"
                          />
                          <span>{cond.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="pt-2.5 border-t border-zinc-100">
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="w-full h-8 px-3 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Đặt lại bộ lọc
                  </button>
                </div>
              </aside>
              </div>

              {/* RIGHT MAIN RESULTS & PRODUCT GRID */}
              <div className="min-w-0 space-y-3.5">
                {/* Breadcrumb + Results Header + Sort Bar */}
                <div className="pb-3 border-b border-zinc-200/80 flex flex-wrap items-end justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-zinc-500">
                      <button
                        type="button"
                        onClick={goHome}
                        className="hover:text-zinc-900 font-medium transition-colors cursor-pointer"
                      >
                        Trang chủ
                      </button>
                      <span aria-hidden="true">/</span>
                      <span className="text-zinc-800 font-medium truncate">{activeBreadcrumbLabel}</span>
                    </nav>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span className="tabular-nums">
                        Tìm thấy <strong className="font-semibold text-zinc-800">{filteredProducts.length}</strong> sản phẩm
                      </span>
                      {hasActiveFilters && (
                        <>
                          {selectedLocation !== 'all' && (
                            <span className="px-2 py-0.5 rounded bg-white text-zinc-700 shadow-2xs text-[11px] font-medium">
                              {selectedLocation}
                            </span>
                          )}
                          {(minPrice !== null || maxPrice !== null) && (
                            <span className="px-2 py-0.5 rounded bg-white text-zinc-700 shadow-2xs text-[11px] font-medium tabular-nums">
                              {minPrice !== null ? formatCurrency(minPrice) : '0 ₫'} –{' '}
                              {maxPrice !== null ? formatCurrency(maxPrice) : 'Trở lên'}
                            </span>
                          )}
                          {selectedConditions.map((condId) => (
                            <span key={condId} className="px-2 py-0.5 rounded bg-white text-zinc-700 shadow-2xs text-[11px] font-medium">
                              {condId === 'like_new' ? 'Như mới' : 'Dùng tốt'}
                            </span>
                          ))}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="hidden md:flex items-center gap-2 text-xs flex-shrink-0">
                    <label htmlFor="sort-by" className="text-zinc-500 font-medium">
                      Sắp xếp theo:
                    </label>
                    <select
                      id="sort-by"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
                      className="h-9 bg-white border border-zinc-200/90 hover:border-zinc-300 rounded-lg px-2.5 text-xs font-medium text-zinc-800 cursor-pointer transition-colors"
                    >
                      <option value="newest">Mới đăng gần nhất</option>
                      <option value="price_asc">Giá thấp đến cao</option>
                      <option value="price_desc">Giá cao đến thấp</option>
                    </select>
                  </div>
                </div>

                {renderCatalogBody('grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4', 8)}
              </div>
            </div>
              </>
            )}
          </div>
        )}
      </main>

      {/* Create Listing Modal */}
      <CreateListingModal
        isOpen={isCreateListingOpen}
        onClose={() => setIsCreateListingOpen(false)}
        onSubmit={handleCreateProduct}
      />

      {/* Dispute / Refund Request Modal */}
      <DisputeModal
        order={disputeModalOrder}
        isOpen={!!disputeModalOrder}
        onClose={() => setDisputeModalOrder(null)}
        onSubmitDispute={handleSubmitDispute}
      />

      {/* 5. FOOTER */}
      <footer className="relative z-30 mt-16 border-t border-zinc-200/80 bg-white py-6 text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <p>© 2026 GudMarket — Mua bán đồ cũ với thanh toán giữ hộ 48 giờ.</p>
        </div>
      </footer>
    </div>
  );
}

export default App;
