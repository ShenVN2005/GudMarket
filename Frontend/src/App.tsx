import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { Product, Order, User, ProductStatus, WalletTransaction, WithdrawRequest } from './api/types';
import { AtmosphericBackground } from './components/AtmosphericBackground';
import { Navbar } from './components/Navbar';
import { CreateListingModal } from './components/CreateListingModal';
import { DisputeModal } from './components/DisputeModal';
import { ChatDock } from './components/ChatDock';
import { MarketplaceView } from './pages/MarketplaceView';
import { MyListingsView } from './pages/MyListingsView';
import { OrdersView } from './pages/OrdersView';
import { WalletView } from './pages/WalletView';
import { AdminDashboardView } from './pages/AdminDashboardView';
import { AuthPage } from './pages/AuthPage';
import { ProductDetailView } from './pages/ProductDetailView';
import { CheckoutView } from './pages/CheckoutView';
import { FavoritesView } from './pages/FavoritesView';
import { MyReviewsView } from './pages/MyReviewsView';
import { useFeedback } from './components/ui/feedback-context';
import { SiteFooter } from './components/SiteFooter';
import { apiClient, setAuthToken, setRefreshToken, getAuthToken } from './api/client';
import { buildProductPath, extractIdFromSlug } from './utils/url';
import {
  type ViewMode,
  VIEW_TO_PATH,
  PROTECTED_VIEWS,
  parseLocation,
  buildCatalogQueryString,
} from './utils/routing';

