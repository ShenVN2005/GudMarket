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
        .catch(() => {});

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
      alert('Đăng bán thành công! Món đồ của bạn đã hiển thị trên chợ.');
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

  return (
    <div className="min-h-screen flex flex-col font-sans pb-16 text-zinc-900 selection:bg-zinc-900 selection:text-white">
      <AtmosphericBackground />

      {/* 1. TOP BAR */}
      <div className="bg-zinc-100/70 border-b border-zinc-200/80 text-xs text-zinc-600">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-8 flex items-center justify-between gap-4">
          <p className="flex items-center gap-2 font-medium truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">
              GudMarket giữ tiền hộ bạn: Sau khi nhận hàng, bạn có 48 giờ để kiểm tra trước khi tiền chuyển cho người bán
            </span>
          </p>
          <div className="hidden sm:flex items-center gap-5 text-zinc-500 font-medium flex-shrink-0">
            <a href="#quy-dinh" className="hover:text-zinc-900 transition-colors">Cách thức giữ tiền</a>
            <a href="#chinh-sach-48h" className="hover:text-zinc-900 transition-colors">Chính sách 48h kiểm hàng</a>
          </div>
        </div>
      </div>

      {/* 2. HEADER */}
      <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-md border-b border-zinc-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 sm:py-0 sm:h-16 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-6">
          <button
            type="button"
            onClick={() => navigateView('CATALOG')}
            className="flex items-center gap-2.5 flex-shrink-0 rounded-lg cursor-pointer"
          >
            <span className="w-7 h-7 rounded-lg bg-zinc-900 text-white text-xs font-bold inline-flex items-center justify-center tracking-tight">
              GM
            </span>
            <span className="text-lg font-bold tracking-tight text-zinc-900">GudMarket</span>
            <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full bg-zinc-100 text-[11px] font-medium text-zinc-600">
              Chợ đồ cũ an toàn
            </span>
          </button>

          {/* Search Bar */}
          <form
            onSubmit={(e) => e.preventDefault()}
            role="search"
            className="order-3 sm:order-none w-full sm:w-auto sm:flex-1 max-w-md"
          >
            <label htmlFor="search-input" className="sr-only">Tìm kiếm sản phẩm</label>
            <div className="relative">
              <input
                id="search-input"
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm điện thoại, bàn ghế, đồ gia dụng, máy ảnh…"
                className="w-full h-10 bg-zinc-100/80 border border-transparent focus:bg-white focus:border-zinc-300 rounded-full pl-10 pr-4 text-sm text-zinc-900 placeholder:text-zinc-400 transition-colors focus:outline-none"
              />
              <svg
                width="16"
                height="16"
                className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 pointer-events-none"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
            </div>
          </form>

          {/* User Nav */}
          <nav aria-label="Điều hướng người dùng" className="flex items-center gap-1.5 sm:gap-2.5 flex-shrink-0">
            {currentUser ? (
              <>
                <button
                  type="button"
                  onClick={() => navigateView('WALLET')}
                  aria-label="Xem ví GudMarket"
                  className={`inline-flex h-9 px-3 items-center gap-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    currentView === 'WALLET'
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'text-zinc-700 bg-zinc-100/90 hover:bg-zinc-200/80 border-zinc-200/80'
                  }`}
                >
                  <span className="hidden md:inline">Số dư ví:</span>
                  <span className="font-bold tabular-nums">
                    {formatCurrency(currentUser.balance)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateView('ORDERS')}
                  className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                    currentView === 'ORDERS' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/80'
                  }`}
                >
                  <span>Đơn hàng</span>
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
                    className={`h-9 px-2.5 rounded-xl flex items-center gap-2 transition-colors cursor-pointer border ${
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
                      className={`hidden sm:inline text-sm font-semibold max-w-[100px] truncate ${
                        currentUser.role === 'ADMIN' ? 'text-emerald-950' : 'text-zinc-900'
                      }`}
                    >
                      {currentUser.fullName.split(' ').slice(-1)[0]}
                    </span>
                    <svg
                      width="13"
                      height="13"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2.5"
                      stroke="currentColor"
                      className={currentUser.role === 'ADMIN' ? 'text-emerald-700' : 'text-zinc-400'}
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
                className="h-9 px-4 text-xs font-medium text-zinc-900 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors cursor-pointer"
              >
                Đăng nhập / Đăng ký
              </button>
            )}
          </nav>
        </div>
      </header>

      {/* 3. MAIN BODY */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex-1 w-full">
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
          <div className="space-y-6">
            {/* Hero Section (hidden when searching) */}
            {searchTerm.trim() === '' && (
              <section className="rounded-2xl bg-zinc-900 text-white p-6 sm:p-8 border border-zinc-800 shadow-sm grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <div className="lg:col-span-7 space-y-4">
                  <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                    An toàn C2C · Giữ tiền hộ 48 giờ
                  </span>
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight text-balance">
                    Mua bán đồ cũ an tâm, kiểm hàng 48h mới trả tiền.
                  </h1>
                  <p className="text-sm text-zinc-300 leading-relaxed max-w-xl">
                    GudMarket giữ hộ 100% tiền thanh toán trên sàn. Bạn nhận hàng, kiểm tra thực tế trong 48 giờ — đúng mô tả mới chuyển tiền cho người bán, sai mô tả hoàn tiền 100%.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => document.getElementById('catalog-listing')?.scrollIntoView({ behavior: 'smooth' })}
                      className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors cursor-pointer"
                    >
                      Khám phá tin đăng
                    </button>
                    <button
                      type="button"
                      onClick={() => (currentUser ? setIsCreateListingOpen(true) : navigateView('LOGIN'))}
                      className="h-10 px-5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white border border-zinc-700 text-sm font-semibold transition-colors cursor-pointer"
                    >
                      + Đăng bán đồ cũ
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-2.5">
                  {[
                    {
                      step: '1. Chuyển tiền vào sàn giữ hộ',
                      desc: 'Thanh toán qua VietQR hoặc số dư ví, tiền được khóa an toàn.',
                    },
                    {
                      step: '2. Nhận & kiểm tra hàng 48h',
                      desc: 'Thoải mái kiểm tra ngoại hình, chức năng món đồ tại nhà.',
                    },
                    {
                      step: '3. Đúng mô tả mới giải ngân',
                      desc: 'Xác nhận hài lòng mới chuyển tiền; sai mô tả hoàn tiền 100%.',
                    },
                  ].map((item) => (
                    <div
                      key={item.step}
                      className="bg-zinc-800/80 border border-zinc-700/80 rounded-xl p-3.5 space-y-0.5"
                    >
                      <p className="text-xs font-semibold text-emerald-300">{item.step}</p>
                      <p className="text-xs text-zinc-300">{item.desc}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Quick Category Strip */}
            <section aria-label="Danh mục nhanh">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {[
                  {
                    id: 'tech',
                    name: 'Đồ điện tử & Công nghệ',
                    iconPath: 'M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25',
                  },
                  {
                    id: 'furniture',
                    name: 'Nội thất & Bàn ghế',
                    iconPath: 'M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z',
                  },
                  {
                    id: 'kitchen',
                    name: 'Đồ gia dụng & Nhà bếp',
                    iconPath: 'M15.362 5.214A8.252 8.252 0 0112 21 8.25 8.25 0 016.038 7.048 8.287 8.287 0 009 9.6a8.983 8.983 0 013.361-6.867 8.21 8.21 0 003 2.48z',
                  },
                  {
                    id: 'fashion',
                    name: 'Thời trang & Phụ kiện',
                    iconPath: 'M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z',
                  },
                  {
                    id: 'camera',
                    name: 'Máy ảnh & Sưu tầm',
                    iconPath: 'M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z',
                  },
                ].map((cat) => {
                  const active = activeCategory === cat.id;
                  const count = availableProducts.filter((p) => (p.category || 'tech') === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategory(active ? 'all' : cat.id)}
                      className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                        active
                          ? 'bg-zinc-900 text-white border-zinc-900 shadow-xs'
                          : 'bg-white hover:bg-zinc-50 text-zinc-800 border-zinc-200/80'
                      }`}
                    >
                      <span
                        className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                          active ? 'bg-zinc-800 text-emerald-300' : 'bg-zinc-100 text-zinc-600'
                        }`}
                      >
                        <svg width="18" height="18" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" d={cat.iconPath} />
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold truncate">{cat.name}</span>
                        <span className={`block text-[11px] tabular-nums ${active ? 'text-zinc-300' : 'text-zinc-500'}`}>
                          {count} tin đăng
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <div id="catalog-listing" className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
            {/* FILTER SIDEBAR */}
            <aside aria-label="Bộ lọc sản phẩm" className="order-2 lg:order-1 lg:col-span-3 space-y-6">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-3 mb-2">Danh mục</p>
                <ul className="space-y-0.5">
                  {[
                    { id: 'all', name: 'Tất cả mặt hàng' },
                    { id: 'tech', name: 'Đồ điện tử & Công nghệ' },
                    { id: 'furniture', name: 'Nội thất & Bàn ghế' },
                    { id: 'kitchen', name: 'Đồ gia dụng & Nhà bếp' },
                    { id: 'fashion', name: 'Thời trang & Phụ kiện' },
                    { id: 'camera', name: 'Máy ảnh & Sưu tầm' },
                  ].map((cat) => {
                    const active = activeCategory === cat.id;
                    const count =
                      cat.id === 'all'
                        ? availableProducts.length
                        : availableProducts.filter((p) => (p.category || 'tech') === cat.id).length;
                    return (
                      <li key={cat.id}>
                        <button
                          type="button"
                          onClick={() => setActiveCategory(cat.id)}
                          className={`w-full flex items-center justify-between text-sm rounded-lg px-3 py-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-zinc-900 text-white font-medium'
                              : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/80'
                          }`}
                        >
                          <span>{cat.name}</span>
                          <span className={`text-xs tabular-nums ${active ? 'text-zinc-400' : 'text-zinc-400'}`}>
                            {count}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="pt-5 border-t border-zinc-200/80">
                <div className="flex items-center justify-between mb-2">
                  <label htmlFor="location-filter" className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Khu vực người bán
                  </label>
                  {selectedLocation !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedLocation('all')}
                      className="text-[11px] text-zinc-500 hover:text-zinc-900 cursor-pointer underline"
                    >
                      Bỏ lọc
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

              <div className="pt-5 border-t border-zinc-200/80">
                <fieldset>
                  <legend className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">Tình trạng</legend>
                  <div className="space-y-1.5">
                    <label className="min-h-[32px] flex items-center gap-2.5 text-sm text-zinc-600 hover:text-zinc-900 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={selectedConditions.includes('like_new')}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedConditions((prev) => [...prev, 'like_new']);
                          } else {
                            setSelectedConditions((prev) => prev.filter((c) => c !== 'like_new'));
                          }
                        }}
                        className="w-4 h-4 rounded border-zinc-300"
                      />
                      <span>Còn như mới (95% – 99%)</span>
                    </label>
                    <label className="min-h-[32px] flex items-center gap-2.5 text-sm text-zinc-600 hover:text-zinc-900 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={selectedConditions.includes('good')}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedConditions((prev) => [...prev, 'good']);
                          } else {
                            setSelectedConditions((prev) => prev.filter((c) => c !== 'good'));
                          }
                        }}
                        className="w-4 h-4 rounded border-zinc-300"
                      />
                      <span>Đang dùng tốt, trầy nhẹ</span>
                    </label>
                  </div>
                </fieldset>
              </div>
            </aside>

            {/* PRODUCT LISTING SECTION */}
            <section className="order-1 lg:order-2 lg:col-span-9 space-y-4">
              {/* Single-row Catalog Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <h2 className="text-xl font-semibold text-zinc-900 tracking-tight">Tin đăng mới nhất</h2>
                <div className="flex items-center gap-2 text-xs">
                  <label htmlFor="sort-by" className="text-zinc-500 font-medium">Sắp xếp:</label>
                  <select
                    id="sort-by"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
                    className="h-8 bg-white border border-zinc-200/80 hover:border-zinc-300 rounded-lg px-2.5 text-xs font-medium text-zinc-800 cursor-pointer transition-colors"
                  >
                    <option value="newest">Mới đăng gần nhất</option>
                    <option value="price_asc">Giá thấp đến cao</option>
                    <option value="price_desc">Giá cao đến thấp</option>
                  </select>
                </div>
              </div>

              {/* Product Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5 pt-1">
                {filteredProducts.map((p) => {
                  const isAvailable = p.status === 'AVAILABLE';
                  const isReserved = p.status === 'RESERVED';
                  const isSold = p.status === 'SOLD';

                  return (
                    <article
                      key={p.id}
                      className={`group relative bg-white rounded-xl border overflow-hidden transition-all duration-200 flex flex-col ${
                        isReserved
                          ? 'border-emerald-500/70 shadow-xs'
                          : isSold
                          ? 'border-zinc-200/80 opacity-75'
                          : 'border-zinc-200/80 hover:border-zinc-300 hover:shadow-md'
                      }`}
                    >
                      <div className="aspect-[4/3] bg-zinc-100 overflow-hidden relative">
                        <img
                          src={p.imageUrls[0]}
                          alt={p.title}
                          className={`w-full h-full object-cover transition-transform duration-300 ${
                            isSold ? 'grayscale' : 'group-hover:scale-[1.02]'
                          }`}
                        />
                        {!isAvailable && (
                          <span className="absolute top-2.5 right-2.5 backdrop-blur-md bg-white/90 text-zinc-900 border border-black/5 text-xs font-medium px-2.5 py-1 rounded-full shadow-2xs">
                            {isReserved ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                                Đang giao dịch
                              </span>
                            ) : (
                              'Đã bán'
                            )}
                          </span>
                        )}
                      </div>
                      <div className="p-4 flex-1 flex flex-col justify-between">
                        <div>
                          <h2 className="text-sm font-medium text-zinc-900 line-clamp-1">
                            <button
                              type="button"
                              onClick={() => openProductDetail(p)}
                              className="text-left after:absolute after:inset-0 cursor-pointer"
                            >
                              {p.title}
                            </button>
                          </h2>
                          <p className="text-xs text-zinc-500 mt-1">{p.description}</p>
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-2">
                          <span className={`text-base font-semibold tabular-nums ${isSold ? 'line-through text-zinc-400' : 'text-zinc-900'}`}>
                            {formatCurrency(p.price)}
                          </span>
                          {isAvailable && (
                            <span className="bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[11px] font-medium px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                              <span>Giữ tiền hộ 48h</span>
                            </span>
                          )}
                          {isReserved && (
                            <span className="bg-emerald-600 text-white text-[11px] font-medium px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                              <span>Đang giao dịch</span>
                            </span>
                          )}
                          {isSold && (
                            <span className="bg-zinc-100 text-zinc-600 border border-zinc-200/60 text-[11px] font-medium px-2 py-0.5 rounded-full">
                              Đã bán
                            </span>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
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
      <footer className="mt-16 border-t border-zinc-200/80 bg-white py-8 text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p>© 2026 GudMarket — Chợ mua bán đồ cũ, giữ tiền hộ an toàn 48 giờ.</p>
          <div className="flex gap-6">
            <a href="#dieu-khoan" className="hover:text-zinc-900 transition-colors">Điều khoản giao dịch</a>
            <a href="#quy-dinh-hoan-tien" className="hover:text-zinc-900 transition-colors">Báo lỗi / Yêu cầu hoàn tiền</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
