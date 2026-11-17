import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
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
    : ['like_new', 'good'];

  return {
    view,
    productSlugId,
    orderId: params.get('orderId') || undefined,
    redirect: params.get('redirect') || undefined,
    filters: {
      searchTerm: params.get('q') || '',
      activeCategory: params.get('category') || 'all',
      selectedLocation: params.get('location') || 'all',
      selectedConditions,
      sortBy,
    },
  };
}

function buildCatalogQueryString(filters: {
  searchTerm: string;
  activeCategory: string;
  selectedLocation: string;
  selectedConditions: string[];
  sortBy: 'newest' | 'price_asc' | 'price_desc';
}) {
  const params = new URLSearchParams();
  if (filters.searchTerm.trim()) params.set('q', filters.searchTerm.trim());
  if (filters.activeCategory !== 'all') params.set('category', filters.activeCategory);
  if (filters.selectedLocation !== 'all' && filters.selectedLocation !== '') {
    params.set('location', filters.selectedLocation);
  }
  const isDefaultConditions =
    filters.selectedConditions.length === 2 &&
    filters.selectedConditions.includes('like_new') &&
    filters.selectedConditions.includes('good');
  if (!isDefaultConditions && filters.selectedConditions.length > 0) {
    params.set('condition', filters.selectedConditions.join(','));
  }
  if (filters.sortBy !== 'newest') params.set('sort', filters.sortBy);
  return params.toString();
}