export function App() {
  const feedback = useFeedback();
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
  const [myListings, setMyListings] = useState<Product[]>([]);
  const [adminProducts, setAdminProducts] = useState<Product[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState<boolean>(true);
  const [orders, setOrders] = useState<Order[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawRequests, setWithdrawRequests] = useState<WithdrawRequest[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set());
  const [disputeModalOrder, setDisputeModalOrder] = useState<Order | null>(null);

  const [searchTerm, setSearchTerm] = useState(() => parseLocation().filters.searchTerm);
  const [searchInput, setSearchInput] = useState(() => parseLocation().filters.searchTerm);
  const [activeCategory, setActiveCategory] = useState(() => parseLocation().filters.activeCategory);
  const [selectedLocation, setSelectedLocation] = useState(() => parseLocation().filters.selectedLocation);
  const [selectedConditions, setSelectedConditions] = useState<string[]>(() => parseLocation().filters.selectedConditions);
  const [minPrice, setMinPrice] = useState<number | null>(() => parseLocation().filters.minPrice);
  const [maxPrice, setMaxPrice] = useState<number | null>(() => parseLocation().filters.maxPrice);
  const [sortBy, setSortBy] = useState<'newest' | 'price_asc' | 'price_desc'>(() => parseLocation().filters.sortBy);
  const [isCreateListingOpen, setIsCreateListingOpen] = useState(false);
  const [chatRequest, setChatRequest] = useState<{ productId: string; nonce: number } | null>(null);

  const currentUserRef = useRef<User | null>(currentUser);
  const lastFocusRefreshRef = useRef<number>(0);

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
      setSortBy(parsed.filters.sortBy);
    }
  }, []);

  const navigateTo = useCallback(
    (path: string, replace = false, overrideUser?: User | null) => {
      const currentFull = window.location.pathname + window.location.search;
      if (currentFull !== path) {
        window.history[replace ? 'replaceState' : 'pushState'](null, '', path);
        // New page → start at the top (back/forward keeps the browser's own scroll restore)
        if (!replace && window.location.pathname !== new URL(currentFull, window.location.origin).pathname) {
          window.scrollTo({ top: 0 });
        }
      }
      syncRouteFromLocation(overrideUser);
    },
    [syncRouteFromLocation]
  );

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
      const [me, userOrders, wds, mine, favIds] = await Promise.all([
        apiClient.getMe({ pageSize: 60 }),
        apiClient.getOrders({ pageSize: 60 }),
        apiClient.getWithdrawals(),
        apiClient.getMyProducts({ pageSize: 60 }),
        apiClient.getFavoriteIds().catch(() => [] as string[]),
      ]);

      if (me?.user) {
        setCurrentUser(me.user);
        currentUserRef.current = me.user;
        setWalletTransactions(me.transactions || []);
        if (me.user.role === 'ADMIN') {
          apiClient.getProducts({ status: 'all', pageSize: 60 }).then((allProds) => {
            if (allProds?.items) setAdminProducts(allProds.items);
          }).catch(() => {});
        } else {
          setAdminProducts([]);
        }
        const parsed = parseLocation();
        if (parsed.view === 'ADMIN' && me.user.role !== 'ADMIN') {
          navigateTo('/', true, me.user);
        }
      }
      if (userOrders?.items) setOrders(userOrders.items);
      if (wds) setWithdrawRequests(wds);
      if (mine?.items) setMyListings(mine.items);
      if (Array.isArray(favIds)) setFavoriteIds(new Set(favIds));
    } catch {
      setAuthToken(null);
      setRefreshToken(null);
      setCurrentUser(null);
      currentUserRef.current = null;
      setMyListings([]);
      setAdminProducts([]);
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

  useEffect(() => {
    let isMounted = true;

    const refreshTabSession = (force = false) => {
      const now = Date.now();
      if (!force && (document.hidden || now - lastFocusRefreshRef.current < 60_000)) {
        return;
      }
      lastFocusRefreshRef.current = now;

      apiClient
        .getProducts({ status: 'AVAILABLE', pageSize: 60 })
        .then((liveProds) => {
          if (isMounted && liveProds?.items) setProducts(liveProds.items);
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
        setMyListings([]);
        setAdminProducts([]);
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

    const handleFocus = () => refreshTabSession(false);
    const handlePopState = () => syncRouteFromLocation();

    refreshTabSession(true);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('popstate', handlePopState);
    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [loadUserData, navigateTo, syncRouteFromLocation]);

  useEffect(() => {
    if (currentView !== 'CATALOG') return;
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

  const activeOrdersCount = useMemo(() => {
    if (!currentUser) return 0;
    return orders.filter(
      (o) =>
        (o.buyerId === currentUser.id || o.sellerId === currentUser.id) &&
        !['COMPLETED', 'CLOSED_REFUNDED', 'CANCELLED', 'EXPIRED'].includes(o.status)
    ).length;
  }, [orders, currentUser]);

  const handleBuyProduct = (p: Product) => {
    if (!currentUser) {
      navigateTo(`/dang-nhap?redirect=${encodeURIComponent(`/thanh-toan/${p.id}`)}`);
      return;
    }
    navigateTo(`/thanh-toan/${p.id}`);
  };

  const runAction = async (task: () => Promise<void>, fallbackErr: string, successMsg?: string) => {
    try {
      await task();
      if (successMsg) feedback.success(successMsg);
    } catch (err: unknown) {
      feedback.error(err instanceof Error ? err.message : fallbackErr);
    }
  };

  const handleUpdateTrackingCode = (orderId: string, trackingCode: string) =>
    runAction(async () => {
      await apiClient.shipOrder(orderId, trackingCode);
      setOrders((await apiClient.getOrders({ pageSize: 60 })).items);
    }, 'Không thể cập nhật mã vận đơn', 'Đã cập nhật mã vận đơn! Đơn hàng đang trên đường giao.');

  const handleSyncOrderPayment = (orderId: string) =>
    runAction(async () => {
      const updated = await apiClient.syncPayment(orderId);
      if (updated) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
        await loadUserData();
        feedback.success('Đã xác nhận thanh toán thành công! GudMarket đang giữ tiền an toàn.');
      }
    }, 'Không thể kiểm tra thanh toán');

  const handleMarkDelivered = (orderId: string, evidenceUrls?: string[]) =>
    runAction(async () => {
      await apiClient.markDelivered(orderId, evidenceUrls);
      setOrders((await apiClient.getOrders({ pageSize: 60 })).items);
    }, 'Không thể cập nhật trạng thái', 'Đã xác nhận kiện hàng phát tới nơi! Bắt đầu đếm ngược 48 giờ kiểm tra hàng.');

  const handleConfirmReceived = (orderId: string) =>
    runAction(async () => {
      await apiClient.confirmDelivery(orderId);
      await loadUserData();
    }, 'Không thể xác nhận nhận hàng', 'Đã xác nhận nhận hàng đúng mô tả! Tiền đã được chuyển vào số dư ví của người bán.');

  const handleSubmitDispute = (orderId: string, reason: string, evidenceUrls: string[]) =>
    runAction(async () => {
      await apiClient.fileDispute(orderId, reason, evidenceUrls);
      setOrders((await apiClient.getOrders({ pageSize: 60 })).items);
      setDisputeModalOrder(null);
    }, 'Không thể gửi khiếu nại', 'Đã gửi yêu cầu khiếu nại! Tiền của đơn hàng này đang được GudMarket bảo vệ an toàn.');

  const handleSubmitReturnTracking = (orderId: string, returnCode: string) =>
    runAction(async () => {
      await apiClient.submitReturnTracking(orderId, returnCode);
      setOrders((await apiClient.getOrders({ pageSize: 60 })).items);
    }, 'Không thể cập nhật mã vận đơn trả hàng', 'Đã cập nhật mã vận đơn gửi trả hàng thành công!');

  const handleConfirmReturnReceived = (orderId: string) =>
    runAction(async () => {
      await apiClient.confirmReturnReceived(orderId);
      await loadUserData();
    }, 'Không thể xác nhận nhận hàng trả', 'Đã xác nhận nhận lại hàng thành công! Hệ thống đã hoàn tiền cho người mua.');

  const handleDisputeReturn = async (orderId: string) => {
    const reason = await feedback.prompt({
      title: 'Báo cáo hàng trả có vấn đề',
      message: 'Mô tả rõ tình trạng hư hỏng hoặc tráo đổi để Admin GudMarket kiểm tra và xử lý.',
      inputLabel: 'Lý do',
      placeholder: 'VD: Màn hình bị nứt, không phải máy ban đầu…',
      confirmLabel: 'Gửi báo cáo',
      tone: 'danger',
    });
    if (!reason) return;
    return runAction(async () => {
      await apiClient.disputeReturn(orderId, reason);
      setOrders((await apiClient.getOrders({ pageSize: 60 })).items);
    }, 'Không thể khiếu nại hàng trả', 'Đã ghi nhận báo cáo hàng trả bị hư hỏng/tráo đổi! Admin GudMarket sẽ trực tiếp kiểm tra và xử lý.');
  };

  const handleRequestWithdraw = (amount: number, bankName: string, accountNo: string, accountName: string) =>
    runAction(async () => {
      await apiClient.createWithdrawal({ amount, bankName, accountNo, accountName });
      await loadUserData();
    }, 'Không thể tạo yêu cầu rút tiền', 'Tạo yêu cầu rút tiền thành công! Admin sẽ duyệt và chuyển khoản cho bạn.');

  const handleAdminApproveProduct = (productId: string) =>
    runAction(async () => {
      await apiClient.updateProductStatus(productId, 'AVAILABLE');
      const [allProds, publicProds] = await Promise.all([
        apiClient.getProducts({ status: 'all', pageSize: 60 }),
        apiClient.getProducts({ status: 'AVAILABLE', pageSize: 60 }),
      ]);
      setAdminProducts(allProds.items);
      setProducts(publicProds.items);
    }, 'Không thể duyệt sản phẩm');

  const handleAdminRejectProduct = (productId: string) =>
    runAction(async () => {
      await apiClient.updateProductStatus(productId, 'REJECTED');
      const [allProds, publicProds] = await Promise.all([
        apiClient.getProducts({ status: 'all', pageSize: 60 }),
        apiClient.getProducts({ status: 'AVAILABLE', pageSize: 60 }),
      ]);
      setAdminProducts(allProds.items);
      setProducts(publicProds.items);
    }, 'Không thể từ chối sản phẩm');

  const handleAdminResolveDispute = (orderId: string, decision: 'REFUND_BUYER' | 'PAY_SELLER' | 'REQUIRE_RETURN', note: string) =>
    runAction(async () => {
      await apiClient.resolveDispute(orderId, decision, note);
      await loadUserData();
    }, 'Không thể giải quyết khiếu nại', 'Đã xử lý phán quyết khiếu nại thành công!');

  const handleAdminApproveWithdraw = (requestId: string) =>
    runAction(async () => {
      await apiClient.processWithdrawal(requestId, 'COMPLETED');
      await loadUserData();
    }, 'Không thể duyệt rút tiền', 'Đã duyệt yêu cầu rút tiền thành công!');

  const handleAdminRejectWithdraw = (requestId: string, reason?: string) =>
    runAction(async () => {
      await apiClient.processWithdrawal(requestId, 'REJECTED', reason);
      await loadUserData();
    }, 'Không thể từ chối rút tiền', 'Đã từ chối yêu cầu rút tiền và hoàn lại số dư.');

  const handleCreateProduct = (data: {
    title: string;
    description: string;
    price: number;
    location: string;
    category: string;
    condition: string;
    imageUrls: string[];
  }) =>
    runAction(async () => {
      const created = await apiClient.createProduct(data);
      setMyListings((prev) => [created, ...prev]);
      if (created.status === 'AVAILABLE') {
        setProducts((prev) => [created, ...prev]);
      }
      if (currentUser?.role === 'ADMIN') {
        setAdminProducts((prev) => [created, ...prev]);
      }
    }, 'Đăng bán thất bại', 'Đăng bán thành công! Món đồ của bạn đã hiển thị trên GudMarket.');

  const handleToggleListingStatus = (productId: string, newStatus: ProductStatus) =>
    runAction(async () => {
      await apiClient.updateProductStatus(productId, newStatus);
      setMyListings((prev) => prev.map((item) => (item.id === productId ? { ...item, status: newStatus } : item)));
      setProducts((await apiClient.getProducts({ status: 'AVAILABLE', pageSize: 60 })).items);
    }, 'Không thể thay đổi trạng thái');

  const handleLogout = () => {
    apiClient.logout().catch(() => {});
    setAuthToken(null);
    setRefreshToken(null);
    setCurrentUser(null);
    currentUserRef.current = null;
    setMyListings([]);
    setAdminProducts([]);
    setOrders([]);
    setWalletTransactions([]);
    setWithdrawRequests([]);
    setFavoriteIds(new Set());
    navigateView('CATALOG');
  };

  const handleToggleFavorite = async (product: Product) => {
    if (!currentUserRef.current) {
      feedback.info('Vui lòng đăng nhập để lưu sản phẩm yêu thích.');
      navigateTo(`/dang-nhap?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return;
    }

    const wasFavorited = favoriteIds.has(product.id);
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (wasFavorited) next.delete(product.id);
      else next.add(product.id);
      return next;
    });

    try {
      if (wasFavorited) {
        await apiClient.removeFavorite(product.id);
      } else {
        await apiClient.addFavorite(product.id);
      }
    } catch (err) {
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        if (wasFavorited) next.add(product.id);
        else next.delete(product.id);
        return next;
      });
      feedback.error((err as Error).message || 'Không thể cập nhật danh sách yêu thích.');
    }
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

  const resetFilters = () => {
    setSearchTerm('');
    setSearchInput('');
    setActiveCategory('all');
    setSelectedLocation('all');
    setSelectedConditions([]);
    setMinPrice(null);
    setMaxPrice(null);
    setSortBy('newest');
  };

  const goHome = () => {
    resetFilters();
    setIsFilterPage(false);
    navigateTo('/');
  };

  return (
    <div className="min-h-screen flex flex-col font-sans bg-canvas text-zinc-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2.5 focus:rounded-lg focus:bg-zinc-900 focus:text-white focus:text-sm focus:font-semibold"
      >
        Bỏ qua đến nội dung chính
      </a>
      <AtmosphericBackground />

      <Navbar
        currentUser={currentUser}
        currentView={currentView}
        activeOrdersCount={activeOrdersCount}
        searchInput={searchInput}
        selectedLocation={selectedLocation}
        onSearchInputChange={setSearchInput}
        onSearchSubmit={() => {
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
        onClearSearch={() => {
          setSearchInput('');
          setSearchTerm('');
        }}
        onLocationChange={(loc) => {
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
        onGoHome={goHome}
        onNavigateView={(view) => navigateView(view)}
        onOpenCreateListing={() => setIsCreateListingOpen(true)}
        onLogout={handleLogout}
      />

      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 flex-1 w-full focus:outline-none">
        {PROTECTED_VIEWS.includes(currentView) && isAuthLoading ? (
          <div role="status" className="py-20 flex flex-col items-center gap-3 text-sm text-zinc-500">
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-full border-[3px] border-zinc-200 border-t-emerald-600 animate-spin"
            />
            Đang tải dữ liệu tài khoản…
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
            isFavorited={favoriteIds.has(activeProductId)}
            onToggleFavorite={handleToggleFavorite}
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
            onChatWithSeller={(product) => {
              if (!currentUser) {
                const targetPath = buildProductPath(product);
                navigateTo(`/dang-nhap?redirect=${encodeURIComponent(targetPath)}`);
                return;
              }
              setChatRequest({ productId: product.id, nonce: Date.now() });
            }}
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
            listings={myListings}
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
            onRequestDispute={(order) => setDisputeModalOrder(order)}
            onPayOrder={(order) => navigateTo(`/thanh-toan/${order.productId}?orderId=${order.id}`)}
            onSubmitReturnTracking={handleSubmitReturnTracking}
            onConfirmReturnReceived={handleConfirmReturnReceived}
            onDisputeReturn={handleDisputeReturn}
            onMarkDelivered={handleMarkDelivered}
            onSyncPayment={handleSyncOrderPayment}
            onOpenReviews={() => navigateView('MY_REVIEWS')}
          />
        ) : currentView === 'FAVORITES' && currentUser ? (
          <FavoritesView
            favoriteIds={favoriteIds}
            onToggleFavorite={handleToggleFavorite}
            onSelectProduct={(p) => navigateTo(buildProductPath(p))}
            onBackToMarketplace={() => navigateView('CATALOG')}
          />
        ) : currentView === 'MY_REVIEWS' && currentUser ? (
          <MyReviewsView onBackToMarketplace={() => navigateView('CATALOG')} />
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
            products={adminProducts}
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
          <MarketplaceView
            products={products}
            isLoadingProducts={isLoadingProducts}
            isDefaultHome={isDefaultHome}
            hasActiveFilters={hasActiveFilters}
            searchTerm={searchTerm}
            activeCategory={activeCategory}
            selectedLocation={selectedLocation}
            selectedConditions={selectedConditions}
            minPrice={minPrice}
            maxPrice={maxPrice}
            sortBy={sortBy}
            onSelectProduct={(p) => navigateTo(buildProductPath(p))}
            onEnterFilterCategory={(catId) => {
              setIsFilterPage(true);
              setActiveCategory(catId);
              window.scrollTo(0, 0);
            }}
            onSelectCategory={setActiveCategory}
            onEnterFilterCondition={(condId) => {
              setIsFilterPage(true);
              setSelectedConditions([condId]);
              window.scrollTo(0, 0);
            }}
            onSetConditions={setSelectedConditions}
            onSelectLocation={(loc) => {
              if (loc !== 'all') setIsFilterPage(true);
              setSelectedLocation(loc);
            }}
            onPriceRangeChange={(min, max) => {
              setMinPrice(min);
              setMaxPrice(max);
            }}
            onSortChange={setSortBy}
            onResetFilters={resetFilters}
            onGoHome={goHome}
            favoriteIds={favoriteIds}
            onToggleFavorite={handleToggleFavorite}
            onOpenSell={() => (currentUser ? setIsCreateListingOpen(true) : navigateView('LOGIN'))}
            onEnterFilterBrowse={() => {
              setIsFilterPage(true);
              window.scrollTo(0, 0);
            }}
          />
        )}
      </main>

      <CreateListingModal
        isOpen={isCreateListingOpen}
        onClose={() => setIsCreateListingOpen(false)}
        onSubmit={handleCreateProduct}
      />

      <DisputeModal
        order={disputeModalOrder}
        isOpen={!!disputeModalOrder}
        onClose={() => setDisputeModalOrder(null)}
        onSubmitDispute={handleSubmitDispute}
      />

      <ChatDock
        key={currentUser?.id || 'guest'}
        currentUser={currentUser}
        openProductRequest={chatRequest}
        onBuyProductById={(productId) => navigateTo(`/thanh-toan/${productId}`)}
      />

      <SiteFooter
        onGoHome={goHome}
        onOpenSell={() => (currentUser ? setIsCreateListingOpen(true) : navigateView('LOGIN'))}
        onOpenOrders={() => navigateView('ORDERS')}
        onOpenWallet={() => navigateView('WALLET')}
      />
    </div>
  );
}

export default App;
