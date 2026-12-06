import React, { useEffect, useState } from 'react';
import { ArrowLeft, Star, MessageSquareText } from 'lucide-react';
import type { PendingReviewOrder, SellerReview } from '../api/types';
import { formatCurrency } from '../api/types';
import { apiClient } from '../api/client';
import { Modal } from '../components/ui/Modal';
import { CloseButton } from '../components/ui/CloseButton';
import { useFeedback } from '../components/ui/feedback-context';

interface MyReviewsViewProps {
  onBackToMarketplace: () => void;
}

type ReviewTab = 'PENDING' | 'WRITTEN';

const RATING_LABELS: Record<number, string> = {
  1: 'Rất tệ',
  2: 'Không hài lòng',
  3: 'Bình thường',
  4: 'Hài lòng',
  5: 'Tuyệt vời',
};

export const MyReviewsView: React.FC<MyReviewsViewProps> = ({ onBackToMarketplace }) => {
  const feedback = useFeedback();
  const [activeTab, setActiveTab] = useState<ReviewTab>('PENDING');
  const [pendingOrders, setPendingOrders] = useState<PendingReviewOrder[]>([]);
  const [writtenReviews, setWrittenReviews] = useState<SellerReview[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Modal state for writing a review
  const [reviewingOrder, setReviewingOrder] = useState<PendingReviewOrder | null>(null);
  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [comment, setComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let isMounted = true;
    apiClient
      .getMyReviews()
      .then((data) => {
        if (!isMounted) return;
        setPendingOrders(data.pendingOrders);
        setWrittenReviews(data.writtenReviews);
      })
      .catch((err) => {
        if (isMounted) {
          feedback.error((err as Error).message || 'Không thể tải danh sách nhận xét.');
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [feedback]);

  const openReviewModal = (order: PendingReviewOrder) => {
    setReviewingOrder(order);
    setRating(5);
    setHoverRating(0);
    setComment('');
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingOrder) return;
    setIsSubmitting(true);
    try {
      const created = await apiClient.createReview({
        orderId: reviewingOrder.orderId,
        rating,
        comment: comment.trim(),
      });
      setPendingOrders((prev) => prev.filter((o) => o.orderId !== reviewingOrder.orderId));
      setWrittenReviews((prev) => [created, ...prev]);
      setReviewingOrder(null);
      setActiveTab('WRITTEN');
      feedback.success('Đã gửi đánh giá người bán thành công!');
    } catch (err) {
      feedback.error((err as Error).message || 'Không thể gửi đánh giá. Vui lòng thử lại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const displayStar = hoverRating || rating;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-200/80">
        <div>
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 transition-colors mb-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Quay lại trang chủ</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 tracking-tight">
            Nhận xét của tôi
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Đánh giá người bán dựa trên các đơn hàng bạn đã mua và hoàn tất giao dịch.
          </p>
        </div>

        {/* 2-Way Tab Switcher */}
        <div className="flex items-center bg-zinc-100 p-1 rounded-xl self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('PENDING')}
            className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              activeTab === 'PENDING'
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Chờ đánh giá ({pendingOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('WRITTEN')}
            className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              activeTab === 'WRITTEN'
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Đã đánh giá ({writtenReviews.length})
          </button>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="space-y-3 animate-pulse" aria-busy="true">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="bg-white rounded-2xl border border-zinc-200/80 p-5 h-28" />
          ))}
        </div>
      ) : activeTab === 'PENDING' ? (
        pendingOrders.length === 0 ? (
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-amber-50 mx-auto flex items-center justify-center text-amber-500">
              <Star className="w-6 h-6" aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold text-zinc-900">Không có đơn hàng nào đang chờ đánh giá</p>
            <p className="text-xs text-zinc-500 max-w-sm mx-auto">
              Sau khi bạn xác nhận đã nhận hàng và hoàn tất đơn mua, sản phẩm sẽ xuất hiện tại đây để bạn đánh giá người bán.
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
          <div className="space-y-3">
            {pendingOrders.map((order) => (
              <div
                key={order.orderId}
                className="bg-white border border-zinc-200/90 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-16 h-16 rounded-xl bg-zinc-100 border border-zinc-200/80 overflow-hidden flex-shrink-0">
                    {order.productImageUrl ? (
                      <img
                        src={order.productImageUrl}
                        alt={order.productTitle}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-400">
                        Không có ảnh
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span>
                        Mã đơn: <strong className="text-zinc-900 tabular-nums">GM{order.orderCode}</strong>
                      </span>
                      <span className="text-zinc-300">·</span>
                      <span className="tabular-nums">
                        Hoàn tất {new Date(order.completedAt).toLocaleDateString('vi-VN')}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-zinc-900 truncate">{order.productTitle}</p>
                    <p className="text-xs text-zinc-600">
                      Người bán: <strong className="text-zinc-900">{order.sellerName}</strong> ·{' '}
                      <span className="font-semibold text-amber-700 tabular-nums">
                        {formatCurrency(order.amount)}
                      </span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openReviewModal(order)}
                  className="h-9 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer flex-shrink-0 self-start sm:self-center"
                >
                  Đánh giá người bán
                </button>
              </div>
            ))}
          </div>
        )
      ) : writtenReviews.length === 0 ? (
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-zinc-100 mx-auto flex items-center justify-center text-zinc-400">
            <MessageSquareText className="w-6 h-6" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold text-zinc-900">Bạn chưa viết nhận xét nào</p>
          <p className="text-xs text-zinc-500 max-w-sm mx-auto">
            Các đánh giá bạn gửi cho người bán sẽ được lưu lại tại đây.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {writtenReviews.map((rev) => (
            <div
              key={rev.id}
              className="bg-white border border-zinc-200/90 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-100">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-zinc-500">
                    Người bán: <strong className="text-zinc-900">{rev.sellerName}</strong>
                  </span>
                  <span className="text-zinc-300">·</span>
                  <span className="text-zinc-500 tabular-nums">Mã đơn: GM{rev.orderCode}</span>
                </div>
                <span className="text-xs text-zinc-400 tabular-nums">
                  {new Date(rev.createdAt).toLocaleDateString('vi-VN')}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-lg bg-zinc-100 border border-zinc-200/80 overflow-hidden flex-shrink-0">
                  {rev.productImageUrl ? (
                    <img
                      src={rev.productImageUrl}
                      alt={rev.productTitle}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-400">
                      Ảnh
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium text-zinc-900 truncate">{rev.productTitle}</p>
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center gap-0.5" aria-label={`${rev.rating} sao`}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <Star
                          key={star}
                          className={`w-3.5 h-3.5 ${
                            star <= rev.rating
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-zinc-200 fill-zinc-200'
                          }`}
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                    <span className="text-xs font-medium text-zinc-600">
                      {RATING_LABELS[rev.rating] || ''}
                    </span>
                  </div>
                </div>
              </div>

              {rev.comment && (
                <p className="text-sm text-zinc-700 bg-zinc-50 rounded-xl px-3.5 py-2.5 border border-zinc-200/60 leading-relaxed whitespace-pre-line">
                  {rev.comment}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Review Modal */}
      {reviewingOrder && (
        <Modal
          onClose={() => {
            if (!isSubmitting) setReviewingOrder(null);
          }}
          label="Đánh giá người bán"
          panelClassName="max-w-md"
        >
          <form onSubmit={handleSubmitReview} className="p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900">Đánh giá người bán</h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Đơn hàng <strong className="text-zinc-800">GM{reviewingOrder.orderCode}</strong> ·{' '}
                  {reviewingOrder.sellerName}
                </p>
              </div>
              <CloseButton onClick={() => !isSubmitting && setReviewingOrder(null)} />
            </div>

            <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70 flex items-center gap-3">
              <div className="w-12 h-12 rounded-lg bg-zinc-100 overflow-hidden flex-shrink-0">
                {reviewingOrder.productImageUrl && (
                  <img
                    src={reviewingOrder.productImageUrl}
                    alt={reviewingOrder.productTitle}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-zinc-900 truncate">
                  {reviewingOrder.productTitle}
                </p>
                <p className="text-xs font-bold text-amber-700 tabular-nums mt-0.5">
                  {formatCurrency(reviewingOrder.amount)}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-zinc-700">
                Mức độ hài lòng của bạn
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    onClick={() => setRating(star)}
                    aria-label={`Chọn ${star} sao`}
                    className="p-1 cursor-pointer transition-transform hover:scale-110"
                  >
                    <Star
                      className={`w-7 h-7 ${
                        star <= displayStar
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-zinc-300 fill-zinc-100'
                      }`}
                    />
                  </button>
                ))}
                <span className="text-xs font-semibold text-zinc-700 ml-1">
                  {RATING_LABELS[displayStar]}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="seller-review-comment" className="text-xs font-semibold text-zinc-700">
                  Nhận xét về người bán &amp; sản phẩm (không bắt buộc)
                </label>
                <span className="text-[11px] text-zinc-400 tabular-nums">{comment.length}/1000</span>
              </div>
              <textarea
                id="seller-review-comment"
                rows={4}
                maxLength={1000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Chia sẻ trải nghiệm giao hàng, đóng gói, tình trạng sản phẩm thực tế..."
                className="w-full px-3 py-2 text-sm bg-zinc-50 border border-zinc-200/90 rounded-xl focus:outline-none focus:border-zinc-800 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setReviewingOrder(null)}
                className="h-9 px-4 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="h-9 px-5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? 'Đang gửi...' : 'Gửi đánh giá'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
