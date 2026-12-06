import React, { useState } from 'react';
import type { Order, OrderStatus } from '../api/types';
import { formatCurrency, ORDER_STATUS_LABELS } from '../api/types';
import { CountdownTimer } from '../components/CountdownTimer';
import { apiClient } from '../api/client';
import { Modal } from '../components/ui/Modal';
import { CloseButton } from '../components/ui/CloseButton';
import { useFeedback } from '../components/ui/feedback-context';

interface OrdersViewProps {
  orders: Order[];
  currentUserId: string;
  onBackToMarketplace: () => void;
  onUpdateTrackingCode?: (orderId: string, trackingCode: string) => void;
  onConfirmReceived?: (orderId: string) => void;
  onRequestDispute?: (order: Order) => void;
  onPayOrder?: (order: Order) => void;
  onSubmitReturnTracking?: (orderId: string, returnTrackingCode: string) => void;
  onConfirmReturnReceived?: (orderId: string) => void;
  onDisputeReturn?: (orderId: string) => void;
  onMarkDelivered?: (orderId: string, evidenceUrls?: string[]) => void;
  onSyncPayment?: (orderId: string) => void;
  onOpenReviews?: () => void;
}

type TabType = 'BUY' | 'SELL';
type FilterStatus = 'ALL' | 'WAITING' | 'SHIPPING' | 'INSPECTING' | 'DISPUTED' | 'COMPLETED';

