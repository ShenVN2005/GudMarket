import React, { useState, useEffect, useRef } from 'react';
import type { Product, Order, User } from '../api/types';
import { formatCurrency } from '../api/types';
import { apiClient } from '../api/client';
import { CountdownTimer } from '../components/CountdownTimer';
import { useFeedback } from '../components/ui/feedback-context';
import { getPrimaryMedia } from '../utils/media';

type CheckoutStep = 'CONFIRM' | 'VIETQR_PAYMENT' | 'ESCROW_CONFIRMED';

interface CheckoutViewProps {
  productId: string;
  orderId?: string;
  initialProduct?: Product | null;
  existingOrder?: Order | null;
  currentUser: User;
  onBackToProduct: (product?: Product | null) => void;
  onOpenOrders: () => void;
  onBackToMarketplace: () => void;
  onOrderUpdated: () => Promise<void> | void;
}

export const CheckoutView: React.FC<CheckoutViewProps> = ({
  productId,
  orderId,
  initialProduct,
  existingOrder,
  currentUser,
  onBackToProduct,
  onOpenOrders,
  onBackToMarketplace,
  onOrderUpdated,
}) => {
  const feedback = useFeedback();
  const [fetchedProduct, setFetchedProduct] = useState<Product | null>(null);
  const [productError, setProductError] = useState(false);

  const [activeOrder, setActiveOrder] = useState<Order | null>(existingOrder || null);
  const [step, setStep] = useState<CheckoutStep>(() => {
    if (!existingOrder) return 'CONFIRM';
    return existingOrder.status === 'PENDING_PAYMENT' ? 'VIETQR_PAYMENT' : 'ESCROW_CONFIRMED';
  });

  const [recipientName, setRecipientName] = useState(currentUser.fullName || '');
  const [recipientPhone, setRecipientPhone] = useState('0901 234 567');
  const [shippingAddress, setShippingAddress] = useState(
    'Số 1 Đại Cồ Việt, Phường Bách Khoa, Quận Hai Bà Trưng, Hà Nội'
  );
  const [paymentMethod, setPaymentMethod] = useState<'VIETQR' | 'WALLET'>('VIETQR');
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [isCheckingPayment, setIsCheckingPayment] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [livePaymentInfo, setLivePaymentInfo] = useState<{
    qrUrl: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
    description: string;
  } | null>(null);

  const onOrderUpdatedRef = useRef(onOrderUpdated);
  useEffect(() => {
    onOrderUpdatedRef.current = onOrderUpdated;
  }, [onOrderUpdated]);

  const product = initialProduct || fetchedProduct;

  useEffect(() => {
    if (initialProduct || !productId) return;
    let isMounted = true;

    apiClient
      .getProduct(productId)
      .then((res) => {
        if (isMounted) setFetchedProduct(res);
      })
      .catch(() => {
        if (isMounted) setProductError(true);
      });

    return () => {
      isMounted = false;
    };
  }, [initialProduct, productId]);

  useEffect(() => {
    if (step !== 'VIETQR_PAYMENT' || !activeOrder?.id || livePaymentInfo) return;
    let isMounted = true;

    apiClient
      .createPaymentLink(activeOrder.id)
      .then((link) => {
        if (isMounted && link) setLivePaymentInfo(link);
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [step, activeOrder?.id, livePaymentInfo]);

  useEffect(() => {
    if (step !== 'VIETQR_PAYMENT' || !activeOrder?.id) return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const backoffDelays = [5000, 8000, 12000, 15000];
    let attempt = 0;

    const scheduleNext = () => {
      if (cancelled) return;
      const delay = backoffDelays[Math.min(attempt, backoffDelays.length - 1)];
      timerId = setTimeout(pollOnce, delay);
    };

    const pollOnce = async () => {
      if (cancelled) return;
      if (document.hidden) {
        scheduleNext();
        return;
      }

      try {
        const synced = await apiClient.syncPayment(activeOrder.id);
        if (!cancelled && synced && (synced.status === 'ESCROW_HOLDING' || synced.status === 'COMPLETED')) {
          setActiveOrder(synced);
          setStep('ESCROW_CONFIRMED');
          await onOrderUpdatedRef.current();
          return;
        }
      } catch {
        // Ignore polling failures until transfer clears
      }

      attempt += 1;
      scheduleNext();
    };

    const handleVisibility = () => {
      if (!document.hidden && !cancelled) {
        if (timerId) clearTimeout(timerId);
        attempt = 0;
        timerId = setTimeout(pollOnce, 1000);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [step, activeOrder?.id]);

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    setCopyFeedback(label);
    setTimeout(() => setCopyFeedback(null), 1500);
  };

  const handleConfirmOrder = async () => {
    if (!product) return;
    if (!recipientName.trim() || !recipientPhone.trim() || !shippingAddress.trim()) {
      feedback.error('Vui lòng nhập đầy đủ thông tin nhận hàng (Họ tên, SĐT, Địa chỉ)!');
      return;
    }

    setIsProcessingPayment(true);
    try {
      const created = await apiClient.createOrder(product.id, {
        recipientName: recipientName.trim(),
        recipientPhone: recipientPhone.trim(),
        shippingAddress: shippingAddress.trim(),
      });

      const newOrder: Order = {
        id: created.id,
        orderCode: created.orderCode,
        productId: product.id,
        productTitle: product.title,
        productImageUrl: getPrimaryMedia(product.imageUrls).url,
        buyerId: currentUser.id,
        sellerId: product.sellerId,
        sellerName: product.sellerName,
        recipientName: recipientName.trim(),
        recipientPhone: recipientPhone.trim(),
        shippingAddress: shippingAddress.trim(),
        amount: product.price,
        platformFee: Math.floor((product.price * 5) / 100),
        sellerNetAmount: product.price - Math.floor((product.price * 5) / 100),
        status: 'PENDING_PAYMENT',
        deadlineAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (paymentMethod === 'WALLET') {
        await apiClient.payWithWallet(created.id);
        newOrder.status = 'ESCROW_HOLDING';
        newOrder.deadlineAt = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
        setActiveOrder(newOrder);
        setStep('ESCROW_CONFIRMED');
        await onOrderUpdatedRef.current();
      } else {
        setActiveOrder(newOrder);
        const link = await apiClient.createPaymentLink(created.id);
        if (link) setLivePaymentInfo(link);
        setStep('VIETQR_PAYMENT');
        await onOrderUpdatedRef.current();
      }
    } catch (err: unknown) {
      feedback.error(err instanceof Error ? err.message : 'Không thể thực hiện đơn hàng');
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const handlePaidConfirmation = async () => {
    if (!activeOrder?.id) return;
    setIsCheckingPayment(true);
    try {
      const synced = await apiClient.syncPayment(activeOrder.id);
      if (synced) {
        setActiveOrder(synced);
        setStep('ESCROW_CONFIRMED');
        await onOrderUpdatedRef.current();
      }
    } catch (err: unknown) {
      feedback.error(
        err instanceof Error
          ? err.message
          : 'Chưa ghi nhận thanh toán. Nếu bạn vừa chuyển khoản, vui lòng thử lại sau vài giây.'
      );
    } finally {
      setIsCheckingPayment(false);
    }
  };

  if (!product && !productError && !activeOrder) {
    return (
      <div className="max-w-5xl mx-auto space-y-6 animate-pulse">
        <div className="h-10 bg-zinc-200/70 rounded-xl w-80" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-96 bg-zinc-200/60 rounded-2xl" />
          <div className="lg:col-span-5 h-72 bg-zinc-200/70 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (productError && !activeOrder) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-zinc-200/80 p-8 text-center space-y-4">
        <h1 className="text-lg font-bold text-zinc-900">Không tải được thông tin sản phẩm</h1>
        <p className="text-sm text-zinc-500">Sản phẩm đã bị gỡ hoặc đường dẫn không còn hiệu lực — Quay lại trang chủ để xem sản phẩm khác.</p>
        <button
          type="button"
          onClick={onBackToMarketplace}
          className="h-10 px-5 bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium rounded-xl transition-colors cursor-pointer"
        >
          Quay lại trang chủ
        </button>
      </div>
    );
  }

  if (product && currentUser.id === product.sellerId && !activeOrder && !orderId) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-amber-200 p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 mx-auto rounded-full bg-amber-50 text-amber-700 flex items-center justify-center">
          <svg width="22" height="22" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
        </div>
        <h1 className="text-lg font-bold text-zinc-900">Bạn không thể tự mua sản phẩm của chính mình</h1>
        <p className="text-sm text-zinc-500">
          Tin đăng <strong>{product.title}</strong> thuộc về tài khoản của bạn ({currentUser.email}).
        </p>
        <button
          type="button"
          onClick={() => onBackToProduct(product)}
          className="h-10 px-5 bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium rounded-xl transition-colors cursor-pointer"
        >
          Quay lại sản phẩm
        </button>
      </div>
    );
  }

  const displayTitle = product?.title || activeOrder?.productTitle || 'Đơn hàng GudMarket';
  const displayImage = getPrimaryMedia(product?.imageUrls).url || activeOrder?.productImageUrl || '';
  const displayPrice = product?.price ?? activeOrder?.amount ?? 0;
  const displaySellerName = product?.sellerName || activeOrder?.sellerName || 'Người bán GudMarket';
  const displayLocation = product?.sellerLocation || 'Toàn quốc';
  const hasEnoughBalance = currentUser.balance >= displayPrice;
  const stepIndex = step === 'CONFIRM' ? 0 : step === 'VIETQR_PAYMENT' ? 1 : 2;
  const isCompleted = activeOrder?.status === 'COMPLETED';

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header & Back link */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => (orderId ? onOpenOrders() : onBackToProduct(product))}
          className="text-xs sm:text-sm font-medium text-zinc-600 hover:text-zinc-900 transition-colors cursor-pointer"
        >
          {orderId ? 'Quay lại Đơn hàng' : 'Quay lại sản phẩm'}
        </button>

        {/* 3-Step Progress Bar */}
        <ol className="flex items-center gap-2 text-xs">
          {[
            '1. Xác nhận đơn hàng',
            '2. Thanh toán',
            '3. GudMarket giữ tiền hộ',
          ].map((label, idx) => {
            const isCurrent = idx === stepIndex;
            const isDone = idx < stepIndex;
            return (
              <li
                key={label}
                className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                  isCurrent
                    ? 'bg-zinc-900 text-white'
                    : isDone
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                    : 'bg-zinc-100 text-zinc-500'
                }`}
              >
                {label}
              </li>
            );
          })}
        </ol>
      </div>

      {/* STEP 1: CONFIRM */}
      {step === 'CONFIRM' && product && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Left 7 Cols */}
          <div className="lg:col-span-7 space-y-5">
            {/* Recipient Form */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-base font-semibold text-zinc-900">Thông tin nhận hàng</h1>
                <span className="text-xs font-medium text-emerald-700">Miễn phí vận chuyển</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="checkout-name" className="block text-xs font-medium text-zinc-600 mb-1">
                    Họ tên người nhận *
                  </label>
                  <input
                    id="checkout-name"
                    type="text"
                    required
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    placeholder="Họ và tên người nhận"
                    className="w-full h-10 px-3 text-sm bg-zinc-50 border border-zinc-200 rounded-xl focus:bg-white focus:outline-none focus:border-zinc-900"
                  />
                </div>
                <div>
                  <label htmlFor="checkout-phone" className="block text-xs font-medium text-zinc-600 mb-1">
                    Số điện thoại *
                  </label>
                  <input
                    id="checkout-phone"
                    type="tel"
                    required
                    value={recipientPhone}
                    onChange={(e) => setRecipientPhone(e.target.value)}
                    placeholder="0901234567"
                    className="w-full h-10 px-3 text-sm bg-zinc-50 border border-zinc-200 rounded-xl focus:bg-white focus:outline-none focus:border-zinc-900 tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="checkout-address" className="block text-xs font-medium text-zinc-600 mb-1">
                  Địa chỉ giao hàng chi tiết *
                </label>
                <input
                  id="checkout-address"
                  type="text"
                  required
                  value={shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành..."
                  className="w-full h-10 px-3 text-sm bg-zinc-50 border border-zinc-200 rounded-xl focus:bg-white focus:outline-none focus:border-zinc-900"
                />
              </div>
            </section>

            {/* Payment Method Selector */}
            <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 sm:p-6 space-y-3">
              <h2 className="text-base font-semibold text-zinc-900">Phương thức thanh toán</h2>
              <div className="space-y-2.5">
                <label
                  className={`flex items-start gap-3 p-4 rounded-xl border-2 transition-colors cursor-pointer ${
                    paymentMethod === 'VIETQR'
                      ? 'border-zinc-900 bg-zinc-50/60'
                      : 'border-zinc-200/80 bg-white hover:border-zinc-300'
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
                      <strong className="font-medium text-zinc-900">Chuyển khoản nhanh qua mã VietQR</strong>
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-zinc-900 text-white">
                        Khuyên dùng
                      </span>
                    </span>
                    <span className="block text-xs text-zinc-500 mt-0.5">
                      Quét mã bằng ứng dụng ngân hàng bất kỳ, tự động xác nhận tức thì
                    </span>
                  </span>
                </label>

                <label
                  className={`flex items-start gap-3 p-4 rounded-xl border transition-colors ${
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
                      <strong className={`font-medium ${hasEnoughBalance ? 'text-zinc-900' : 'text-zinc-500'}`}>
                        Số dư ví GudMarket
                      </strong>
                      <span className="text-xs font-semibold text-zinc-700 tabular-nums">
                        {formatCurrency(currentUser.balance)}
                      </span>
                    </span>
                    {hasEnoughBalance ? (
                      <span className="block text-xs text-emerald-700 mt-0.5 font-medium">
                        Đủ số dư. Tiền sẽ được trừ vào ví và giữ hộ an toàn trên sàn.
                      </span>
                    ) : (
                      <span className="block text-xs font-medium text-amber-800 mt-0.5 tabular-nums">
                        Không đủ số dư ví ({formatCurrency(currentUser.balance)} &lt; {formatCurrency(displayPrice)}). Vui lòng chọn VietQR.
                      </span>
                    )}
                  </span>
                </label>
              </div>
            </section>

            {/* 4-Step Protection Timeline */}
            <section className="rounded-2xl bg-white border border-zinc-200/80 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900">
                  Quy trình giữ tiền hộ 48 giờ
                </h2>
                <span className="text-xs font-medium text-emerald-700">GudMarket giữ tiền hộ bạn</span>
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
                  <p className="text-zinc-600"><strong className="font-medium text-zinc-900">Chuyển tiền cho người bán.</strong> Nếu hàng đúng mô tả, GudMarket chuyển tiền khi bạn xác nhận hoặc sau 48 giờ.</p>
                </li>
              </ol>
            </section>
          </div>

          {/* Right 5 Cols: Sticky Summary */}
          <aside className="lg:col-span-5 lg:sticky lg:top-24 bg-white rounded-2xl border border-zinc-200/80 p-5 sm:p-6 space-y-5 shadow-xs">
            <h2 className="text-base font-semibold text-zinc-900">Tóm tắt đơn hàng</h2>

            <div className="flex gap-3.5 items-start">
              {displayImage && (
                <img
                  src={displayImage}
                  alt={displayTitle}
                  className="w-20 h-16 rounded-xl object-cover bg-zinc-100 border border-zinc-200/80 flex-shrink-0"
                />
              )}
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-zinc-900 line-clamp-2">{displayTitle}</h3>
                <p className="text-xs text-zinc-500 mt-1">
                  {displaySellerName} · {displayLocation}
                </p>
              </div>
            </div>

            <dl className="border-t border-b border-zinc-100 py-3.5 space-y-2 text-xs sm:text-sm">
              <div className="flex items-center justify-between text-zinc-600">
                <dt>Giá sản phẩm</dt>
                <dd className="font-medium text-zinc-900 tabular-nums">{formatCurrency(displayPrice)}</dd>
              </div>
              <div className="flex items-center justify-between text-zinc-600">
                <dt>Phí vận chuyển</dt>
                <dd className="font-medium text-emerald-700">Miễn phí</dd>
              </div>
            </dl>

            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-zinc-600">Tổng thanh toán</span>
              <span className="text-xl font-bold text-zinc-900 tabular-nums">{formatCurrency(displayPrice)}</span>
            </div>

            <button
              type="button"
              disabled={isProcessingPayment || product.status !== 'AVAILABLE'}
              onClick={handleConfirmOrder}
              className="w-full h-11 px-4 text-sm font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              {isProcessingPayment
                ? 'Đang xử lý...'
                : product.status !== 'AVAILABLE'
                ? 'Sản phẩm hiện không còn mở bán'
                : paymentMethod === 'WALLET'
                ? 'Thanh toán ngay bằng Số dư ví'
                : 'Tạo mã VietQR thanh toán'}
            </button>
          </aside>
        </div>
      )}

      {/* STEP 2: VIETQR PAYMENT */}
      {step === 'VIETQR_PAYMENT' && activeOrder && (
        <section className="max-w-2xl mx-auto bg-white rounded-2xl border border-zinc-200/80 p-6 sm:p-8 space-y-6 shadow-xs">
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-zinc-50 border border-zinc-200/80">
            <div>
              <p className="text-xs font-semibold text-zinc-900">
                Đang giữ sản phẩm cho bạn · Mã đơn GM{activeOrder.orderCode}
              </p>
              <p className="text-xs text-zinc-600 mt-0.5">Mã thanh toán tự động hết hạn sau</p>
            </div>
            <CountdownTimer
              deadlineAt={activeOrder.deadlineAt}
              className="px-3 py-1.5 rounded-lg bg-white border border-zinc-200/80 text-base font-bold text-zinc-900 tabular-nums shadow-2xs"
            />
          </div>

          <div className="flex flex-col items-center gap-2.5">
            <div className="p-4 bg-white rounded-2xl border border-zinc-200/80 shadow-xs flex items-center justify-center">
              {livePaymentInfo?.qrUrl ? (
                <img
                  src={livePaymentInfo.qrUrl}
                  alt="Mã VietQR thanh toán"
                  className="w-56 h-56 object-contain rounded-lg"
                />
              ) : (
                <div className="w-56 h-56 rounded-lg bg-zinc-50 flex items-center justify-center text-xs text-zinc-500 text-center px-4">
                  Đang tạo mã VietQR thanh toán...
                </div>
              )}
            </div>
            <p className="text-xs text-zinc-500 text-center">
              Quét bằng ứng dụng ngân hàng bất kỳ (tự động điền STK &amp; số tiền)
            </p>
          </div>

          <dl className="rounded-xl border border-zinc-200/80 divide-y divide-zinc-200/80 text-xs sm:text-sm bg-white">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="text-zinc-500">Ngân hàng thụ hưởng</dt>
              <dd className="font-medium text-zinc-900">
                {livePaymentInfo?.bankName || 'Đang tải...'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="text-zinc-500">Số tài khoản</dt>
              <dd className="flex items-center gap-2">
                <span className="font-semibold text-zinc-900 tabular-nums">
                  {livePaymentInfo?.accountNumber || '—'}
                </span>
                <button
                  type="button"
                  disabled={!livePaymentInfo?.accountNumber}
                  onClick={() => livePaymentInfo?.accountNumber && copyToClipboard(livePaymentInfo.accountNumber, 'acc')}
                  className="px-2 py-1 text-[11px] font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {copyFeedback === 'acc' ? 'Đã chép' : 'Sao chép'}
                </button>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="text-zinc-500">Chủ tài khoản</dt>
              <dd className="font-medium text-zinc-900">
                {livePaymentInfo?.accountName || 'Đang tải...'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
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
            <div className="flex items-center justify-between gap-4 px-4 py-3 bg-emerald-50/40">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={onOpenOrders}
              className="h-11 px-4 text-sm font-medium text-zinc-700 bg-white border border-zinc-200/80 hover:bg-zinc-100 rounded-xl transition-colors cursor-pointer"
            >
              Xem trong Đơn hàng
            </button>
            <button
              type="button"
              disabled={isCheckingPayment}
              onClick={handlePaidConfirmation}
              className="h-11 px-4 text-sm font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              {isCheckingPayment ? 'Đang kiểm tra giao dịch...' : 'Tôi đã chuyển khoản'}
            </button>
          </div>
        </section>
      )}

      {/* STEP 3: ESCROW CONFIRMED */}
      {step === 'ESCROW_CONFIRMED' && activeOrder && (
        <section className="max-w-2xl mx-auto bg-white rounded-2xl border border-zinc-200/80 p-6 sm:p-8 space-y-6 shadow-xs">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
                <span>Đã thanh toán • Chờ người bán gửi hàng</span>
              </span>
              <span className="text-zinc-400">·</span>
              <span className="text-zinc-500 font-medium">
                Mã đơn <strong className="text-zinc-900 tabular-nums">GM{activeOrder.orderCode}</strong>
              </span>
            </div>
            <h1 className="text-2xl font-bold text-zinc-900 text-balance">
              GudMarket đang giữ hộ {formatCurrency(activeOrder.amount)}
            </h1>
            <p className="text-sm text-zinc-600 leading-relaxed">
              Kiểm tra hàng thoải mái trong 48 giờ sau khi nhận. Nếu hàng đúng mô tả, GudMarket sẽ chuyển tiền cho người bán.
            </p>
          </div>

          {/* 3-Node Stepper */}
          <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 px-4 pt-5 pb-3.5 space-y-2">
            <div className="relative h-10 flex items-center">
              <div className="w-full mx-[16.666%] h-2 bg-zinc-100 rounded-full overflow-hidden" aria-hidden="true">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all duration-500"
                  style={{ width: isCompleted ? '100%' : '50%' }}
                />
              </div>
              <span
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 bg-emerald-700 text-white text-sm font-bold px-3.5 py-1.5 rounded-full shadow-md ring-4 ring-emerald-50 tabular-nums whitespace-nowrap transition-all duration-500 leading-none"
                style={{
                  left: isCompleted ? '83.333%' : '50%',
                }}
              >
                {formatCurrency(activeOrder.amount)}
              </span>
            </div>
            <div className="grid grid-cols-3 mt-2 text-center text-xs">
              <span className="text-zinc-500">Bạn thanh toán</span>
              <span className={!isCompleted ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>GudMarket giữ hộ</span>
              <span className={isCompleted ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>Người bán nhận tiền</span>
            </div>
          </div>

          {/* 72h Shipping Countdown */}
          <div className="rounded-xl border border-zinc-200/80 p-4 flex items-center justify-between gap-4 bg-white">
            <div>
              <p className="text-xs font-semibold text-zinc-900">
                Thời gian để người bán gửi hàng
              </p>
              <p className="text-xs text-zinc-500 mt-1">
                Nếu sau 72 giờ người bán chưa gửi hàng, GudMarket hoàn lại 100% tiền cho bạn
              </p>
            </div>
            <CountdownTimer
              deadlineAt={activeOrder.deadlineAt}
              className="text-xl font-bold text-zinc-900 tabular-nums flex-shrink-0"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onBackToMarketplace}
              className="h-11 px-4 text-sm font-medium text-zinc-700 bg-white border border-zinc-200/80 hover:bg-zinc-100 rounded-xl transition-colors cursor-pointer"
            >
              Quay lại trang chủ
            </button>
            <button
              type="button"
              onClick={onOpenOrders}
              className="h-11 px-4 text-sm font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl shadow-xs transition-colors cursor-pointer"
            >
              Xem trong mục Đơn hàng
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
