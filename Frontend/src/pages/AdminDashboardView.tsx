import React, { useState, useEffect } from 'react';
import type { Product, Order, WithdrawRequest, User, FundReconciliation } from '../api/types';
import { formatCurrency, ORDER_STATUS_LABELS, PRODUCT_STATUS_LABELS } from '../api/types';
import { apiClient } from '../api/client';
import { Modal } from '../components/ui/Modal';
import { CloseButton } from '../components/ui/CloseButton';
import { useFeedback } from '../components/ui/feedback-context';
import { getPrimaryMedia } from '../utils/media';

interface AdminDashboardViewProps {
  products: Product[];
  orders: Order[];
  withdrawRequests: WithdrawRequest[];
  onApproveProduct: (productId: string) => void;
  onRejectProduct: (productId: string, reason?: string) => void;
  onResolveDispute: (
    orderId: string,
    decision: 'REFUND_BUYER' | 'PAY_SELLER' | 'REQUIRE_RETURN',
    note: string
  ) => void;
  onApproveWithdraw: (requestId: string) => void;
  onRejectWithdraw: (requestId: string, reason?: string) => void;
  onBackToMarketplace: () => void;
}

type AdminTab = 'PRODUCTS' | 'DISPUTES' | 'WITHDRAWALS' | 'USERS';

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  products,
  orders,
  withdrawRequests,
  onApproveProduct,
  onRejectProduct,
  onResolveDispute,
  onApproveWithdraw,
  onRejectWithdraw,
  onBackToMarketplace,
}) => {
  const feedback = useFeedback();
  const [activeTab, setActiveTab] = useState<AdminTab>('PRODUCTS');
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [selectedQrWithdraw, setSelectedQrWithdraw] = useState<WithdrawRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Admin User Management State
  const [adminUsers, setAdminUsers] = useState<User[]>([]);
  const [isCreateUserOpen, setIsCreateUserOpen] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserFullName, setNewUserFullName] = useState('');
  const [newUserRole, setNewUserRole] = useState<'USER' | 'ADMIN'>('USER');

  // Fund Reconciliation State
  const [reconciliation, setReconciliation] = useState<FundReconciliation | null>(null);
  const [isLoadingReconciliation, setIsLoadingReconciliation] = useState(false);

  const loadReconciliation = async () => {
    setIsLoadingReconciliation(true);
    try {
      const data = await apiClient.getReconciliation();
      if (data) setReconciliation(data);
    } catch {
      // ignore
    } finally {
      setIsLoadingReconciliation(false);
    }
  };

  useEffect(() => {
    let isMounted = true;
    if (activeTab === 'USERS') {
      apiClient.getAdminUsers({ pageSize: 60 })
        .then((res) => {
          if (isMounted && res?.items) setAdminUsers(res.items);
        })
        .catch(() => {});
    } else if (activeTab === 'WITHDRAWALS') {
      setIsLoadingReconciliation(true);
      apiClient.getReconciliation()
        .then((data) => {
          if (isMounted && data) setReconciliation(data);
        })
        .catch(() => {})
        .finally(() => {
          if (isMounted) setIsLoadingReconciliation(false);
        });
    }
    return () => {
      isMounted = false;
    };
  }, [activeTab]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserEmail || !newUserPassword || !newUserFullName) {
      feedback.error('Vui lòng nhập đầy đủ thông tin');
      return;
    }
    try {
      const created = await apiClient.createAdminUser({
        email: newUserEmail,
        password: newUserPassword,
        fullName: newUserFullName,
        role: newUserRole,
      });
      setAdminUsers((prev) => [created, ...prev]);
      setIsCreateUserOpen(false);
      setNewUserEmail('');
      setNewUserPassword('');
      setNewUserFullName('');
      setNewUserRole('USER');
      setNotice(`Đã tạo tài khoản ${created.role === 'ADMIN' ? 'Quản trị viên (ADMIN)' : 'Người dùng'} thành công!`);
    } catch (err: unknown) {
      feedback.error(err instanceof Error ? err.message : 'Lỗi tạo tài khoản');
    }
  };

  const handleToggleRole = async (targetUser: User) => {
    const newRole: 'USER' | 'ADMIN' = targetUser.role === 'ADMIN' ? 'USER' : 'ADMIN';
    const ok = await feedback.confirm({
      title: 'Đổi quyền tài khoản?',
      message: `Tài khoản ${targetUser.email} sẽ được chuyển thành ${newRole}.`,
      confirmLabel: 'Đổi quyền',
    });
    if (!ok) return;
    try {
      await apiClient.updateAdminUser(targetUser.id, { role: newRole });
      setAdminUsers((prev) =>
        prev.map((u) => (u.id === targetUser.id ? { ...u, role: newRole } : u))
      );
      setNotice(`Đã đổi quyền của ${targetUser.email} thành ${newRole}`);
    } catch (err: unknown) {
      feedback.error(err instanceof Error ? err.message : 'Lỗi cập nhật quyền');
    }
  };

  const handleDeleteUser = async (targetUser: User) => {
    if (targetUser.email === 'admin@admin.com') {
      feedback.error('Không thể xóa tài khoản Quản trị viên gốc (admin@admin.com)!');
      return;
    }
    const ok = await feedback.confirm({
      title: 'Xóa vĩnh viễn tài khoản?',
      message: `Tài khoản ${targetUser.email} sẽ bị xóa và không thể khôi phục.`,
      confirmLabel: 'Xóa tài khoản',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiClient.deleteAdminUser(targetUser.id);
      setAdminUsers((prev) => prev.filter((u) => u.id !== targetUser.id));
      setNotice(`Đã xóa tài khoản ${targetUser.email}`);
    } catch (err: unknown) {
      feedback.error(err instanceof Error ? err.message : 'Lỗi xóa tài khoản');
    }
  };

  const pendingProducts = products.filter((p) => p.status === 'PENDING_APPROVAL');
  const disputedOrders = orders.filter(
    (o) =>
      o.status === 'DISPUTED' ||
      o.status === 'RETURN_DISPUTED' ||
      o.status === 'RETURN_PENDING' ||
      o.status === 'RETURNING'
  );
  const pendingWithdrawals = withdrawRequests.filter((w) => w.status === 'PENDING');

  // Total money calculation for Fund Balance
  const totalEscrowHolding = orders
    .filter((o) => o.status === 'ESCROW_HOLDING' || o.status === 'SHIPPING' || o.status === 'DELIVERED' || o.status === 'DISPUTED')
    .reduce((sum, o) => sum + o.amount, 0);

  const handleResolve = (
    orderId: string,
    decision: 'REFUND_BUYER' | 'PAY_SELLER' | 'REQUIRE_RETURN'
  ) => {
    const note = resolutionNotes[orderId]?.trim() || 'Admin đã xem xét chứng cứ và đưa ra phán quyết.';
    onResolveDispute(orderId, decision, note);

    const decisionText =
      decision === 'REFUND_BUYER'
        ? 'Hoàn tiền 100% cho Người mua'
        : decision === 'PAY_SELLER'
        ? 'Chuyển tiền cho Người bán'
        : 'Yêu cầu Người mua gửi trả hàng';

    setNotice(`Đã ban hành phán quyết: "${decisionText}". Hệ thống đã cập nhật số dư và đơn hàng!`);
    setTimeout(() => setNotice(null), 5000);
  };

  const handleApproveWithdrawal = (id: string) => {
    onApproveWithdraw(id);
    setSelectedQrWithdraw(null);
    setNotice('Đã xác nhận chuyển khoản thành công qua VietQR!');
    setTimeout(() => setNotice(null), 4000);
    setTimeout(loadReconciliation, 800);
  };

  const handleRejectWithdrawal = async (id: string) => {
    const reason = await feedback.prompt({
      title: 'Từ chối lệnh rút tiền',
      message: 'Số tiền sẽ được hoàn lại vào ví người dùng.',
      inputLabel: 'Lý do từ chối (không bắt buộc)',
      placeholder: 'VD: Sai số tài khoản / Tên không khớp',
      confirmLabel: 'Từ chối lệnh rút',
      tone: 'danger',
      required: false,
    });
    if (reason === null) return;
    onRejectWithdraw(id, reason);
    setSelectedQrWithdraw(null);
    setNotice('Đã từ chối lệnh rút. Tiền đã được hoàn lại số dư ví người dùng!');
    setTimeout(() => setNotice(null), 4000);
    setTimeout(loadReconciliation, 800);
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-200/80">
        <div>
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 transition-colors mb-1.5 cursor-pointer"
          >
            <svg width="14" height="14" fill="none" viewBox="0 0 24 24" strokeWidth="2.2" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
            </svg>
            <span>Quay lại trang chủ</span>
          </button>
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
            <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 tracking-tight">
              Quản trị sàn
            </h1>
          </div>
        </div>

        {/* 3 Main Tabs */}
        <div className="flex items-center bg-zinc-100 p-1 rounded-xl self-start sm:self-auto text-xs sm:text-sm font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('PRODUCTS')}
            className={`px-3.5 py-2 rounded-lg transition-all cursor-pointer ${
              activeTab === 'PRODUCTS' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Duyệt tin đăng ({pendingProducts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('DISPUTES')}
            className={`px-3.5 py-2 rounded-lg transition-all cursor-pointer ${
              activeTab === 'DISPUTES' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Phân xử khiếu nại ({disputedOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('WITHDRAWALS')}
            className={`px-3.5 py-2 rounded-lg transition-all cursor-pointer ${
              activeTab === 'WITHDRAWALS' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Duyệt rút tiền &amp; Quỹ ({pendingWithdrawals.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('USERS')}
            className={`px-3.5 py-2 rounded-lg transition-all cursor-pointer ${
              activeTab === 'USERS' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Quản lý tài khoản ({adminUsers.length || '...'})
          </button>
        </div>
      </div>

      {/* Notice Alert */}
      {notice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200/80 rounded-xl text-emerald-800 text-xs sm:text-sm font-medium flex items-center justify-between">
          <div className="flex items-center gap-2">
            <svg width="18" height="18" className="text-emerald-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-700 font-bold ml-2 cursor-pointer">
            ×
          </button>
        </div>
      )}

      {/* TAB 1: DUYỆT TIN ĐĂNG */}
      {activeTab === 'PRODUCTS' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Danh sách sản phẩm người dùng gửi đăng bán:</span>
            <span>Chờ duyệt: <strong className="text-zinc-900">{pendingProducts.length}</strong></span>
          </div>

          {products.length === 0 ? (
            <div className="bg-white border border-zinc-200 rounded-2xl p-12 text-center text-xs text-zinc-500">
              Không có sản phẩm nào trên sàn.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {products.map((p) => {
                const statusBadge = PRODUCT_STATUS_LABELS[p.status] || {
                  label: p.status,
                  badgeClass: 'bg-zinc-100 text-zinc-600',
                };
                const isPending = p.status === 'PENDING_APPROVAL';

                return (
                  <div
                    key={p.id}
                    className="bg-white border border-zinc-200/90 rounded-2xl p-4 shadow-xs flex flex-col justify-between space-y-3"
                  >
                    <div className="flex items-start gap-3.5">
                      <img
                        src={getPrimaryMedia(p.imageUrls).url || 'https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?auto=format&fit=crop&w=400&q=80'}
                        alt={p.title}
                        className="w-20 h-20 object-cover rounded-xl border border-zinc-200 flex-shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${statusBadge.badgeClass}`}>
                            {statusBadge.label}
                          </span>
                          <span className="text-xs font-bold text-emerald-700 tabular-nums">
                            {formatCurrency(p.price)}
                          </span>
                        </div>
                        <h2 className="text-sm font-semibold text-zinc-900 line-clamp-1">{p.title}</h2>
                        <p className="text-xs text-zinc-500 line-clamp-2">{p.description}</p>
                        <p className="text-[11px] text-zinc-400">
                          Người bán: <span className="text-zinc-700 font-medium">{p.sellerName}</span> • Khu vực: {p.sellerLocation}
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-zinc-100 flex items-center justify-end gap-2">
                      {isPending ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onRejectProduct(p.id)}
                            className="px-3 py-1.5 text-rose-700 bg-rose-50 hover:bg-rose-100 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                          >
                            Từ chối duyệt
                          </button>
                          <button
                            type="button"
                            onClick={() => onApproveProduct(p.id)}
                            className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                          >
                            Duyệt đăng tin
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-zinc-400">
                          Trạng thái: <strong className="text-zinc-700">{statusBadge.label}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PHÂN XỬ KHIẾU NẠI */}
      {activeTab === 'DISPUTES' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Danh sách tranh chấp &amp; khiếu nại đang chờ Admin phán quyết:</span>
            <span>Tổng số: <strong className="text-zinc-900">{disputedOrders.length}</strong></span>
          </div>

          {disputedOrders.length === 0 ? (
            <div className="bg-white border border-zinc-200 rounded-2xl p-12 text-center text-xs text-zinc-500">
              Hiện không có đơn hàng nào bị khiếu nại. Sàn đang hoạt động an toàn!
            </div>
          ) : (
            <div className="space-y-4">
              {disputedOrders.map((order) => {
                const statusBadge = ORDER_STATUS_LABELS[order.status] || {
                  label: order.status,
                  badgeClass: 'bg-zinc-100 text-zinc-800 border-zinc-200',
                };

                return (
                  <div
                    key={order.id}
                    className="bg-white border border-zinc-200/90 rounded-2xl p-5 shadow-xs space-y-4"
                  >
                    {/* Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-zinc-100 text-xs">
                      <div className="flex items-center gap-2">
                        <span className={`px-2.5 py-1 rounded-full font-medium border ${statusBadge.badgeClass}`}>
                          {statusBadge.label}
                        </span>
                        <span className="text-zinc-300">·</span>
                        <span className="text-zinc-500 font-medium">
                          Mã đơn: <strong className="text-zinc-900 tabular-nums">GM{order.orderCode}</strong>
                        </span>
                      </div>
                      <span className="font-bold text-emerald-700 text-sm tabular-nums">
                        Tiền đang giữ hộ: {formatCurrency(order.amount)}
                      </span>
                    </div>

                    {/* Order Details */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="space-y-1.5 p-3 bg-zinc-50 rounded-xl border border-zinc-100">
                        <p className="font-semibold text-zinc-900">{order.productTitle}</p>
                        <p className="text-zinc-500">
                          Người mua: <strong className="text-zinc-800">Khách hàng</strong> • Người bán: <strong className="text-zinc-800">{order.sellerName || 'Người bán'}</strong>
                        </p>
                        {order.shippingTrackingCode && (
                          <p className="text-zinc-500">
                            Mã vận đơn gửi: <span className="font-mono text-zinc-900">{order.shippingTrackingCode}</span>
                          </p>
                        )}
                        {order.returnTrackingCode && (
                          <p className="text-purple-700 font-medium">
                            Mã vận đơn trả: <span className="font-mono text-purple-900">{order.returnTrackingCode}</span>
                          </p>
                        )}
                      </div>

                      {/* Evidence & Reason */}
                      <div className="space-y-1.5 p-3 bg-rose-50/70 border border-rose-200/70 rounded-xl">
                        <p className="font-bold text-rose-900 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                          <span>Lý do khiếu nại từ Người mua:</span>
                        </p>
                        <p className="text-rose-800 text-xs">{order.disputeReason || 'Chưa cung cấp lý do chi tiết'}</p>
                        {order.buyerEvidenceUrls && order.buyerEvidenceUrls.length > 0 && (
                          <div className="pt-1">
                            <span className="text-[11px] font-medium text-rose-700">Ảnh/Video bằng chứng:</span>
                            <div className="flex items-center gap-2 mt-1">
                              {order.buyerEvidenceUrls.map((url, i) => {
                                const isVideo = url.endsWith('.mp4') || url.endsWith('.mov');
                                return isVideo ? (
                                  <video
                                    key={i}
                                    src={url}
                                    className="w-12 h-12 object-cover rounded-lg border border-rose-200 cursor-pointer"
                                    onClick={() => window.open(url, '_blank')}
                                  />
                                ) : (
                                  <img
                                    key={i}
                                    src={url}
                                    alt="Bằng chứng"
                                    className="w-12 h-12 object-cover rounded-lg border border-rose-200 cursor-pointer"
                                    onClick={() => window.open(url, '_blank')}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Admin Resolution Input & 3 Ruling Buttons */}
                    <div className="pt-3 border-t border-zinc-100 space-y-3">
                      <div className="space-y-1">
                        <label htmlFor={`res-note-${order.id}`} className="block text-xs font-semibold text-zinc-700">
                          Ghi chú phán quyết của Admin:
                        </label>
                        <input
                          id={`res-note-${order.id}`}
                          type="text"
                          placeholder="VD: Kiểm tra video mở hộp thấy sản phẩm vỡ màn hình do vận chuyển..."
                          value={resolutionNotes[order.id] || ''}
                          onChange={(e) =>
                            setResolutionNotes((prev) => ({
                              ...prev,
                              [order.id]: e.target.value,
                            }))
                          }
                          className="w-full h-9 px-3 text-xs bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleResolve(order.id, 'REFUND_BUYER')}
                          className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl shadow-xs transition-colors cursor-pointer"
                        >
                          1. Hoàn tiền ngay cho Người mua
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolve(order.id, 'REQUIRE_RETURN')}
                          className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-xl shadow-xs transition-colors cursor-pointer"
                        >
                          2. Yêu cầu Người mua gửi trả hàng
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolve(order.id, 'PAY_SELLER')}
                          className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl shadow-xs transition-colors cursor-pointer"
                        >
                          3. Chuyển tiền cho Người bán
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DUYỆT RÚT TIỀN & QUỸ */}
      {activeTab === 'WITHDRAWALS' && (
        <div className="space-y-6">
          {/* Fund Balance Summary Widget (Live Reconciliation) */}
          <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
                <span>Bảng đối soát &amp; cân đối tiền quỹ thời gian thực</span>
              </h2>
              <button
                type="button"
                onClick={loadReconciliation}
                disabled={isLoadingReconciliation}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors cursor-pointer self-start sm:self-auto disabled:opacity-50"
              >
                <svg
                  width="13"
                  height="13"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth="2.2"
                  stroke="currentColor"
                  className={isLoadingReconciliation ? 'animate-spin' : ''}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
                </svg>
                <span>{isLoadingReconciliation ? 'Đang đối soát...' : 'Làm mới số liệu'}</span>
              </button>
            </div>

            {/* Reconciliation Status Banner */}
            {reconciliation && (
              <div
                className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                  reconciliation.discrepancy === 0
                    ? 'bg-emerald-50/70 border-emerald-200/80 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${reconciliation.discrepancy === 0 ? 'bg-emerald-600' : 'bg-rose-600'}`} />
                  <span className="font-bold text-sm">
                    {reconciliation.discrepancy === 0 ? 'Hệ thống quỹ cân đối 100%' : 'Cảnh báo lệch quỹ'}
                  </span>
                  <span className="text-zinc-400" aria-hidden="true">·</span>
                  <span className="font-medium">
                    Độ lệch: <strong className="font-bold tabular-nums">{formatCurrency(reconciliation.discrepancy)}</strong>
                  </span>
                </div>
                <div className="text-[11px] opacity-80">
                  Quỹ ròng sàn ({formatCurrency(reconciliation.netSystemFunds)}) = Quỹ phân bổ ({formatCurrency(reconciliation.allocatedFunds)})
                </div>
              </div>
            )}

            {/* 6 Core Ledger Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-100 space-y-1">
                <span className="text-zinc-500 font-medium">Tổng nạp payOS</span>
                <p className="text-base font-bold text-zinc-900 tabular-nums">
                  {formatCurrency(reconciliation?.totalPayin ?? 0)}
                </p>
                <p className="text-[10px] text-zinc-400">Tiền người mua chuyển vào</p>
              </div>

              <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-100 space-y-1">
                <span className="text-zinc-500 font-medium">Đã rút về NH</span>
                <p className="text-base font-bold text-zinc-900 tabular-nums">
                  {formatCurrency(reconciliation?.totalWithdrawn ?? 0)}
                </p>
                <p className="text-[10px] text-zinc-400">Lệnh rút đã duyệt thành công</p>
              </div>

              <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-100 space-y-1">
                <span className="text-zinc-500 font-medium">Tiền giữ hộ đơn</span>
                <p className="text-base font-bold text-emerald-700 tabular-nums">
                  {formatCurrency(reconciliation?.totalEscrowHolding ?? totalEscrowHolding)}
                </p>
                <p className="text-[10px] text-zinc-400">Đơn chờ giao &amp; kiểm tra 48h</p>
              </div>

              <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-100 space-y-1">
                <span className="text-zinc-500 font-medium">Số dư khả dụng</span>
                <p className="text-base font-bold text-zinc-900 tabular-nums">
                  {formatCurrency(reconciliation?.totalUserBalance ?? 0)}
                </p>
                <p className="text-[10px] text-zinc-400">Ví toàn bộ người dùng</p>
              </div>

              <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-100 space-y-1">
                <span className="text-zinc-500 font-medium">Số dư chờ rút</span>
                <p className="text-base font-bold text-amber-600 tabular-nums">
                  {formatCurrency(reconciliation?.totalUserLocked ?? pendingWithdrawals.reduce((sum, w) => sum + w.amount, 0))}
                </p>
                <p className="text-[10px] text-zinc-400">Đang khóa chờ admin duyệt</p>
              </div>

              <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-100 space-y-1">
                <span className="text-zinc-500 font-medium">Doanh thu sàn 5%</span>
                <p className="text-base font-bold text-indigo-700 tabular-nums">
                  {formatCurrency(reconciliation?.totalPlatformFee ?? 0)}
                </p>
                <p className="text-[10px] text-zinc-400">Phí thu từ đơn hoàn tất</p>
              </div>
            </div>
          </div>

          {/* Pending Withdrawals List */}
          <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 shadow-xs space-y-4">
            <h2 className="text-sm font-bold text-zinc-900">
              Yêu cầu rút tiền ngân hàng ({pendingWithdrawals.length} lệnh chờ)
            </h2>

            {pendingWithdrawals.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">
                Hiện không có yêu cầu rút tiền nào cần duyệt.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingWithdrawals.map((req) => (
                  <div
                    key={req.id}
                    className="p-4 bg-zinc-50 border border-zinc-200/80 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-zinc-900 tabular-nums">
                          {formatCurrency(req.amount)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                          Chờ duyệt
                        </span>
                      </div>
                      <p className="text-zinc-600">
                        Ngân hàng: <strong className="text-zinc-900">{req.bankName}</strong> • STK: <span className="font-mono text-zinc-900">{req.accountNo}</span>
                      </p>
                      <p className="text-zinc-500">
                        Chủ tài khoản: <strong className="text-zinc-900 uppercase">{req.accountName}</strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setSelectedQrWithdraw(req)}
                        className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold rounded-lg shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                      >
                        <svg width="15" height="15" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z" />
                        </svg>
                        <span>Quét mã VietQR chuyển tiền</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRejectWithdrawal(req.id)}
                        className="px-3 py-2 text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer font-semibold"
                      >
                        Từ chối
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: QUẢN LÝ TÀI KHOẢN (USERS & ADMINS) */}
      {activeTab === 'USERS' && (
        <div className="space-y-6">
          <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-600" />
                  <span>Danh sách người dùng &amp; Quản trị viên</span>
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Đăng ký công khai chỉ tạo tài khoản Người dùng. Đây là nơi duy nhất để cấp thêm quyền Quản trị viên (ADMIN).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateUserOpen(true)}
                className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-xl shadow-xs transition-colors flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
              >
                <span>+ Thêm tài khoản mới</span>
              </button>
            </div>

            {/* Users Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border border-zinc-200/80 rounded-xl overflow-hidden divide-y divide-zinc-200/80">
                <thead className="bg-zinc-50 text-zinc-600 font-semibold uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Họ và tên</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Vai trò</th>
                    <th className="px-4 py-3">Số dư ví</th>
                    <th className="px-4 py-3">Ngày tạo</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 bg-white">
                  {adminUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-zinc-50/70 transition-colors">
                      <td className="px-4 py-3 font-medium text-zinc-900">{u.fullName}</td>
                      <td className="px-4 py-3 font-mono text-zinc-600">{u.email}</td>
                      <td className="px-4 py-3">
                        {u.role === 'ADMIN' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                            QUẢN TRỊ VIÊN
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-zinc-100 text-zinc-700">
                            NGƯỜI DÙNG
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums font-semibold text-zinc-800">
                        {formatCurrency(u.balance || 0)}
                      </td>
                      <td className="px-4 py-3 text-zinc-400 text-[11px]">
                        {new Date(u.createdAt).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {u.email !== 'admin@admin.com' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleToggleRole(u)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-lg transition-colors cursor-pointer"
                            >
                              {u.role === 'ADMIN' ? 'Hạ xuống USER' : 'Nâng lên ADMIN'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                            >
                              Xóa
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-zinc-400 italic">Admin gốc (Bảo vệ)</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal Thêm tài khoản mới */}
      {isCreateUserOpen && (
        <Modal onClose={() => setIsCreateUserOpen(false)} label="Thêm tài khoản mới" panelClassName="sm:max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <h3 className="font-bold text-sm text-zinc-900">Thêm tài khoản mới vào hệ thống</h3>
              <CloseButton onClick={() => setIsCreateUserOpen(false)} />
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Họ và tên</label>
                <input
                  type="text"
                  required
                  placeholder="VD: Lê Thị Lan"
                  value={newUserFullName}
                  onChange={(e) => setNewUserFullName(e.target.value)}
                  className="w-full h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800"
                />
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Email đăng nhập</label>
                <input
                  type="email"
                  required
                  placeholder="VD: lan@gudmarket.vn"
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  className="w-full h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800"
                />
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Mật khẩu</label>
                <input
                  type="password"
                  required
                  placeholder="Tối thiểu 4 ký tự"
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  className="w-full h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800"
                />
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Phân quyền tài khoản</label>
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as 'USER' | 'ADMIN')}
                  className="w-full h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-800 font-medium"
                >
                  <option value="USER">Người dùng thông thường (USER)</option>
                  <option value="ADMIN">Quản trị viên toàn quyền (ADMIN)</option>
                </select>
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setIsCreateUserOpen(false)}
                  className="px-3.5 py-2 text-zinc-600 hover:bg-zinc-100 rounded-xl cursor-pointer font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold rounded-xl shadow-xs transition-colors cursor-pointer"
                >
                  Tạo tài khoản
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* VietQR Payout Modal for Admin */}
      {selectedQrWithdraw && (
        <Modal onClose={() => setSelectedQrWithdraw(null)} label="Mã VietQR chuyển tiền" panelClassName="sm:max-w-sm p-6 text-center space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
              <h3 className="font-bold text-sm text-zinc-900">Mã VietQR chuyển tiền tự động</h3>
              <CloseButton onClick={() => setSelectedQrWithdraw(null)} />
            </div>

            <div className="space-y-1 text-xs">
              <p className="font-semibold text-zinc-900">{selectedQrWithdraw.bankName}</p>
              <p className="font-mono text-zinc-700 text-sm">{selectedQrWithdraw.accountNo}</p>
              <p className="uppercase font-bold text-zinc-900">{selectedQrWithdraw.accountName}</p>
              <p className="text-emerald-700 font-bold text-lg tabular-nums pt-1">
                {formatCurrency(selectedQrWithdraw.amount)}
              </p>
            </div>

            {/* Generated Dynamic VietQR Preview */}
            <div className="p-3 bg-zinc-50 border border-zinc-200/80 rounded-xl inline-block mx-auto">
              <img
                src={`https://img.vietqr.io/image/vietcombank-${encodeURIComponent(selectedQrWithdraw.accountNo)}-compact2.png?amount=${selectedQrWithdraw.amount}&addInfo=GudMarket+RutTien+${encodeURIComponent(selectedQrWithdraw.accountName)}`}
                alt="VietQR Payout"
                className="w-48 h-48 mx-auto object-contain"
                onError={(e) => {
                  // Fallback visual if offline or mock account
                  (e.target as HTMLElement).style.display = 'none';
                }}
              />
              <p className="text-[11px] text-zinc-400 mt-2">Dùng ứng dụng ngân hàng quét mã để chuyển khoản 24/7</p>
            </div>

            <div className="pt-2 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedQrWithdraw(null)}
                className="px-3.5 py-2 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 rounded-xl cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => handleApproveWithdrawal(selectedQrWithdraw.id)}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl shadow-xs transition-colors cursor-pointer"
              >
                Đã chuyển khoản thành công
              </button>
            </div>
        </Modal>
      )}
    </div>
  );
};