export const OrdersView: React.FC<OrdersViewProps> = ({
  orders,
  currentUserId,
  onBackToMarketplace,
  onUpdateTrackingCode,
  onConfirmReceived,
  onRequestDispute,
  onPayOrder,
  onSubmitReturnTracking,
  onConfirmReturnReceived,
  onDisputeReturn,
  onMarkDelivered,
  onSyncPayment,
  onOpenReviews,
}) => {
  const feedback = useFeedback();
  const [activeTab, setActiveTab] = useState<TabType>('BUY');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('ALL');
  const [trackingInputs, setTrackingInputs] = useState<Record<string, string>>({});
  const [returnTrackingInputs, setReturnTrackingInputs] = useState<Record<string, string>>({});
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // POD (Proof of Delivery) Modal state for Sellers
  const [podOrderId, setPodOrderId] = useState<string | null>(null);
  const [podEvidenceUrls, setPodEvidenceUrls] = useState<string[]>([]);
  const [isUploadingPod, setIsUploadingPod] = useState(false);
  const [podError, setPodError] = useState<string | null>(null);

  // Filter orders by Buy vs Sell
  const tabOrders = orders.filter((o) => {
    if (activeTab === 'BUY') {
      return o.buyerId === currentUserId;
    }
    return o.sellerId === currentUserId;
  });

  // Filter by status group
  const filteredOrders = tabOrders.filter((o) => {
    if (filterStatus === 'ALL') return true;
    if (filterStatus === 'WAITING') {
      return o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_HOLDING';
    }
    if (filterStatus === 'SHIPPING') {
      return o.status === 'SHIPPING';
    }
    if (filterStatus === 'INSPECTING') {
      return o.status === 'DELIVERED';
    }
    if (filterStatus === 'DISPUTED') {
      return (
        o.status === 'DISPUTED' ||
        o.status === 'RETURN_PENDING' ||
        o.status === 'RETURNING' ||
        o.status === 'RETURN_DELIVERED' ||
        o.status === 'RETURN_DISPUTED'
      );
    }
    if (filterStatus === 'COMPLETED') {
      return o.status === 'COMPLETED' || o.status === 'CLOSED_REFUNDED';
    }
    return true;
  });

  const handleTrackingSubmit = (orderId: string) => {
    const code = trackingInputs[orderId]?.trim();
    if (!code) {
      feedback.error('Vui lòng nhập mã vận đơn để xác nhận gửi hàng!');
      return;
    }
    if (onUpdateTrackingCode) {
      onUpdateTrackingCode(orderId, code);
      setSuccessNotice(`Đã cập nhật mã vận đơn "${code}". Trạng thái chuyển sang Đang giao hàng.`);
      setTimeout(() => setSuccessNotice(null), 4000);
    }
  };

  const handleReturnTrackingSubmit = (orderId: string) => {
    const code = returnTrackingInputs[orderId]?.trim();
    if (!code) {
      feedback.error('Vui lòng nhập mã vận đơn gửi trả hàng!');
      return;
    }
    if (onSubmitReturnTracking) {
      onSubmitReturnTracking(orderId, code);
      setSuccessNotice(`Đã cập nhật mã vận đơn trả hàng "${code}". Người bán sẽ kiểm tra khi nhận lại.`);
      setTimeout(() => setSuccessNotice(null), 4000);
    }
  };

  const getStepperNode = (status: OrderStatus): number => {
    if (status === 'PENDING_PAYMENT') return 0;
    if (
      status === 'ESCROW_HOLDING' ||
      status === 'SHIPPING' ||
      status === 'DELIVERED' ||
      status === 'DISPUTED' ||
      status === 'RETURN_PENDING' ||
      status === 'RETURNING' ||
      status === 'RETURN_DELIVERED' ||
      status === 'RETURN_DISPUTED'
    ) {
      return 1;
    }
    return 2; // COMPLETED or CLOSED_REFUNDED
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
          <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 tracking-tight">
            Đơn hàng của tôi
          </h1>
        </div>

        {/* 2-Way Tab Switcher: Đơn tôi mua / Đơn tôi bán */}
        <div className="flex items-center bg-zinc-100 p-1 rounded-xl self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setActiveTab('BUY');
              setFilterStatus('ALL');
            }}
            className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              activeTab === 'BUY'
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Đơn tôi mua ({orders.filter((o) => o.buyerId === currentUserId).length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('SELL');
              setFilterStatus('ALL');
            }}
            className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              activeTab === 'SELL'
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Đơn tôi bán ({orders.filter((o) => o.sellerId === currentUserId).length})
          </button>
        </div>
      </div>

      {/* 2. Success Alert */}
      {successNotice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200/80 rounded-xl text-emerald-800 text-xs sm:text-sm font-medium flex items-center justify-between">
          <div className="flex items-center gap-2">
            <svg width="18" height="18" className="text-emerald-600" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{successNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessNotice(null)}
            className="text-emerald-600 hover:text-emerald-900 font-bold ml-2 cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {/* 3. Status Filter Badges Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs scrollbar-none">
        {[
          { id: 'ALL', label: 'Tất cả' },
          { id: 'WAITING', label: 'Chờ gửi hàng' },
          { id: 'SHIPPING', label: 'Đang giao' },
          { id: 'INSPECTING', label: 'Đang kiểm hàng 48h' },
          { id: 'DISPUTED', label: 'Khiếu nại / Trả hàng' },
          { id: 'COMPLETED', label: 'Hoàn tất' },
        ].map((f) => {
          const isActive = filterStatus === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterStatus(f.id as FilterStatus)}
              className={`px-3 py-1.5 rounded-full font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                isActive
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-600 border-zinc-200/80 hover:border-zinc-300 hover:text-zinc-900'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* 4. Orders List */}
      {filteredOrders.length === 0 ? (
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-zinc-100 mx-auto flex items-center justify-center text-zinc-400">
            <svg width="24" height="24" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
            </svg>
          </div>
          <p className="text-sm font-semibold text-zinc-900">Chưa có đơn hàng nào trong mục này</p>
          <p className="text-xs text-zinc-500 max-w-sm mx-auto">
            {activeTab === 'BUY'
              ? 'Xem các sản phẩm đang mở bán trên GudMarket để bắt đầu giao dịch với thanh toán giữ hộ 48 giờ.'
              : 'Khi có người đặt mua sản phẩm bạn đăng bán, đơn hàng sẽ hiển thị tại đây để bạn theo dõi.'}
          </p>
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Xem sản phẩm
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((order) => {
            const statusConfig = ORDER_STATUS_LABELS[order.status] || {
              label: order.status,
              badgeClass: 'bg-zinc-100 text-zinc-800 border-zinc-200',
              stepIndex: 1,
            };
            const trackNode = getStepperNode(order.status);

            return (
              <div
                key={order.id}
                className="bg-white border border-zinc-200/90 rounded-2xl p-5 shadow-xs text-zinc-900 space-y-4 transition-shadow hover:shadow-sm"
              >
                {/* Top Row: Status badge + Order Code */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-zinc-100">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium border ${statusConfig.badgeClass}`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                      <span>{statusConfig.label}</span>
                    </span>
                    <span className="text-zinc-300">·</span>
                    <span className="text-zinc-500 font-medium">
                      Mã đơn: <strong className="text-zinc-900 tabular-nums">GM{order.orderCode}</strong>
                    </span>
                  </div>

                  <span className="text-xs text-zinc-400">
                    {new Date(order.createdAt).toLocaleDateString('vi-VN', {
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>

                {/* Main Product Info Row */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-16 h-16 rounded-xl bg-zinc-100 border border-zinc-200/80 overflow-hidden flex-shrink-0">
                      {order.productImageUrl ? (
                        <img
                          src={order.productImageUrl}
                          alt={order.productTitle || 'Sản phẩm'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-300">
                          <svg width="24" height="24" fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
                          </svg>
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm sm:text-base font-semibold text-zinc-900 line-clamp-1">
                        {order.productTitle || 'Sản phẩm đồ cũ'}
                      </h3>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        {activeTab === 'BUY' ? (
                          <>Người bán: <span className="font-medium text-zinc-800">{order.sellerName || 'Người bán'}</span></>
                        ) : (
                          <>Người mua: <span className="font-medium text-zinc-800">Khách hàng</span></>
                        )}
                        {order.shippingTrackingCode && (
                          <span className="ml-2 inline-flex items-center gap-1 text-zinc-600 bg-zinc-100 px-2 py-0.5 rounded">
                            Mã vận đơn: <strong className="tabular-nums font-mono text-zinc-900">{order.shippingTrackingCode}</strong>
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Price Column */}
                  <div className="text-left sm:text-right flex-shrink-0">
                    <p className="text-xs text-zinc-500">Số tiền thanh toán</p>
                    <p className="text-base sm:text-lg font-bold text-emerald-700 tabular-nums">
                      {formatCurrency(order.amount)}
                    </p>
                  </div>
                </div>

                {/* Fintech Stepper: 3-Node Money Holder Track */}
                <div className="pt-2">
                  <div className="relative h-9 flex items-center">
                    <div className="w-full mx-[16.666%] h-2 bg-zinc-100 rounded-full overflow-hidden" aria-hidden="true">
                      <div
                        className="h-full bg-emerald-600 rounded-full transition-all duration-500"
                        style={{
                          width: trackNode === 0 ? '0%' : trackNode === 1 ? '50%' : '100%',
                        }}
                      />
                    </div>
                    <span
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 bg-emerald-700 text-white text-xs sm:text-sm font-bold px-3 py-1 rounded-full shadow-sm ring-4 ring-emerald-50 tabular-nums whitespace-nowrap transition-all duration-500 leading-none"
                      style={{
                        left: trackNode === 0 ? '16.666%' : trackNode === 1 ? '50%' : '83.333%',
                      }}
                    >
                      {formatCurrency(order.amount)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 mt-1.5 text-center text-xs">
                    <span className={trackNode === 0 ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>
                      Bạn thanh toán
                    </span>
                    <span className={trackNode === 1 ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>
                      GudMarket giữ hộ
                    </span>
                    <span className={trackNode === 2 ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>
                      Người bán nhận tiền
                    </span>
                  </div>
                </div>

                {/* Countdown & Context Banner */}
                {order.status === 'ESCROW_HOLDING' && (
                  <div className="bg-emerald-50/60 border border-emerald-200/60 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <p className="text-xs font-semibold text-emerald-900">
                        {activeTab === 'BUY'
                          ? 'GudMarket đang giữ tiền an toàn • Chờ người bán gửi hàng'
                          : 'Bạn hãy đóng gói và gửi hàng cho người mua'}
                      </p>
                      <p className="text-[11px] text-emerald-700 mt-0.5">
                        {activeTab === 'BUY'
                          ? 'Nếu sau 72 giờ người bán chưa gửi mã vận đơn, GudMarket sẽ hoàn 100% tiền lại cho bạn.'
                          : 'Vui lòng gửi hàng và cập nhật mã vận đơn trong thời gian quy định.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 self-end sm:self-auto flex-shrink-0">
                      <span className="text-[11px] font-medium text-emerald-700">Hạn chót:</span>
                      <CountdownTimer
                        deadlineAt={order.deadlineAt}
                        className="text-sm sm:text-base font-bold text-emerald-800"
                      />
                    </div>
                  </div>
                )}

                {order.status === 'DELIVERED' && (
                  <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <p className="text-xs font-semibold text-emerald-900">
                        {activeTab === 'BUY'
                          ? 'Hàng đã giao • Bạn có 48 giờ để kiểm tra sản phẩm'
                          : 'Người mua đã nhận hàng • Đang kiểm tra trong 48 giờ'}
                      </p>
                      <p className="text-[11px] text-emerald-700 mt-0.5">
                        {activeTab === 'BUY'
                          ? 'Kiểm tra kỹ tình trạng hàng. Nếu đúng mô tả, hãy bấm xác nhận. Nếu sai, hãy bấm Khiếu nại trước khi hết giờ.'
                          : 'Nếu sau 48 giờ người mua không khiếu nại, tiền bán hàng sẽ tự động chuyển vào số dư ví của bạn.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 self-end sm:self-auto flex-shrink-0">
                      <span className="text-[11px] font-medium text-emerald-700">Thời gian còn lại:</span>
                      <CountdownTimer
                        deadlineAt={order.deadlineAt}
                        className="text-sm sm:text-base font-bold text-emerald-800"
                      />
                    </div>
                  </div>
                )}

                {/* Dispute & Return Banners */}
                {order.status === 'DISPUTED' && (
                  <div className="bg-rose-50/70 border border-rose-200/80 rounded-xl p-3.5 space-y-2 text-xs">
                    <div className="flex items-center gap-2 text-rose-900 font-semibold">
                      <span className="w-2 h-2 rounded-full bg-rose-600" />
                      <span>Đang có khiếu nại • GudMarket đang tạm giữ số tiền để bảo vệ hai bên</span>
                    </div>
                    {order.disputeReason && (
                      <p className="text-rose-800 bg-white/70 p-2.5 rounded-lg border border-rose-100">
                        <strong>Lý do khiếu nại:</strong> {order.disputeReason}
                      </p>
                    )}
                    {order.buyerEvidenceUrls && order.buyerEvidenceUrls.length > 0 && (
                      <div>
                        <span className="text-[11px] font-medium text-rose-700">Ảnh/Video bằng chứng:</span>
                        <div className="flex items-center gap-2 mt-1">
                          {order.buyerEvidenceUrls.map((url, i) => (
                            <img
                              key={i}
                              src={url}
                              alt="Bằng chứng"
                              className="w-12 h-12 object-cover rounded-lg border border-rose-200 cursor-pointer"
                              onClick={() => window.open(url, '_blank')}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {order.status === 'RETURN_PENDING' && (
                  <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3.5 text-xs text-amber-900 space-y-1">
                    <p className="font-semibold flex items-center gap-1.5">
                      <span>Yêu cầu trả hàng đã chấp thuận</span>
                    </p>
                    <p className="text-[11px] text-amber-800">
                      {activeTab === 'BUY'
                        ? 'Vui lòng đóng gói cẩn thận và nhập mã vận đơn gửi trả hàng về cho người bán.'
                        : 'Người mua đang chuẩn bị gửi trả hàng về địa chỉ của bạn.'}
                    </p>
                  </div>
                )}

                {order.status === 'RETURNING' && (
                  <div className="bg-purple-50/70 border border-purple-200/80 rounded-xl p-3.5 text-xs text-purple-900 space-y-1">
                    <p className="font-semibold">Hàng đang trên đường gửi trả về người bán</p>
                    <p className="text-[11px] text-purple-800">
                      Mã vận đơn trả: <strong className="font-mono tabular-nums">{order.returnTrackingCode || 'Đang cập nhật'}</strong>
                    </p>
                  </div>
                )}

                {order.status === 'CLOSED_REFUNDED' && (
                  <div className="bg-emerald-50/60 border border-emerald-200/60 rounded-xl p-3 text-xs text-emerald-800 flex items-center gap-2">
                    <svg width="16" height="16" fill="none" viewBox="0 0 24 24" strokeWidth="2.2" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>Đơn hàng đã giải quyết xong: Tiền đã được hoàn lại 100% vào số dư ví của người mua.</span>
                  </div>
                )}

                {/* Action Area by Role & Status */}
                <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5 border-t border-zinc-100">
                  {/* BUYER ACTIONS */}
                  {activeTab === 'BUY' && (
                    <>
                      {order.status === 'PENDING_PAYMENT' && onPayOrder && (
                        <button
                          type="button"
                          onClick={() => onPayOrder(order)}
                          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                        >
                          Thanh toán ngay bằng VietQR
                        </button>
                      )}

                      {(order.status === 'PENDING_PAYMENT' || order.status === 'EXPIRED') && onSyncPayment && (
                        <button
                          type="button"
                          onClick={() => onSyncPayment(order.id)}
                          className="px-3.5 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                        >
                          Đã chuyển tiền? Kiểm tra ngay
                        </button>
                      )}

                      {order.status === 'SHIPPING' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-blue-700 font-medium">
                            Đang giao hàng • Mã: <strong className="font-mono">{order.shippingTrackingCode || 'Chưa có'}</strong>
                          </span>
                          {onMarkDelivered && (
                            <button
                              type="button"
                              onClick={() => onMarkDelivered(order.id)}
                              className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                            >
                              Đã nhận được kiện hàng (Bắt đầu 48h kiểm tra)
                            </button>
                          )}
                        </div>
                      )}

                      {order.status === 'DELIVERED' && (
                        <>
                          {onRequestDispute && (
                            <button
                              type="button"
                              onClick={() => onRequestDispute(order)}
                              className="px-3.5 py-2 text-rose-700 bg-rose-50 hover:bg-rose-100/80 border border-rose-200/80 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                            >
                              Hàng không đúng mô tả (Khiếu nại)
                            </button>
                          )}
                          {onConfirmReceived && (
                            <button
                              type="button"
                              onClick={() => onConfirmReceived(order.id)}
                              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                            >
                              Đã nhận hàng &amp; Đồng ý chuyển tiền
                            </button>
                          )}
                        </>
                      )}

                      {order.status === 'RETURN_PENDING' && (
                        <div className="w-full sm:w-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="text"
                            placeholder="Nhập mã vận đơn trả hàng (VD: TRA849201)"
                            value={returnTrackingInputs[order.id] || ''}
                            onChange={(e) =>
                              setReturnTrackingInputs((prev) => ({
                                ...prev,
                                [order.id]: e.target.value,
                              }))
                            }
                            className="h-9 px-3 text-xs bg-zinc-50 border border-zinc-200/90 rounded-lg focus:outline-none focus:border-zinc-800"
                          />
                          <button
                            type="button"
                            onClick={() => handleReturnTrackingSubmit(order.id)}
                            className="h-9 px-4 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                          >
                            Xác nhận đã gửi trả hàng
                          </button>
                        </div>
                      )}

                      {order.status === 'COMPLETED' && (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="text-xs font-medium text-emerald-700 flex items-center gap-1.5">
                            <svg width="15" height="15" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                            </svg>
                            <span>Giao dịch đã hoàn tất thành công</span>
                          </span>
                          {onOpenReviews && (
                            <button
                              type="button"
                              onClick={onOpenReviews}
                              className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                            >
                              Đánh giá người bán
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* SELLER ACTIONS */}
                  {activeTab === 'SELL' && (
                    <>
                      {(order.status === 'PENDING_PAYMENT' || order.status === 'EXPIRED') && onSyncPayment && (
                        <button
                          type="button"
                          onClick={() => onSyncPayment(order.id)}
                          className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                        >
                          Kiểm tra thanh toán từ người mua
                        </button>
                      )}

                      {order.status === 'ESCROW_HOLDING' && (
                        <div className="w-full sm:w-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="text"
                            placeholder="Nhập mã vận đơn (VD: VN849201)"
                            value={trackingInputs[order.id] || ''}
                            onChange={(e) =>
                              setTrackingInputs((prev) => ({
                                ...prev,
                                [order.id]: e.target.value,
                              }))
                            }
                            className="h-9 px-3 text-xs bg-zinc-50 border border-zinc-200/90 rounded-lg focus:outline-none focus:border-zinc-800"
                          />
                          <button
                            type="button"
                            onClick={() => handleTrackingSubmit(order.id)}
                            className="h-9 px-4 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                          >
                            Xác nhận đã gửi hàng
                          </button>
                        </div>
                      )}

                      {order.status === 'SHIPPING' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-blue-700 font-medium">
                            Đang giao hàng (Mã vận đơn: <strong className="font-mono">{order.shippingTrackingCode}</strong>)
                          </span>
                          {onMarkDelivered && (
                            <button
                              type="button"
                              onClick={() => {
                                setPodOrderId(order.id);
                                setPodEvidenceUrls([]);
                                setPodError(null);
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-md shadow-xs transition-colors cursor-pointer"
                              title="Người bán báo phát thành công cần đính kèm ảnh bằng chứng POD"
                            >
                              Báo đã giao (Kèm ảnh bằng chứng POD)
                            </button>
                          )}
                        </div>
                      )}

                      {order.status === 'RETURNING' && (
                        <div className="flex items-center gap-2">
                          {onDisputeReturn && (
                            <button
                              type="button"
                              onClick={() => onDisputeReturn(order.id)}
                              className="px-3.5 py-2 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                            >
                              Báo hàng trả bị tráo/hỏng
                            </button>
                          )}
                          {onConfirmReturnReceived && (
                            <button
                              type="button"
                              onClick={() => onConfirmReturnReceived(order.id)}
                              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
                            >
                              Đã nhận lại hàng &amp; Đồng ý hoàn tiền
                            </button>
                          )}
                        </div>
                      )}

                      {order.status === 'COMPLETED' && (
                        <span className="text-xs font-semibold text-emerald-700">
                          Đã nhận tiền bán hàng vào ví (+{formatCurrency(order.sellerNetAmount)})
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {/* MODAL XÁC NHẬN PHÁT HÀNG KÈM BẰNG CHỨNG (POD) CHO NGƯỜI BÁN */}
      {podOrderId && (
        <Modal onClose={() => setPodOrderId(null)} label="Xác nhận hàng đã phát tới nơi" panelClassName="sm:max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <h3 className="font-bold text-sm text-zinc-900">Xác nhận hàng đã phát tới nơi (POD)</h3>
              <CloseButton onClick={() => setPodOrderId(null)} />
            </div>

            <div className="text-xs text-zinc-600 space-y-1.5 bg-amber-50 p-3 rounded-xl border border-amber-200/70">
              <p className="font-semibold text-amber-900">Yêu cầu bảo vệ người mua & người bán:</p>
              <p>Để chống gian lận báo phát khống, người bán vui lòng tải lên ảnh chụp màn hình bưu cục (GHN, ViettelPost...) báo <strong>"Đã giao thành công"</strong> hoặc ảnh biên lai/chữ ký shipper.</p>
            </div>

            {podError && (
              <div className="text-xs text-rose-700 bg-rose-50 p-2.5 rounded-lg border border-rose-200">
                {podError}
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-zinc-800">
                Ảnh bằng chứng phát hàng *
              </label>

              <label className="inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer transition-colors shadow-xs">
                <span>{isUploadingPod ? 'Đang tải lên...' : 'Chọn ảnh từ máy tính'}</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={isUploadingPod}
                  onChange={async (e) => {
                    const files = e.target.files;
                    if (!files || files.length === 0) return;
                    setIsUploadingPod(true);
                    setPodError(null);
                    try {
                      for (const f of Array.from(files)) {
                        const res = await apiClient.uploadFile(f, 'evidence');
                        if (res?.url) {
                          setPodEvidenceUrls((prev) => [...prev, res.url]);
                        }
                      }
                    } catch (err: unknown) {
                      setPodError(err instanceof Error ? err.message : 'Tải ảnh thất bại');
                    } finally {
                      setIsUploadingPod(false);
                      e.target.value = '';
                    }
                  }}
                  className="hidden"
                />
              </label>

              {podEvidenceUrls.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {podEvidenceUrls.map((url, idx) => (
                    <div key={idx} className="relative w-16 h-16 rounded-lg overflow-hidden border border-zinc-200 group">
                      <img src={url} alt="POD" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setPodEvidenceUrls((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute inset-0 bg-black/60 text-white text-xs opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity"
                      >
                        Xóa
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-zinc-100 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setPodOrderId(null)}
                className="px-3.5 py-2 text-zinc-600 hover:bg-zinc-100 rounded-lg font-medium cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={podEvidenceUrls.length === 0 || isUploadingPod}
                onClick={async () => {
                  if (podEvidenceUrls.length === 0) {
                    setPodError('Vui lòng tải lên ít nhất 1 ảnh bằng chứng phát hàng');
                    return;
                  }
                  if (podOrderId && onMarkDelivered) {
                    onMarkDelivered(podOrderId, podEvidenceUrls);
                    setPodOrderId(null);
                    setPodEvidenceUrls([]);
                  }
                }}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
              >
                Gửi bằng chứng & Bắt đầu 48h kiểm tra
              </button>
            </div>
        </Modal>
      )}
    </div>
  );
};