export function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(() => Boolean(getAuthToken()));
  const [currentView, setCurrentView] = useState<ViewMode>(() => parseLocation().view);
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
  const [activeCategory, setActiveCategory] = useState(() => parseLocation().filters.activeCategory);
  const [selectedLocation, setSelectedLocation] = useState(() => parseLocation().filters.selectedLocation);
  const [selectedConditions, setSelectedConditions] = useState<string[]>(() => parseLocation().filters.selectedConditions);
  const [sortBy, setSortBy] = useState<'newest' | 'price_asc' | 'price_desc'>(() => parseLocation().filters.sortBy);

  // Modals
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isCreateListingOpen, setIsCreateListingOpen] = useState(false);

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
      setSearchTerm(parsed.filters.searchTerm);
      setActiveCategory(parsed.filters.activeCategory);
      setSelectedLocation(parsed.filters.selectedLocation);
      setSelectedConditions(parsed.filters.selectedConditions);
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
        sortBy,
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
      sortBy,
    });
    const target = qs ? `/?${qs}` : '/';
    if (window.location.pathname + window.location.search !== target) {
      window.history.replaceState(null, '', target);
    }
  }, [currentView, searchTerm, activeCategory, selectedLocation, selectedConditions, sortBy]);

  const availableProducts = useMemo(
    () => products.filter((p) => p.status === 'AVAILABLE'),
    [products]
  );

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

      return true;
    }).sort((a, b) => {
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'price_desc') return b.price - a.price;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [products, searchTerm, activeCategory, selectedLocation, selectedConditions, sortBy]);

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

  const hasDefaultConditions =
    selectedConditions.length === 2 &&
    selectedConditions.includes('like_new') &&
    selectedConditions.includes('good');
  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    activeCategory !== 'all' ||
    selectedLocation !== 'all' ||
    sortBy !== 'newest' ||
    !hasDefaultConditions;

  const resetFilters = () => {
    setSearchTerm('');
    setActiveCategory('all');
    setSelectedLocation('all');
    setSelectedConditions(['like_new', 'good']);
    setSortBy('newest');
  };

  const activeCatLabel = CATALOG_CATEGORIES.find((c) => c.id === activeCategory)?.name;

  return (
    <div className="min-h-screen flex flex-col font-sans pb-16 text-zinc-900 selection:bg-zinc-900 selection:text-white">
      <AtmosphericBackground />

      {/* 1. TOP BAR */}
      <div className="bg-zinc-100/70 border-b border-zinc-200/80 text-xs text-zinc-600">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-8 flex items-center justify-between gap-4">
          <p className="flex items-center gap-2 font-medium truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">
              Thanh toán qua GudMarket được giữ hộ 48 giờ sau khi nhận hàng trước khi chuyển cho người bán.
            </span>
          </p>
        </div>
      </div>

      {/* 2. HEADER */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-zinc-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 md:py-0 md:h-15 flex flex-wrap md:flex-nowrap items-center justify-between gap-2.5 md:gap-4">
          <button
            type="button"
            onClick={() => navigateView('CATALOG')}
            className="flex items-center gap-2 flex-shrink-0 rounded-lg cursor-pointer"
          >
            <span className="w-7 h-7 rounded-lg bg-zinc-900 text-white text-xs font-bold inline-flex items-center justify-center tracking-tight">
              GM
            </span>
            <span className="text-base sm:text-lg font-bold tracking-tight text-zinc-900">GudMarket</span>
          </button>

          {/* Centered Search Bar */}
          <form
            onSubmit={(e) => e.preventDefault()}
            role="search"
            className="order-3 md:order-none w-full md:flex-1 md:max-w-xl md:mx-auto"
          >
            <label htmlFor="search-input" className="sr-only">Tìm kiếm sản phẩm</label>
            <div className="relative">
              <input
                id="search-input"
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm điện thoại, laptop, bàn ghế, máy ảnh…"
                className="w-full h-9 bg-zinc-100 border border-zinc-200/70 focus:bg-white focus:border-zinc-900 rounded-lg pl-9 pr-8 text-sm text-zinc-900 placeholder:text-zinc-400 transition-colors focus:outline-none"
              />
              <svg
                width="15"
                height="15"
                className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 pointer-events-none"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded text-zinc-400 hover:text-zinc-900 inline-flex items-center justify-center text-xs cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </form>

          {/* Right Action Group: Primary CTA + Wallet + Account */}
          <nav aria-label="Điều hướng người dùng" className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => (currentUser ? setIsCreateListingOpen(true) : navigateView('LOGIN'))}
              className="h-9 px-3 sm:px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-semibold shadow-2xs transition-colors cursor-pointer"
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
                  className={`inline-flex h-9 px-2.5 items-center gap-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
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
                  className={`h-9 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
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
                    className={`h-9 px-2 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border ${
                      currentUser.role === 'ADMIN'
                        ? 'bg-emerald-50 border-emerald-300/90 hover:bg-emerald-100/80 text-emerald-950'
                        : 'border-zinc-200/80 hover:bg-zinc-100 text-zinc-900'
                    }`}
                  >
                    <div
                      className={`w-6 h-6 rounded-full text-white text-xs font-bold flex items-center justify-center ${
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
                className="h-9 px-3.5 text-xs font-semibold text-zinc-900 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors cursor-pointer"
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
              setActiveCategory(cat);
              const qs = buildCatalogQueryString({
                searchTerm,
                activeCategory: cat,
                selectedLocation,
                selectedConditions,
                sortBy,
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
          <div className="space-y-3">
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
                    className="h-9 px-2.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200/80 text-xs font-semibold flex-shrink-0 cursor-pointer"
                  >
                    Xóa bộ lọc
                  </button>
                )}
              </div>
            </section>

            {/* Desktop 2-Column E-Commerce Layout (Left Filter Sidebar + Right Product Grid) */}
            <div className="grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] lg:grid-cols-[220px_minmax(0,1fr)] gap-5 lg:gap-6 items-start">
              {/* LEFT SIDEBAR FILTER (Desktop >= md) */}
              <aside aria-label="Bộ lọc sản phẩm" className="hidden md:block space-y-4 text-xs sticky top-20">
                {/* Categories */}
                <div>
                  <h2 className="text-xs font-bold text-zinc-900 mb-2">Danh mục liên quan</h2>
                  <ul className="space-y-1">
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
                            className={`w-full py-1 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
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
                <div className="pt-3.5 border-t border-zinc-200/80 space-y-2">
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

                {/* Condition */}
                <fieldset className="pt-3.5 border-t border-zinc-200/80 space-y-2">
                  <legend className="text-xs font-bold text-zinc-900">Tình trạng</legend>
                  <div className="space-y-1.5">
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
                              } else if (selectedConditions.length > 1) {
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

                {hasActiveFilters && (
                  <div className="pt-3 border-t border-zinc-200/80">
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="w-full h-8 px-3 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Xóa tất cả bộ lọc
                    </button>
                  </div>
                )}
              </aside>

              {/* RIGHT MAIN RESULTS & PRODUCT GRID */}
              <div className="min-w-0 space-y-3.5">
                {/* Results Header + Sort Bar */}
                <div className="pb-3 border-b border-zinc-200/80 flex flex-wrap items-end justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <h1 className="text-lg sm:text-xl font-bold text-zinc-900 tracking-tight truncate">
                      {searchTerm.trim()
                        ? `Kết quả cho "${searchTerm.trim()}"`
                        : activeCategory !== 'all' && activeCatLabel
                        ? activeCatLabel
                        : 'Tất cả sản phẩm trên GudMarket'}
                    </h1>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span className="tabular-nums">
                        Tìm thấy <strong className="font-semibold text-zinc-800">{filteredProducts.length}</strong> sản phẩm
                      </span>
                      <span className="text-zinc-300" aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
                        Giữ tiền hộ 48h
                      </span>
                      {hasActiveFilters && (
                        <>
                          {selectedLocation !== 'all' && (
                            <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[11px] font-medium">
                              {selectedLocation}
                            </span>
                          )}
                          {!hasDefaultConditions && (
                            <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[11px] font-medium">
                              {selectedConditions.includes('like_new') ? 'Như mới' : 'Dùng tốt'}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 underline cursor-pointer"
                          >
                            Xóa bộ lọc
                          </button>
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

                {/* Product Grid / Skeleton / Empty State */}
                {isLoadingProducts && products.length === 0 ? (
                  <div
                    aria-busy="true"
                    aria-label="Đang tải danh sách sản phẩm"
                    className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3"
                  >
                    {Array.from({ length: 8 }).map((_, idx) => (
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
                ) : filteredProducts.length === 0 ? (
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
                ) : (
                  <div
                    id="catalog-listing"
                    className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3"
                  >
                    {filteredProducts.map((p) => {
                      const isAvailable = p.status === 'AVAILABLE';
                      const isReserved = p.status === 'RESERVED';
                      const isSold = p.status === 'SOLD';
                      const conditionText = p.condition === 'like_new' ? 'Như mới' : 'Dùng tốt';
                      const shortDate = new Date(p.createdAt).toLocaleDateString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                      });

                      return (
                        <article
                          key={p.id}
                          className={`group relative bg-white rounded-xl border overflow-hidden transition-colors flex flex-col ${
                            isReserved
                              ? 'border-emerald-500/70'
                              : isSold
                              ? 'border-zinc-200/80 opacity-75'
                              : 'border-zinc-200/80 hover:border-zinc-300'
                          }`}
                        >
                          <div className="aspect-square bg-zinc-100 overflow-hidden relative">
                            <img
                              src={p.imageUrls[0]}
                              alt={p.title}
                              loading="lazy"
                              className={`w-full h-full object-cover ${isSold ? 'grayscale' : ''}`}
                            />
                            {!isAvailable && (
                              <span className="absolute top-2 right-2 backdrop-blur-md bg-white/90 text-zinc-900 border border-black/5 text-[11px] font-medium px-2 py-0.5 rounded-full">
                                {isReserved ? 'Đang giao dịch' : 'Đã bán'}
                              </span>
                            )}
                          </div>

                          <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                            <div className="space-y-1">
                              <h2 className="text-xs sm:text-[13px] font-medium text-zinc-900 line-clamp-2 leading-snug min-h-[2.4em]">
                                <button
                                  type="button"
                                  onClick={() => openProductDetail(p)}
                                  className="text-left after:absolute after:inset-0 cursor-pointer"
                                >
                                  {p.title}
                                </button>
                              </h2>
                              <p
                                className={`text-sm sm:text-base font-bold tabular-nums ${
                                  isSold ? 'line-through text-zinc-400' : 'text-emerald-700'
                                }`}
                              >
                                {formatCurrency(p.price)}
                              </p>
                            </div>

                            <div className="pt-1 flex items-center justify-between gap-1.5 text-[11px] text-zinc-500">
                              <span className="flex-shrink-0 tabular-nums">
                                {conditionText} · {shortDate}
                              </span>
                              <span className="truncate text-right">{p.sellerLocation || 'Toàn quốc'}</span>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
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
      <footer className="mt-16 border-t border-zinc-200/80 bg-white py-6 text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <p>© 2026 GudMarket — Mua bán đồ cũ với thanh toán giữ hộ 48 giờ.</p>
        </div>
      </footer>
    </div>
  );
}

export default App;
