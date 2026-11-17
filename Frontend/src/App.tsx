import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { Product, Order, User, ProductStatus, WalletTransaction, WithdrawRequest } from './api/types';
import { formatCurrency } from './api/types';
import { AtmosphericBackground } from './components/AtmosphericBackground';
import { CreateListingModal } from './components/CreateListingModal';
import { DisputeModal } from './components/DisputeModal';
import { CountdownTimer } from './components/CountdownTimer';
import { UserMenuDropdown } from './components/UserMenuDropdown';
import { SearchableLocationSelect } from './components/SearchableLocationSelect';
import { removeVietnameseTones } from './constants/locations';
import { MyListingsView } from './pages/MyListingsView';
import { OrdersView } from './pages/OrdersView';
import { WalletView } from './pages/WalletView';
import { AdminDashboardView } from './pages/AdminDashboardView';
import { AuthPage } from './pages/AuthPage';
import { ProductDetailView } from './pages/ProductDetailView';
import { apiClient, setAuthToken, getAuthToken } from './api/client';
import { buildProductPath, extractIdFromSlug } from './utils/url';

type ViewMode = 'CATALOG' | 'PRODUCT_DETAIL' | 'MY_LISTINGS' | 'ORDERS' | 'WALLET' | 'ADMIN' | 'LOGIN' | 'REGISTER';

const VIEW_TO_PATH: Record<ViewMode, string> = {
  CATALOG: '/',
  PRODUCT_DETAIL: '/',
  ORDERS: '/don-hang',
  WALLET: '/vi',
  MY_LISTINGS: '/tin-cua-toi',
  ADMIN: '/quan-tri',
  LOGIN: '/dang-nhap',
  REGISTER: '/dang-ky',
};

const PROTECTED_VIEWS: ViewMode[] = ['ORDERS', 'WALLET', 'MY_LISTINGS', 'ADMIN'];

