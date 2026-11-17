import React, { useState, useEffect } from 'react';
import type { Product, User } from '../api/types';
import { formatCurrency, PRODUCT_STATUS_LABELS } from '../api/types';
import { apiClient } from '../api/client';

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
  onBack: () => void;
  onSelectCategory: (category: string) => void;
  onBuyProduct: (product: Product) => void;
  onOpenMyListings: () => void;
}

export const ProductDetailView: React.FC<ProductDetailViewProps> = ({
  productId,
  initialProduct,
  currentUser,
  onBack,
  onSelectCategory,
  onBuyProduct,
  onOpenMyListings,
}) => {
  const [fetchedProduct, setFetchedProduct] = useState<Product | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [copied, setCopied] = useState(false);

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

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (!product && !notFound) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-5 w-64 bg-zinc-200/80 rounded-lg" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
          <div className="lg:col-span-7 aspect-[4/3] bg-zinc-200/70 rounded-2xl" />
          <div className="lg:col-span-5 space-y-4">
            <div className="h-8 w-3/4 bg-zinc-200/80 rounded-lg" />
            <div className="h-9 w-40 bg-zinc-200/80 rounded-lg" />
            <div className="h-28 bg-zinc-200/60 rounded-2xl" />
            <div className="h-12 bg-zinc-200/80 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (notFound || !product) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-zinc-200/80 p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 mx-auto rounded-full bg-zinc-100 text-zinc-500 flex items-center justify-center">
          <svg width="22" height="22" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
          </svg>
        </div>
        <h1 className="text-lg font-bold text-zinc-900">Không tìm thấy sản phẩm hoặc tin đăng đã bị gỡ</h1>
        <p className="text-sm text-zinc-500">
          Liên kết có thể đã hết hạn hoặc người bán đã gỡ tin khỏi GudMarket.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="h-10 px-5 bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium rounded-xl transition-colors cursor-pointer"
        >
          ← Quay lại chợ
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
  const images = product.imageUrls.length > 0 ? product.imageUrls : [''];
  const mainImage = images[activeImageIdx] || images[0];
  const isOwner = currentUser?.id === product.sellerId;
  const isAvailable = product.status === 'AVAILABLE';

  return (
    <div className="space-y-6">
      {/* Breadcrumb Bar */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-zinc-500">
        <button
          type="button"
          onClick={onBack}
          className="font-medium text-zinc-700 hover:text-zinc-900 transition-colors cursor-pointer"
        >
          ← Quay lại chợ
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

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left Column: Media Gallery */}
        <div className="lg:col-span-7 space-y-3">
          <div className="aspect-[4/3] bg-zinc-100 rounded-2xl overflow-hidden border border-zinc-200/80 relative">
            {mainImage ? (
              <img
                src={mainImage}
                alt={product.title}
                className={`w-full h-full object-cover ${product.status === 'SOLD' ? 'grayscale' : ''}`}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-sm text-zinc-400">
                Chưa có hình ảnh
              </div>
            )}
          </div>

          {product.imageUrls.length > 1 && (
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {product.imageUrls.map((url, idx) => (
                <button
                  key={`${url}-${idx}`}
                  type="button"
                  onClick={() => setActiveImageIdx(idx)}
                  aria-label={`Xem ảnh ${idx + 1}`}
                  className={`w-20 h-16 rounded-xl overflow-hidden border-2 flex-shrink-0 transition-all cursor-pointer ${
                    idx === activeImageIdx
                      ? 'border-zinc-900 ring-2 ring-zinc-900/10'
                      : 'border-zinc-200/80 opacity-75 hover:opacity-100'
                  }`}
                >
                  <img src={url} alt={`${product.title} ${idx + 1}`} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Info & Actions */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white rounded-2xl border border-zinc-200/80 p-5 sm:p-6 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-700 border border-zinc-200/70 text-xs font-medium">
                {conditionLabel}
              </span>
              <span className={`px-2.5 py-1 rounded-full border text-xs font-medium ${statusInfo.badgeClass}`}>
                {statusInfo.label}
              </span>
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 leading-snug tracking-tight">
              {product.title}
            </h1>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-2xl sm:text-3xl font-bold text-zinc-900 tabular-nums">
                {formatCurrency(product.price)}
              </span>
              <button
                type="button"
                onClick={handleCopyLink}
                className="h-8 px-3 rounded-lg border border-zinc-200/80 bg-zinc-50 hover:bg-zinc-100 text-xs font-medium text-zinc-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
                </svg>
                <span>{copied ? 'Đã chép link' : 'Sao chép link sản phẩm'}</span>
              </button>
            </div>

            {/* Seller Info */}
            <div className="rounded-xl bg-zinc-50 border border-zinc-200/70 p-3.5 flex items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5 min-w-0">
                <p className="font-semibold text-zinc-900 truncate">
                  Người bán: {product.sellerName || 'Thành viên GudMarket'}
                </p>
                <p className="text-zinc-500">
                  Khu vực: {product.sellerLocation || 'Toàn quốc'}
                </p>
              </div>
              <span className="text-zinc-500 flex-shrink-0 tabular-nums">
                Đăng {new Date(product.createdAt).toLocaleDateString('vi-VN')}
              </span>
            </div>

            {/* Action Area */}
            {!isAvailable ? (
              <button
                type="button"
                disabled
                className="w-full h-11 px-4 rounded-xl bg-zinc-100 text-zinc-500 border border-zinc-200 text-sm font-medium cursor-not-allowed"
              >
                Sản phẩm đang được giao dịch hoặc đã bán
              </button>
            ) : isOwner ? (
              <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 p-4 space-y-2.5">
                <p className="text-xs font-medium text-zinc-700">Đây là tin đăng của bạn</p>
                <button
                  type="button"
                  onClick={onOpenMyListings}
                  className="w-full h-10 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  Quản lý tin của tôi
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onBuyProduct(product)}
                className="w-full h-12 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
              >
                Mua ngay an toàn (Giữ tiền hộ 48h)
              </button>
            )}
          </div>

          {/* 48h Buyer Protection Box */}
          <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
              <span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
              <span>Bảo vệ người mua GudMarket 48h</span>
            </div>
            <ul className="space-y-2 text-xs text-emerald-950/80">
              <li className="flex items-start gap-2">
                <span className="font-bold text-emerald-700">1.</span>
                <span><strong>Giữ tiền hộ an toàn:</strong> Tiền được giữ trên sàn, không chuyển ngay cho người bán.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-emerald-700">2.</span>
                <span><strong>Kiểm tra 48 giờ:</strong> Nhận hàng xong bạn có 48 giờ dùng thử và đối chiếu mô tả.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-emerald-700">3.</span>
                <span><strong>Hoàn tiền 100% nếu sai mô tả:</strong> Dễ dàng gửi yêu cầu hoàn tiền kèm video mở hộp.</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Detailed Description Card */}
      <section className="bg-white rounded-2xl border border-zinc-200/80 p-5 sm:p-6 space-y-3">
        <h2 className="text-base font-semibold text-zinc-900">Mô tả chi tiết sản phẩm</h2>
        <p className="text-sm text-zinc-700 leading-relaxed whitespace-pre-line">
          {product.description}
        </p>
      </section>
    </div>
  );
};
