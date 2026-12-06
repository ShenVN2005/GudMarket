import React, { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight, Play, Heart, Star, MessageCircle } from 'lucide-react';
import type { Product, User, SellerReviewsResponse } from '../api/types';
import { formatCurrency, PRODUCT_STATUS_LABELS } from '../api/types';
import { apiClient } from '../api/client';
import { isVideoUrl } from '../utils/media';

const CATEGORY_LABELS: Record<string, string> = {
  tech: 'Đồ điện tử & Công nghệ',
  furniture: 'Nội thất & Bàn ghế',
  kitchen: 'Đồ gia dụng & Nhà bếp',
  fashion: 'Thời trang & Phụ kiện',
  camera: 'Máy ảnh & Sưu tầm',
};

interface ProductDetailViewProps {
  productId: string;
  initialProduct?: Product | null;
  currentUser: User | null;
  isFavorited?: boolean;
  onToggleFavorite?: (product: Product) => void;
  onBack: () => void;
  onSelectCategory: (category: string) => void;
  onBuyProduct: (product: Product) => void;
  onChatWithSeller?: (product: Product) => void;
  onOpenMyListings: () => void;
}

export const ProductDetailView: React.FC<ProductDetailViewProps> = ({
  productId,
  initialProduct,
  currentUser,
  isFavorited = false,
  onToggleFavorite,
  onBack,
  onSelectCategory,
  onBuyProduct,
  onChatWithSeller,
  onOpenMyListings,
}) => {
  const [fetchedProduct, setFetchedProduct] = useState<Product | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [sellerReviews, setSellerReviews] = useState<SellerReviewsResponse | null>(null);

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
        if (isMounted) setNotFound(true);
      });

    return () => {
      isMounted = false;
    };
  }, [initialProduct, productId]);

  useEffect(() => {
    const sellerId = product?.sellerId;
    if (!sellerId) return;
    let isMounted = true;

    apiClient
      .getSellerReviews(sellerId, 1, 5)
      .then((res) => {
        if (isMounted) setSellerReviews(res);
      })
      .catch(() => {
        if (isMounted) setSellerReviews(null);
      });

    return () => {
      isMounted = false;
    };
  }, [product?.sellerId]);

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (!product && !notFound) {
    return (
      <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Đang tải chi tiết sản phẩm">
        <div className="h-4 w-56 bg-zinc-200/80 rounded" />
        <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-5 items-start">
          <div className="space-y-4">
            <div className="aspect-[4/3] bg-zinc-200/70 rounded-xl" />
            <div className="h-36 bg-zinc-200/60 rounded-xl" />
          </div>
          <div className="space-y-3 bg-white border border-zinc-200/80 rounded-xl p-5">
            <div className="h-6 w-3/4 bg-zinc-200/80 rounded" />
            <div className="h-8 w-40 bg-zinc-200/80 rounded" />
            <div className="h-20 bg-zinc-200/60 rounded-lg" />
            <div className="h-11 bg-zinc-200/80 rounded-lg" />
          </div>
        </div>
      </div>
    );
  }

  if (notFound || !product) {
    return (
      <div role="status" className="max-w-lg mx-auto my-10 bg-white rounded-xl border border-zinc-200/80 p-6 text-center space-y-3">
        <div className="w-10 h-10 mx-auto rounded-full bg-zinc-100 text-zinc-500 flex items-center justify-center">
          <svg width="20" height="20" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
          </svg>
        </div>
        <h1 className="text-base font-bold text-zinc-900">Không tìm thấy sản phẩm này</h1>
        <p className="text-xs text-zinc-500">
          Tin đăng đã bị người bán gỡ hoặc đường dẫn không hợp lệ — Quay lại trang chủ để xem sản phẩm khác.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="h-9 px-4 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
        >
          Quay lại trang chủ
        </button>
      </div>
    );
  }

  const categoryKey = product.category || 'tech';
  const categoryLabel = CATEGORY_LABELS[categoryKey] || 'Sản phẩm khác';
  const conditionLabel = product.condition === 'like_new' ? 'Còn như mới (95% – 99%)' : 'Đang dùng tốt, trầy nhẹ';
  const statusInfo = PRODUCT_STATUS_LABELS[product.status] || {
    label: product.status,
    badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  };
  const mediaItems = product.imageUrls.map((u) => u.trim()).filter(Boolean);
  const safeIdx = mediaItems.length > 0 ? Math.min(activeImageIdx, mediaItems.length - 1) : 0;
  const mainMedia = mediaItems[safeIdx] || '';
  const mainIsVideo = isVideoUrl(mainMedia);
  const isOwner = currentUser?.id === product.sellerId;
  const isAvailable = product.status === 'AVAILABLE';
  const sellerName = product.sellerName || 'Thành viên GudMarket';
  const sellerInitial = sellerName.split(' ').slice(-1)[0]?.[0]?.toUpperCase() || 'G';
  const postedDate = new Date(product.createdAt).toLocaleDateString('vi-VN');

  return (
    <div className="space-y-4">
      {/* Compact Breadcrumb Bar */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
        <button
          type="button"
          onClick={onBack}
          className="font-medium text-zinc-700 hover:text-zinc-900 transition-colors cursor-pointer"
        >
          Trang chủ
        </button>
        <span className="text-zinc-300" aria-hidden="true">/</span>
        <button
          type="button"
          onClick={() => onSelectCategory(categoryKey)}
          className="hover:text-zinc-900 transition-colors cursor-pointer"
        >
          {categoryLabel}
        </button>
        <span className="text-zinc-300" aria-hidden="true">/</span>
        <span className="text-zinc-900 font-medium truncate max-w-xs sm:max-w-md">{product.title}</span>
      </nav>

      {/* 2-Column 60% / 40% Desktop Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-5 items-start">
        {/* Left Column (~60%): Product Images/Videos + Detailed Description */}
        <div className="space-y-4 min-w-0">
          <div className="bg-white rounded-xl border border-zinc-200/80 p-3 space-y-2.5">
            <div className="aspect-[4/3] bg-zinc-100 rounded-lg overflow-hidden relative">
              {mainMedia ? (
                mainIsVideo ? (
                  <video
                    key={mainMedia}
                    src={mainMedia}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <img
                    src={mainMedia}
                    alt={product.title}
                    className={`w-full h-full object-cover ${product.status === 'SOLD' ? 'grayscale' : ''}`}
                  />
                )
              ) : (
                <div className="w-full h-full flex items-center justify-center text-xs text-zinc-400">
                  Chưa có hình ảnh hoặc video
                </div>
              )}

              {mediaItems.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveImageIdx((safeIdx - 1 + mediaItems.length) % mediaItems.length)}
                    aria-label="Xem mục trước"
                    className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white inline-flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveImageIdx((safeIdx + 1) % mediaItems.length)}
                    aria-label="Xem mục tiếp theo"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white inline-flex items-center justify-center backdrop-blur-xs transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/60 text-white text-[11px] font-medium tabular-nums backdrop-blur-sm">
                    {mainIsVideo ? 'Video · ' : ''}
                    {safeIdx + 1} / {mediaItems.length}
                  </span>
                </>
              )}
            </div>

            {mediaItems.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                {mediaItems.map((url, idx) => {
                  const itemIsVideo = isVideoUrl(url);
                  return (
                    <button
                      key={`${url}-${idx}`}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      aria-label={itemIsVideo ? `Xem video ${idx + 1}` : `Xem ảnh ${idx + 1}`}
                      className={`relative w-16 h-16 rounded-lg overflow-hidden border-2 flex-shrink-0 transition-all cursor-pointer ${
                        idx === safeIdx
                          ? 'border-emerald-700 ring-2 ring-emerald-700/15'
                          : 'border-zinc-200/80 opacity-75 hover:opacity-100'
                      }`}
                    >
                      {itemIsVideo ? (
                        <>
                          <video src={url} muted playsInline preload="metadata" className="w-full h-full object-cover bg-black" />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                            <span className="w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center">
                              <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                            </span>
                          </span>
                        </>
                      ) : (
                        <img src={url} alt={`${product.title} ${idx + 1}`} className="w-full h-full object-cover" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Detailed Description & Specs */}
          <section className="bg-white rounded-xl border border-zinc-200/80 p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-900">Mô tả chi tiết sản phẩm</h2>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-lg bg-zinc-50 border border-zinc-200/60 text-xs">
              <div>
                <dt className="text-zinc-500">Danh mục</dt>
                <dd className="font-medium text-zinc-900 truncate mt-0.5">{categoryLabel}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">Tình trạng</dt>
                <dd className="font-medium text-zinc-900 truncate mt-0.5">
                  {product.condition === 'like_new' ? 'Như mới' : 'Đang dùng tốt'}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Khu vực</dt>
                <dd className="font-medium text-zinc-900 truncate mt-0.5">{product.sellerLocation || 'Toàn quốc'}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">Ngày đăng</dt>
                <dd className="font-medium text-zinc-900 tabular-nums mt-0.5">{postedDate}</dd>
              </div>
            </dl>
            <p className="text-sm text-zinc-700 leading-relaxed whitespace-pre-line">
              {product.description}
            </p>
          </section>

          {/* Seller Reviews Section */}
          <section className="bg-white rounded-xl border border-zinc-200/80 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-900">Đánh giá về người bán</h2>
              {sellerReviews && sellerReviews.reviewCount > 0 && (
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                  <span className="tabular-nums">{sellerReviews.averageRating.toFixed(1)}</span>
                  <span className="text-zinc-500 font-normal">({sellerReviews.reviewCount} đánh giá)</span>
                </div>
              )}
            </div>

            {!sellerReviews || sellerReviews.items.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">
                Người bán này chưa có đánh giá nào từ người mua trước.
              </p>
            ) : (
              <div className="divide-y divide-zinc-100">
                {sellerReviews.items.map((rev) => (
                  <div key={rev.id} className="py-3 first:pt-1 last:pb-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-zinc-900 truncate">
                          {rev.reviewerName}
                        </span>
                        <div className="flex items-center gap-0.5" aria-label={`${rev.rating} sao`}>
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              className={`w-3 h-3 ${
                                star <= rev.rating
                                  ? 'fill-amber-400 text-amber-400'
                                  : 'text-zinc-200 fill-zinc-200'
                              }`}
                              aria-hidden="true"
                            />
                          ))}
                        </div>
                      </div>
                      <span className="text-[11px] text-zinc-400 tabular-nums flex-shrink-0">
                        {new Date(rev.createdAt).toLocaleDateString('vi-VN')}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 truncate">
                      Sản phẩm: {rev.productTitle}
                    </p>
                    {rev.comment && (
                      <p className="text-xs text-zinc-700 leading-relaxed whitespace-pre-line">
                        {rev.comment}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column (~40%, Sticky): Title, Price, Seller, Escrow Badge, Buy CTA */}
        <aside className="lg:sticky lg:top-20 space-y-3.5">
          <div className="bg-white rounded-xl border border-zinc-200/80 p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200/70 text-[11px] font-medium">
                  {conditionLabel}
                </span>
                <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${statusInfo.badgeClass}`}>
                  {statusInfo.label}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {onToggleFavorite && (
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(product)}
                    aria-pressed={isFavorited}
                    className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      isFavorited
                        ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                        : 'border-zinc-200/80 bg-zinc-50 hover:bg-zinc-100 text-zinc-700'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFavorited ? 'fill-current' : ''}`} aria-hidden="true" />
                    <span>{isFavorited ? 'Đã yêu thích' : 'Yêu thích'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="h-7 px-2.5 rounded-md border border-zinc-200/80 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-medium text-zinc-700 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <svg width="12" height="12" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
                  </svg>
                  <span>{copied ? 'Đã sao chép' : 'Sao chép liên kết'}</span>
                </button>
              </div>
            </div>

            <h1 className="text-lg sm:text-xl font-bold text-zinc-900 leading-snug tracking-tight">
              {product.title}
            </h1>

            <div className="flex items-baseline justify-between gap-3 py-1 border-y border-zinc-100">
              <span className="text-2xl sm:text-3xl font-bold text-amber-700 tabular-nums">
                {formatCurrency(product.price)}
              </span>
              <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200/60">
                Miễn phí bảo vệ 48h
              </span>
            </div>

            {/* Seller Info */}
            <div className="rounded-lg bg-zinc-50 border border-zinc-200/70 p-3 flex items-center gap-3 text-xs">
              <span className="w-9 h-9 rounded-full bg-zinc-900 text-white font-bold text-xs flex items-center justify-center flex-shrink-0">
                {sellerInitial}
              </span>
              <div className="space-y-0.5 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="font-semibold text-zinc-900 truncate">{sellerName}</p>
                  {sellerReviews && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-zinc-600 flex-shrink-0">
                      <Star className="w-3 h-3 fill-amber-400 text-amber-400" aria-hidden="true" />
                      {sellerReviews.reviewCount > 0 ? (
                        <span className="tabular-nums font-medium text-zinc-800">
                          {sellerReviews.averageRating.toFixed(1)} ({sellerReviews.reviewCount})
                        </span>
                      ) : (
                        <span>Chưa có đánh giá</span>
                      )}
                    </span>
                  )}
                </div>
                <p className="text-zinc-500 truncate">
                  {product.sellerLocation || 'Toàn quốc'} · Đăng {postedDate}
                </p>
              </div>
            </div>

            {/* Transaction Protection Badge & Summary */}
            <div className="rounded-lg bg-emerald-50/70 border border-emerald-200/80 p-3 space-y-2">
              <div className="flex items-center gap-2 text-emerald-900 font-semibold text-xs">
                <svg width="16" height="16" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" className="text-emerald-700 flex-shrink-0" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.75c0 5.592 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.57-.598-3.75h-.152c-3.196 0-6.1-1.249-8.25-3.286zm0 13.036h.008v.008H12v-.008z" />
                </svg>
                <span>Thanh toán đảm bảo · Giữ tiền hộ 48 giờ</span>
              </div>
              <ol className="space-y-1 text-[11px] text-emerald-950/80">
                <li>1. Sàn giữ hộ 100% tiền thanh toán, chưa chuyển ngay cho người bán.</li>
                <li>2. Sau khi nhận hàng, bạn có 48 giờ kiểm tra thực tế.</li>
                <li>3. Sai mô tả được hoàn tiền 100% về ví GudMarket.</li>
              </ol>
            </div>

            {/* Primary Action */}
            {isOwner ? (
              <div className="rounded-lg bg-zinc-50 border border-zinc-200/80 p-3 space-y-2">
                <p className="text-xs font-medium text-zinc-700">Đây là tin đăng của bạn</p>
                <button
                  type="button"
                  onClick={onOpenMyListings}
                  className="w-full h-10 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  Quản lý tin của tôi
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {!isAvailable ? (
                  <button
                    type="button"
                    disabled
                    className="w-full h-11 px-4 rounded-lg bg-zinc-100 text-zinc-500 border border-zinc-200 text-sm font-medium cursor-not-allowed"
                  >
                    Sản phẩm đang được giao dịch hoặc đã bán
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onBuyProduct(product)}
                    className="w-full h-11 px-5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold shadow-2xs transition-colors cursor-pointer"
                  >
                    Mua với thanh toán đảm bảo
                  </button>
                )}
                {onChatWithSeller && (
                  <button
                    type="button"
                    onClick={() => onChatWithSeller(product)}
                    className="w-full h-10 px-4 rounded-lg border border-emerald-700/30 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-800 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4" aria-hidden="true" />
                    <span>Chat với người bán</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