function parseLocation(pathname = window.location.pathname, search = window.location.search) {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  let view: ViewMode = 'CATALOG';
  let productSlugId: string | null = null;
  let isCheckoutPath = false;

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
    productSlugId = decodeURIComponent(cleanPath.slice('/thanh-toan/'.length));
    isCheckoutPath = true;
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
    isCheckoutPath,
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
  const [modalView, setModalView] = useState<'NONE' | 'STATE_A' | 'STATE_B' | 'STATE_C'>('NONE');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  // Checkout inputs & Payment state
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'VIETQR' | 'WALLET'>('VIETQR');
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);

  // Active transaction tracker banner
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [trackNode, setTrackNode] = useState<number>(1);
  const [livePaymentInfo, setLivePaymentInfo] = useState<{
    qrUrl: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
    description: string;
  } | null>(null);

  const productsRef = useRef<Product[]>(products);
  const currentUserRef = useRef<User | null>(currentUser);
  const modalViewRef = useRef(modalView);

  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    modalViewRef.current = modalView;
  }, [modalView]);

  const applyProductModal = useCallback((p: Product, options?: { pushHistory?: boolean; overrideUser?: User | null }) => {
    setSelectedProduct(p);
    const activeUser = options?.overrideUser !== undefined ? options.overrideUser : currentUserRef.current;
    if (activeUser) {
      setRecipientName((prev) => prev || activeUser.fullName || '');
      setRecipientPhone((prev) => prev || '0901 234 567');
      setShippingAddress((prev) => prev || 'Số 1 Đại Cồ Việt, Phường Bách Khoa, Quận Hai Bà Trưng, Hà Nội');
    }
    setPaymentMethod('VIETQR');
    setModalView('STATE_A');
    if (options?.pushHistory !== false) {
      const targetPath = buildProductPath(p);
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    }
  }, []);

  const syncRouteFromLocation = useCallback((overrideUser?: User | null) => {
    const urlObj = new URL(window.location.href);
    const parsed = parseLocation(urlObj.pathname, urlObj.search);
    const activeUser = overrideUser !== undefined ? overrideUser : currentUserRef.current;

    if ((PROTECTED_VIEWS.includes(parsed.view) || parsed.isCheckoutPath) && !getAuthToken() && !activeUser) {
      const loginPath = `/dang-nhap?redirect=${encodeURIComponent(urlObj.pathname + urlObj.search)}`;
      window.history.replaceState(null, '', loginPath);
      setCurrentView('LOGIN');
      setRedirectParam(urlObj.pathname + urlObj.search);
      setModalView('NONE');
      return;
    }

    if (parsed.view === 'ADMIN' && activeUser && activeUser.role !== 'ADMIN') {
      window.history.replaceState(null, '', '/');
      setCurrentView('CATALOG');
      setModalView('NONE');
      return;
    }

    setCurrentView(parsed.view);
    setActiveProductId(parsed.productSlugId ? extractIdFromSlug(parsed.productSlugId) : null);
    setRedirectParam(parsed.redirect);

    if (parsed.view === 'PRODUCT_DETAIL') {
      setModalView('NONE');
      return;
    }

    if (parsed.view === 'CATALOG' && !parsed.productSlugId) {
      setSearchTerm(parsed.filters.searchTerm);
      setActiveCategory(parsed.filters.activeCategory);
      setSelectedLocation(parsed.filters.selectedLocation);
      setSelectedConditions(parsed.filters.selectedConditions);
      setSortBy(parsed.filters.sortBy);
      setModalView('NONE');
      return;
    }

    if (parsed.isCheckoutPath && parsed.productSlugId) {
      const targetId = extractIdFromSlug(parsed.productSlugId);
      const matched = productsRef.current.find((p) => p.id === targetId);
      if (matched) {
        applyProductModal(matched, { pushHistory: false, overrideUser: activeUser });
      }
    } else {
      setModalView('NONE');
    }
  }, [applyProductModal]);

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

  const closeProductModal = () => {
    setModalView('NONE');
    if (
      window.location.pathname.startsWith('/san-pham/') ||
      window.location.pathname.startsWith('/thanh-toan/')
    ) {
      const qs = buildCatalogQueryString({
        searchTerm,
        activeCategory,
        selectedLocation,
        selectedConditions,
        sortBy,
      });
      window.history.pushState(null, '', qs ? `/?${qs}` : '/');
    }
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
        const ongoing = userOrders.find(
          (o) =>
            o.status === 'ESCROW_HOLDING' ||
            o.status === 'SHIPPING' ||
            o.status === 'DELIVERED'
        );
        if (ongoing) {
          setActiveOrder(ongoing);
          setTrackNode(ongoing.status === 'DELIVERED' ? 2 : 1);
        } else {
          setActiveOrder(null);
        }
      }
      if (wds) {
        setWithdrawRequests(wds);
      }
    } catch {
      setAuthToken(null);
      setCurrentUser(null);
      currentUserRef.current = null;
      const parsed = parseLocation();
      if (PROTECTED_VIEWS.includes(parsed.view) || parsed.isCheckoutPath) {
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
          if (!isMounted || !liveProds) return;
          setProducts(liveProds);
          productsRef.current = liveProds;
          const parsed = parseLocation();
          if (parsed.isCheckoutPath && parsed.productSlugId && modalViewRef.current === 'NONE') {
            const targetId = extractIdFromSlug(parsed.productSlugId);
            const matched = liveProds.find((p) => p.id === targetId);
            if (matched) {
              if (!getAuthToken() && !currentUserRef.current) {
                navigateTo(`/dang-nhap?redirect=${encodeURIComponent(window.location.pathname)}`, true);
              } else {
                applyProductModal(matched, { pushHistory: false });
              }
            }
          }
        })
        .catch(() => {});

      if (getAuthToken()) {
        loadUserData();
      } else {
        setCurrentUser(null);
        currentUserRef.current = null;
        setIsAuthLoading(false);
        const parsed = parseLocation();
        if (PROTECTED_VIEWS.includes(parsed.view) || parsed.isCheckoutPath) {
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
  }, [applyProductModal, loadUserData, navigateTo, syncRouteFromLocation]);

  // Sync catalog filters to URL query params when on '/'
  useEffect(() => {
    if (
      currentView !== 'CATALOG' ||
      modalView !== 'NONE' ||
      window.location.pathname.startsWith('/san-pham/') ||
      window.location.pathname.startsWith('/thanh-toan/')
    ) {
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
  }, [currentView, modalView, searchTerm, activeCategory, selectedLocation, selectedConditions, sortBy]);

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
    window.history.pushState(null, '', `/thanh-toan/${p.id}`);
    setActiveProductId(p.id);
    applyProductModal(p, { pushHistory: false });
  };

  // Auto-polling payOS payment status every 3s while in STATE_B
  useEffect(() => {
    if (modalView !== 'STATE_B' || !activeOrder?.id) return;

    const intervalId = setInterval(async () => {
      try {
        const synced = await apiClient.syncPayment(activeOrder.id);
        if (synced && (synced.status === 'ESCROW_HOLDING' || synced.status === 'COMPLETED')) {
          setActiveOrder(synced);
          setTrackNode(1);
          setModalView('STATE_C');
          await loadUserData();
        }
      } catch {
        // Polling error ignored
      }
    }, 3000);

    return () => clearInterval(intervalId);
  }, [modalView, activeOrder?.id, loadUserData]);

  const handleConfirmOrder = async () => {
    if (!currentUser) {
      const targetRedirect = selectedProduct ? `/thanh-toan/${selectedProduct.id}` : '/';
      setModalView('NONE');
      navigateTo(`/dang-nhap?redirect=${encodeURIComponent(targetRedirect)}`);
      return;
    }
    if (!selectedProduct) return;

    if (!recipientName.trim() || !recipientPhone.trim() || !shippingAddress.trim()) {
      alert('Vui lòng nhập đầy đủ thông tin nhận hàng (Họ tên, SĐT, Địa chỉ)!');
      return;
    }

    setIsProcessingPayment(true);
    try {
      const created = await apiClient.createOrder(selectedProduct.id, {
        recipientName: recipientName.trim(),
        recipientPhone: recipientPhone.trim(),
        shippingAddress: shippingAddress.trim(),
      });

      const newOrder: Order = {
        id: created.id,
        orderCode: created.orderCode,
        productId: selectedProduct.id,
        productTitle: selectedProduct.title,
        productImageUrl: selectedProduct.imageUrls[0],
        buyerId: currentUser.id,
        sellerId: selectedProduct.sellerId,
        sellerName: selectedProduct.sellerName,
        recipientName: recipientName.trim(),
        recipientPhone: recipientPhone.trim(),
        shippingAddress: shippingAddress.trim(),
        amount: selectedProduct.price,
        platformFee: Math.floor((selectedProduct.price * 5) / 100),
        sellerNetAmount: selectedProduct.price - Math.floor((selectedProduct.price * 5) / 100),
        status: 'PENDING_PAYMENT',
        deadlineAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (paymentMethod === 'WALLET') {
        // Pay immediately using internal wallet balance (atomic CTE)
        await apiClient.payWithWallet(created.id);
        newOrder.status = 'ESCROW_HOLDING';
        newOrder.deadlineAt = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
        setActiveOrder(newOrder);
        setOrders((prev) => [newOrder, ...prev.filter((o) => o.id !== newOrder.id)]);
        setTrackNode(1);
        setModalView('STATE_C');
        await loadUserData();
      } else {
        // VietQR flow
        setActiveOrder(newOrder);
        setOrders((prev) => [newOrder, ...prev.filter((o) => o.id !== newOrder.id)]);
        const link = await apiClient.createPaymentLink(created.id);
        if (link) {
          setLivePaymentInfo(link);
        }
        setModalView('STATE_B');
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể thực hiện đơn hàng');
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const handlePaidConfirmation = async () => {
    setTrackNode(1);
    setModalView('STATE_C');
    if (activeOrder?.id) {
      try {
        await apiClient.syncPayment(activeOrder.id);
        await loadUserData();
      } catch {
        // syncPayment will also be handled by webhook
      }
    }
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
      const updated = refreshedOrders.find((o) => o.id === orderId);
      if (updated && activeOrder?.id === orderId) setActiveOrder(updated);
      alert('Đã xác nhận kiện hàng phát tới nơi! Bắt đầu đếm ngược 48 giờ kiểm tra hàng.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái');
    }
  };

  const handleConfirmReceived = async (orderId: string) => {
    try {
      await apiClient.confirmDelivery(orderId);
      await loadUserData();
      if (activeOrder?.id === orderId) {
        setTrackNode(2);
      }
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

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    setCopyFeedback(label);
    setTimeout(() => setCopyFeedback(null), 1500);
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
    setActiveOrder(null);
    setRecipientName('');
    setRecipientPhone('');
    setShippingAddress('');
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
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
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
                <h1 className="text-xl font-semibold text-zinc-900 tracking-tight">Tin đăng mới nhất</h1>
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

              {/* 3-Step Escrow Horizontal Info Strip */}
              <div className="bg-white border border-zinc-200/80 rounded-lg px-4 py-2.5 text-xs text-zinc-600 flex flex-wrap items-center justify-between gap-y-2 gap-x-4">
                <div className="flex items-center gap-2 font-medium text-zinc-900">
                  <span className="w-2 h-2 rounded-full bg-emerald-600 flex-shrink-0" aria-hidden="true" />
                  <span>Mua sắm an toàn cùng GudMarket:</span>
                </div>
                <ol className="flex flex-wrap items-center gap-y-1 gap-x-4 flex-1 text-xs text-zinc-600">
                  <li className="flex items-center gap-1.5">
                    <span className="font-semibold text-emerald-700 tabular-nums">1.</span>
                    <span>GudMarket giữ tiền hộ bạn</span>
                  </li>
                  <li className="text-zinc-300 hidden sm:inline" aria-hidden="true">·</li>
                  <li className="flex items-center gap-1.5">
                    <span className="font-semibold text-emerald-700 tabular-nums">2.</span>
                    <span>Nhận hàng và kiểm tra thoải mái trong 48 giờ</span>
                  </li>
                  <li className="text-zinc-300 hidden sm:inline" aria-hidden="true">·</li>
                  <li className="flex items-center gap-1.5">
                    <span className="font-semibold text-emerald-700 tabular-nums">3.</span>
                    <span>Đúng mô tả mới chuyển tiền; sai mô tả được hoàn tiền</span>
                  </li>
                </ol>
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
        )}
      </main>

      {/* Create Listing Modal */}
      <CreateListingModal
        isOpen={isCreateListingOpen}
        onClose={() => setIsCreateListingOpen(false)}
        onSubmit={handleCreateProduct}
      />

      {/* 4. MODALS (STATE A, STATE B, STATE C) */}
      {modalView !== 'NONE' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/45 backdrop-blur-xs">
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white sm:rounded-2xl shadow-xl sm:border border-zinc-200/80 overflow-hidden text-zinc-900">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 px-5 h-14 border-b border-zinc-200/80 flex-shrink-0">
              <h2 className="font-semibold text-sm text-zinc-900 truncate">
                {modalView === 'STATE_A' && 'Chi tiết & Xác nhận đơn hàng'}
                {modalView === 'STATE_B' && 'Thanh toán qua mã VietQR'}
                {modalView === 'STATE_C' && 'GudMarket giữ tiền hộ bạn'}
              </h2>
              <button
                type="button"
                onClick={closeProductModal}
                aria-label="Đóng cửa sổ"
                className="h-8 w-8 -mr-1 inline-flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* STATE A */}
            {modalView === 'STATE_A' && selectedProduct && (
              <section className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  <div className="flex gap-4 items-start">
                    <img
                      src={selectedProduct.imageUrls[0]}
                      alt={selectedProduct.title}
                      className="w-24 h-18 rounded-lg object-cover bg-zinc-100 border border-zinc-200/80 flex-shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-zinc-500">Người bán: {selectedProduct.sellerName} · {selectedProduct.sellerLocation}</p>
                      <h3 className="text-base font-semibold text-zinc-900 leading-snug mt-0.5">
                        {selectedProduct.title}
                      </h3>
                      <p className="text-xs text-zinc-500 mt-1">{selectedProduct.description}</p>
                      <div className="flex items-center gap-2 mt-2">
                        <span className="text-lg font-bold text-zinc-900 tabular-nums">
                          {formatCurrency(selectedProduct.price)}
                        </span>
                        <span className="bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[11px] font-medium px-2 py-0.5 rounded-full">
                          Giữ tiền hộ 48h
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Recipient Information Form */}
                  <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold uppercase tracking-wider text-zinc-400 text-[11px]">
                        Thông tin nhận hàng
                      </span>
                      <span className="font-medium text-emerald-700 text-xs">Miễn phí vận chuyển</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-600 mb-0.5">Họ tên người nhận *</label>
                        <input
                          type="text"
                          required
                          value={recipientName}
                          onChange={(e) => setRecipientName(e.target.value)}
                          placeholder="Họ và tên người nhận"
                          className="w-full h-8 px-2.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-600 mb-0.5">Số điện thoại *</label>
                        <input
                          type="tel"
                          required
                          value={recipientPhone}
                          onChange={(e) => setRecipientPhone(e.target.value)}
                          placeholder="0901234567"
                          className="w-full h-8 px-2.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800 tabular-nums"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-600 mb-0.5">Địa chỉ giao hàng chi tiết *</label>
                      <input
                        type="text"
                        required
                        value={shippingAddress}
                        onChange={(e) => setShippingAddress(e.target.value)}
                        placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành..."
                        className="w-full h-8 px-2.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800"
                      />
                    </div>
                  </div>

                  {/* 48h Safe Timeline */}
                  <div className="rounded-xl bg-white border border-zinc-200/80 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Mua sắm an toàn cùng GudMarket</p>
                      <span className="text-[11px] font-medium text-emerald-700">GudMarket giữ tiền hộ bạn</span>
                    </div>
                    <ol className="space-y-2.5 text-xs">
                      <li className="flex gap-2.5 items-start">
                        <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center justify-center flex-shrink-0 tabular-nums">1</span>
                        <p className="text-zinc-600"><strong className="font-medium text-zinc-900">Bạn thanh toán cho GudMarket.</strong> Tiền được giữ hộ an toàn, chưa chuyển ngay cho người bán.</p>
                      </li>
                      <li className="flex gap-2.5 items-start">
                        <span className="w-5 h-5 rounded-full bg-zinc-100 text-zinc-700 text-[11px] font-semibold inline-flex items-center justify-center flex-shrink-0 tabular-nums">2</span>
                        <p className="text-zinc-600"><strong className="font-medium text-zinc-900">Người bán gửi hàng trong 72 giờ.</strong> Nếu quá hạn chưa gửi, bạn được hoàn lại 100% tiền.</p>
                      </li>
                      <li className="flex gap-2.5 items-start">
                        <span className="w-5 h-5 rounded-full bg-zinc-100 text-zinc-700 text-[11px] font-semibold inline-flex items-center justify-center flex-shrink-0 tabular-nums">3</span>
                        <p className="text-zinc-600"><strong className="font-medium text-zinc-900">Kiểm tra hàng thoải mái trong 48 giờ.</strong> Nếu hàng không đúng mô tả, bấm Báo lỗi / Yêu cầu hoàn tiền kèm video mở hộp.</p>
                      </li>
                      <li className="flex gap-2.5 items-start">
                        <span className="w-5 h-5 rounded-full bg-zinc-100 text-zinc-700 text-[11px] font-semibold inline-flex items-center justify-center flex-shrink-0 tabular-nums">4</span>
                        <p className="text-zinc-600"><strong className="font-medium text-zinc-900">Chuyển tiền cho người bán.</strong> Nếu hàng đúng mô tả, GudMarket sẽ chuyển tiền cho người bán khi bạn xác nhận hoặc sau 48 giờ.</p>
                      </li>
                    </ol>
                  </div>

                  {/* Payment selector */}
                  <fieldset>
                    <legend className="text-xs font-semibold text-zinc-900 mb-2">Phương thức thanh toán</legend>
                    <div className="space-y-2">
                      <label
                        className={`flex items-start gap-3 p-3.5 rounded-xl border-2 transition-colors cursor-pointer ${
                          paymentMethod === 'VIETQR' ? 'border-zinc-900 bg-zinc-50/60' : 'border-zinc-200/80 bg-white hover:border-zinc-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="payment_method"
                          checked={paymentMethod === 'VIETQR'}
                          onChange={() => setPaymentMethod('VIETQR')}
                          className="mt-0.5 w-4 h-4 text-zinc-900"
                        />
                        <span className="text-sm flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <strong className="font-medium text-zinc-900 text-xs sm:text-sm">Chuyển khoản nhanh qua mã VietQR</strong>
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-zinc-900 text-white">Khuyên dùng</span>
                          </span>
                          <span className="block text-xs text-zinc-500 mt-0.5">Quét mã bằng ứng dụng ngân hàng bất kỳ, tự động xác nhận tức thì</span>
                        </span>
                      </label>

                      {(() => {
                        const hasEnoughBalance = (currentUser?.balance || 0) >= selectedProduct.price;
                        return (
                          <label
                            className={`flex items-start gap-3 p-3.5 rounded-xl border transition-colors ${
                              !hasEnoughBalance
                                ? 'border-zinc-200/80 bg-zinc-100/60 opacity-70 cursor-not-allowed'
                                : paymentMethod === 'WALLET'
                                ? 'border-2 border-emerald-700 bg-emerald-50/40 cursor-pointer'
                                : 'border-zinc-200/80 bg-white hover:border-zinc-300 cursor-pointer'
                            }`}
                          >
                            <input
                              type="radio"
                              name="payment_method"
                              disabled={!hasEnoughBalance}
                              checked={paymentMethod === 'WALLET'}
                              onChange={() => hasEnoughBalance && setPaymentMethod('WALLET')}
                              className="mt-0.5 w-4 h-4 text-emerald-700"
                            />
                            <span className="text-sm flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <strong className={`font-medium text-xs sm:text-sm ${hasEnoughBalance ? 'text-zinc-900' : 'text-zinc-500'}`}>
                                  Số dư ví GudMarket
                                </strong>
                                <span className="text-xs font-semibold text-zinc-700 tabular-nums">
                                  {currentUser ? formatCurrency(currentUser.balance) : '0 đ'}
                                </span>
                              </span>
                              {hasEnoughBalance ? (
                                <span className="block text-xs text-emerald-700 mt-0.5 font-medium">
                                  Đủ số dư. Tiền sẽ được trừ vào ví và giữ hộ an toàn trên sàn.
                                </span>
                              ) : (
                                <span className="block text-xs font-medium text-amber-800 mt-0.5 tabular-nums">
                                  Không đủ số dư ví ({formatCurrency(currentUser?.balance || 0)} &lt; {formatCurrency(selectedProduct.price)}). Vui lòng chọn VietQR.
                                </span>
                              )}
                            </span>
                          </label>
                        );
                      })()}
                    </div>
                  </fieldset>
                </div>

                <div className="p-4 border-t border-zinc-200/80 bg-zinc-50/50 flex-shrink-0 space-y-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium text-zinc-600">Tổng thanh toán (GudMarket giữ tiền hộ bạn)</span>
                    <span className="text-lg font-bold text-zinc-900 tabular-nums">{formatCurrency(selectedProduct.price)}</span>
                  </div>
                  <button
                    type="button"
                    disabled={isProcessingPayment}
                    onClick={handleConfirmOrder}
                    className="w-full h-11 px-4 text-sm font-medium text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isProcessingPayment
                      ? 'Đang xử lý...'
                      : paymentMethod === 'WALLET'
                      ? 'Thanh toán ngay bằng Số dư ví'
                      : 'Tạo mã VietQR thanh toán'}
                  </button>
                </div>
              </section>
            )}

            {/* STATE B */}
            {modalView === 'STATE_B' && activeOrder && (
              <section className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-zinc-50 border border-zinc-200/80">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Đang giữ sản phẩm cho bạn</p>
                      <p className="text-xs text-zinc-600 mt-0.5">Mã thanh toán tự động hết hạn sau</p>
                    </div>
                    <CountdownTimer
                      deadlineAt={activeOrder.deadlineAt}
                      className="px-2.5 py-1 rounded-lg bg-white border border-zinc-200/80 text-base font-bold text-zinc-900 tabular-nums shadow-2xs"
                    />
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <div className="p-3.5 bg-white rounded-xl border border-zinc-200/80 shadow-xs flex items-center justify-center">
                      <img
                        src={livePaymentInfo?.qrUrl || `https://img.vietqr.io/image/970422-REDACTED_BANK_ACCOUNT-compact2.png?amount=${activeOrder.amount}&addInfo=GM${activeOrder.orderCode}&accountName=REDACTED_ACCOUNT_NAME`}
                        alt="Mã VietQR thanh toán"
                        className="w-52 h-52 object-contain rounded-lg"
                      />
                    </div>
                    <p className="text-xs text-zinc-500">Quét bằng ứng dụng ngân hàng bất kỳ (tự động điền STK & số tiền)</p>
                  </div>

                  <dl className="rounded-xl border border-zinc-200/80 divide-y divide-zinc-200/80 text-xs sm:text-sm bg-white">
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <dt className="text-zinc-500">Ngân hàng thụ hưởng</dt>
                      <dd className="font-medium text-zinc-900">{livePaymentInfo?.bankName || 'MBBank (Ngân hàng Quân Đội)'}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <dt className="text-zinc-500">Số tài khoản</dt>
                      <dd className="flex items-center gap-2">
                        <span className="font-semibold text-zinc-900 tabular-nums">{livePaymentInfo?.accountNumber || 'REDACTED_BANK_ACCOUNT'}</span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(livePaymentInfo?.accountNumber || 'REDACTED_BANK_ACCOUNT', 'acc')}
                          className="px-2 py-1 text-[11px] font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-md transition-colors cursor-pointer"
                        >
                          {copyFeedback === 'acc' ? 'Đã chép' : 'Sao chép'}
                        </button>
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <dt className="text-zinc-500">Chủ tài khoản</dt>
                      <dd className="font-medium text-zinc-900">{livePaymentInfo?.accountName || 'REDACTED_ACCOUNT_NAME'}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <dt className="text-zinc-500">Số tiền chuyển khoản</dt>
                      <dd className="flex items-center gap-2">
                        <span className="font-semibold text-zinc-900 tabular-nums">{formatCurrency(activeOrder.amount)}</span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(String(activeOrder.amount), 'amount')}
                          className="px-2 py-1 text-[11px] font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-md transition-colors cursor-pointer"
                        >
                          {copyFeedback === 'amount' ? 'Đã chép' : 'Sao chép'}
                        </button>
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5 bg-emerald-50/40">
                      <dt className="text-zinc-700 font-medium">Nội dung chuyển khoản</dt>
                      <dd className="flex items-center gap-2">
                        <span className="font-bold text-emerald-700 tabular-nums">GM{activeOrder.orderCode}</span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(`GM${activeOrder.orderCode}`, 'memo')}
                          className="px-2 py-1 text-[11px] font-medium text-white bg-zinc-900 hover:bg-zinc-800 rounded-md transition-colors cursor-pointer"
                        >
                          {copyFeedback === 'memo' ? 'Đã chép' : 'Sao chép'}
                        </button>
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="p-4 border-t border-zinc-200/80 bg-zinc-50/50 flex-shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setModalView('STATE_A')}
                    className="h-11 px-4 text-sm font-medium text-zinc-700 bg-white border border-zinc-200/80 hover:bg-zinc-100 rounded-xl transition-colors cursor-pointer"
                  >
                    Quay lại đơn hàng
                  </button>
                  <button
                    type="button"
                    onClick={handlePaidConfirmation}
                    className="h-11 px-4 text-sm font-medium text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl shadow-xs transition-colors cursor-pointer"
                  >
                    Tôi đã chuyển khoản
                  </button>
                </div>
              </section>
            )}

            {/* STATE C */}
            {modalView === 'STATE_C' && activeOrder && (
              <section className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
                        <span>Đã thanh toán • Chờ người bán gửi hàng</span>
                      </span>
                      <span className="text-zinc-400">·</span>
                      <span className="text-zinc-500 font-medium">Mã đơn <strong className="text-zinc-900 tabular-nums">GM{activeOrder.orderCode}</strong></span>
                    </div>
                    <h3 className="text-xl font-bold text-zinc-900 text-balance">
                      GudMarket đang giữ hộ <span className="text-emerald-700 tabular-nums">{formatCurrency(activeOrder.amount)}</span>
                    </h3>
                    <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed">
                      Kiểm tra hàng thoải mái trong 48 giờ sau khi nhận. Nếu hàng đúng mô tả, GudMarket sẽ chuyển tiền cho người bán.
                    </p>
                  </div>

                  {/* Stepper */}
                  <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 px-4 pt-4 pb-3 space-y-2">
                    <div className="relative h-10 flex items-center">
                      <div className="w-full mx-[16.666%] h-2 bg-zinc-100 rounded-full overflow-hidden" aria-hidden="true">
                        <div
                          className="h-full bg-emerald-600 rounded-full transition-all duration-500"
                          style={{ width: trackNode === 0 ? '0%' : trackNode === 1 ? '50%' : '100%' }}
                        />
                      </div>
                      <span
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 bg-emerald-700 text-white text-sm font-bold px-3.5 py-1.5 rounded-full shadow-md ring-4 ring-emerald-50 tabular-nums whitespace-nowrap transition-all duration-500 leading-none"
                        style={{
                          left: trackNode === 0 ? '16.666%' : trackNode === 1 ? '50%' : '83.333%',
                        }}
                      >
                        {formatCurrency(activeOrder.amount)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 mt-2 text-center text-xs">
                      <span className={trackNode === 0 ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>Bạn thanh toán</span>
                      <span className={trackNode === 1 ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>GudMarket giữ hộ</span>
                      <span className={trackNode === 2 ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>Người bán nhận tiền</span>
                    </div>
                  </div>

                  {/* Countdown Card */}
                  <div className="rounded-xl border border-zinc-200/80 p-4 flex items-center justify-between gap-4 bg-white">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Thời gian để người bán gửi hàng</p>
                      <p className="text-xs text-zinc-500 mt-1">Nếu sau 72 giờ người bán chưa gửi hàng, GudMarket hoàn lại 100% tiền cho bạn</p>
                    </div>
                    <CountdownTimer
                      deadlineAt={activeOrder.deadlineAt}
                      className="text-xl font-bold text-zinc-900 tabular-nums flex-shrink-0"
                    />
                  </div>
                </div>

                <div className="p-4 border-t border-zinc-200/80 bg-zinc-50/50 flex-shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={closeProductModal}
                    className="h-11 px-4 text-sm font-medium text-zinc-700 bg-white border border-zinc-200/80 hover:bg-zinc-100 rounded-xl transition-colors cursor-pointer"
                  >
                    Đóng &amp; Xem ngoài trang
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModalView('NONE');
                      navigateView('ORDERS');
                    }}
                    className="h-11 px-4 text-sm font-medium text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl shadow-xs transition-colors cursor-pointer"
                  >
                    Xem trong mục Đơn hàng
                  </button>
                </div>
              </section>
            )}
          </div>
        </div>
      )}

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
