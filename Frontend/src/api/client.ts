import type {
  User,
  Product,
  Order,
  WithdrawRequest,
  WalletTransaction,
  ProductStatus,
  FundReconciliation,
  PagedResult,
  FavoriteProduct,
  MyReviewsResponse,
  SellerReview,
  SellerReviewsResponse,
  ChatConversation,
  ChatMessage,
  ChatMessagesResponse,
} from './types';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5039/api';
export const API_ORIGIN = API_BASE_URL.replace(/\/api\/?$/, '');
const TOKEN_KEY = 'gudmarket_token';
const REFRESH_TOKEN_KEY = 'gudmarket_refresh_token';

// shortcut: SPA stores short-lived 15m access token in sessionStorage alongside refresh token rotation; move access token to HttpOnly cookie + CSRF behind same-site HTTPS proxy
export function getAuthToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  localStorage.removeItem(TOKEN_KEY);
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
  }
}

export function getRefreshToken(): string | null {
  return sessionStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setRefreshToken(token: string | null): void {
  if (token) {
    sessionStorage.setItem(REFRESH_TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  }
}

export async function ensureFreshAccessToken(): Promise<string> {
  const token = getAuthToken();
  if (token) return token;
  const refreshed = await tryRefreshSession();
  return refreshed ? getAuthToken() || '' : '';
}

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) {
        setAuthToken(null);
        setRefreshToken(null);
        return false;
      }
      const data = (await res.json()) as { token?: string; refreshToken?: string };
      if (!data?.token) {
        setAuthToken(null);
        setRefreshToken(null);
        return false;
      }
      setAuthToken(data.token);
      if (data.refreshToken) setRefreshToken(data.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function request<T>(path: string, options: RequestInit = {}, canRetry = true): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(options.headers);

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (
    response.status === 401 &&
    canRetry &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/register') &&
    !path.startsWith('/auth/refresh') &&
    !path.startsWith('/auth/logout') &&
    (await tryRefreshSession())
  ) {
    return request<T>(path, options, false);
  }

  if (!response.ok) {
    let message = '';
    try {
      const errorBody = await response.json();
      message = errorBody?.message || errorBody?.error || errorBody?.title || '';
    } catch {
      try {
        const text = await response.text();
        if (text && text.length < 300) message = text;
      } catch {
        // ignore
      }
    }
    throw new Error(message || `Yêu cầu thất bại (${response.status})`);
  }

  return response.json() as Promise<T>;
}

export const apiClient = {
  // 1. Auth & User Profile
  login(email: string, password: string) {
    return request<{ token: string; refreshToken?: string; expiresInSeconds?: number; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  register(fullName: string, email: string, password: string) {
    return request<{ token: string; refreshToken?: string; expiresInSeconds?: number; user: User }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ fullName, email, password }),
    });
  },

  logout() {
    return request<{ message: string }>('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: getRefreshToken() }),
    });
  },

  getMe(params?: { page?: number; pageSize?: number }) {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.pageSize) query.set('pageSize', String(params.pageSize));
    const qs = query.toString();
    return request<{
      user: User;
      transactions: WalletTransaction[];
      transactionsPagination?: { page: number; pageSize: number; totalCount: number; hasMore: boolean };
    }>(`/me${qs ? `?${qs}` : ''}`);
  },

  // 2. Products
  getProducts(params?: { status?: ProductStatus | 'all'; search?: string; page?: number; pageSize?: number }) {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    if (params?.page) query.set('page', String(params.page));
    if (params?.pageSize) query.set('pageSize', String(params.pageSize));
    const qs = query.toString();
    return request<PagedResult<Product>>(`/products${qs ? `?${qs}` : ''}`);
  },

  getMyProducts(params?: { page?: number; pageSize?: number }) {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.pageSize) query.set('pageSize', String(params.pageSize));
    const qs = query.toString();
    return request<PagedResult<Product>>(`/products/mine${qs ? `?${qs}` : ''}`);
  },

  getProduct(id: string) {
    return request<Product>(`/products/${id}`);
  },

  createProduct(data: {
    title: string;
    description: string;
    price: number;
    location?: string;
    imageUrls: string[];
    category?: string;
    condition?: string;
  }) {
    return request<Product>('/products', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateProductStatus(id: string, status: ProductStatus) {
    return request<Product>(`/products/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  // 3. Orders
  getOrders(params?: { page?: number; pageSize?: number }) {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.pageSize) query.set('pageSize', String(params.pageSize));
    const qs = query.toString();
    return request<PagedResult<Order>>(`/orders${qs ? `?${qs}` : ''}`);
  },

  createOrder(
    productId: string,
    shippingInfo?: { recipientName?: string; recipientPhone?: string; shippingAddress?: string }
  ) {
    return request<{ id: string; orderCode: number; message: string }>('/orders', {
      method: 'POST',
      body: JSON.stringify({ productId, ...shippingInfo }),
    });
  },

  createPaymentLink(orderId: string) {
    return request<{
      orderId: string;
      orderCode: number;
      amount: number;
      bankName: string;
      accountNumber: string;
      accountName: string;
      description: string;
      qrUrl: string;
    }>(`/payments/orders/${orderId}/create-payment-link`, {
      method: 'POST',
    });
  },

  payWithWallet(orderId: string) {
    return request<{ message: string }>(`/orders/${orderId}/pay-with-wallet`, {
      method: 'POST',
    });
  },

  syncPayment(orderId: string) {
    return request<Order>(`/orders/${orderId}/sync-payment`, {
      method: 'POST',
    });
  },

  shipOrder(orderId: string, trackingCode: string) {
    return request<Order>(`/orders/${orderId}/ship`, {
      method: 'POST',
      body: JSON.stringify({ trackingCode }),
    });
  },

  confirmDelivery(orderId: string) {
    return request<Order>(`/orders/${orderId}/confirm`, {
      method: 'POST',
    });
  },

  markDelivered(orderId: string, evidenceUrls?: string[]) {
    return request<Order>(`/orders/${orderId}/confirm-delivered`, {
      method: 'POST',
      body: JSON.stringify({ evidenceUrls: evidenceUrls || [] }),
    });
  },

  // 4. Disputes & Returns
  uploadFile(file: File, type: 'evidence' | 'products' | 'chat' = 'evidence') {
    const formData = new FormData();
    formData.append('file', file);
    return request<{ url: string; relativeUrl: string }>(`/uploads?type=${type}`, {
      method: 'POST',
      body: formData,
    });
  },

  fileDispute(orderId: string, reason: string, evidenceUrls: string[]) {
    return request<Order>(`/orders/${orderId}/disputes`, {
      method: 'POST',
      body: JSON.stringify({ reason, evidenceUrls }),
    });
  },

  submitReturnTracking(orderId: string, returnTrackingCode: string) {
    return request<Order>(`/orders/${orderId}/return-ship`, {
      method: 'POST',
      body: JSON.stringify({ returnTrackingCode }),
    });
  },

  confirmReturnReceived(orderId: string) {
    return request<Order>(`/orders/${orderId}/return-confirm`, {
      method: 'POST',
    });
  },

  disputeReturn(orderId: string, reason: string, evidenceUrls: string[] = []) {
    return request<Order>(`/orders/${orderId}/return-dispute`, {
      method: 'POST',
      body: JSON.stringify({ reason, evidenceUrls }),
    });
  },

  resolveDispute(
    orderId: string,
    decision: 'RELEASE_SELLER' | 'PAY_SELLER' | 'REFUND_BUYER' | 'REQUIRE_RETURN',
    note: string
  ) {
    return request<Order>(`/orders/${orderId}/resolve-dispute`, {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    });
  },

  // 5. Withdrawals
  getWithdrawals() {
    return request<WithdrawRequest[]>('/withdrawals');
  },

  createWithdrawal(data: {
    amount: number;
    bankName: string;
    accountNo: string;
    accountName: string;
  }) {
    return request<WithdrawRequest>('/withdrawals', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  processWithdrawal(id: string, status: 'COMPLETED' | 'REJECTED', note?: string) {
    return request<WithdrawRequest>(`/withdrawals/${id}/process`, {
      method: 'POST',
      body: JSON.stringify({ status, note }),
    });
  },

  getReconciliation() {
    return request<FundReconciliation>('/admin/reconciliation');
  },

  // 6. Admin User Management (The only way to create Admin accounts)
  getAdminUsers(params?: { page?: number; pageSize?: number }) {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.pageSize) query.set('pageSize', String(params.pageSize));
    const qs = query.toString();
    return request<PagedResult<User>>(`/admin/users${qs ? `?${qs}` : ''}`);
  },

  createAdminUser(data: { email: string; password: string; fullName: string; role: 'USER' | 'ADMIN' }) {
    return request<User>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateAdminUser(id: string, data: { fullName?: string; role?: 'USER' | 'ADMIN'; password?: string }) {
    return request<{ message: string }>(`/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  deleteAdminUser(id: string) {
    return request<{ message: string }>(`/admin/users/${id}`, {
      method: 'DELETE',
    });
  },

  // 7. Favorites (Danh sách yêu thích sản phẩm)
  getFavoriteIds() {
    return request<string[]>('/favorites/ids');
  },

  getFavorites(page = 1, pageSize = 24) {
    return request<PagedResult<FavoriteProduct>>(`/favorites?page=${page}&pageSize=${pageSize}`);
  },

  addFavorite(productId: string) {
    return request<{ productId: string; favorited: boolean }>(`/favorites/${productId}`, {
      method: 'POST',
    });
  },

  removeFavorite(productId: string) {
    return request<{ productId: string; favorited: boolean }>(`/favorites/${productId}`, {
      method: 'DELETE',
    });
  },

  // 8. Seller Reviews (Nhận xét của tôi & Uy tín người bán)
  getMyReviews() {
    return request<MyReviewsResponse>('/reviews/mine');
  },

  createReview(payload: { orderId: string; rating: number; comment: string }) {
    return request<SellerReview>('/reviews', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getSellerReviews(sellerId: string, page = 1, pageSize = 10) {
    return request<SellerReviewsResponse>(`/sellers/${sellerId}/reviews?page=${page}&pageSize=${pageSize}`);
  },

  // 9. Realtime Chat (Buyer <-> Seller theo sản phẩm)
  startConversation(productId: string) {
    return request<ChatConversation>('/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({ productId }),
    });
  },

  getConversations() {
    return request<ChatConversation[]>('/chat/conversations');
  },

  getConversationMessages(conversationId: string, before?: string, limit = 50) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) query.set('before', before);
    return request<ChatMessagesResponse>(`/chat/conversations/${conversationId}/messages?${query.toString()}`);
  },

  sendChatMessage(conversationId: string, data: { content?: string; imageUrl?: string }) {
    return request<ChatMessage>(`/chat/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  markConversationRead(conversationId: string) {
    return request<{ markedCount: number }>(`/chat/conversations/${conversationId}/read`, {
      method: 'POST',
    });
  },
};
