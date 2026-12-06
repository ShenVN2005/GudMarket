import React, { useState, useEffect, useMemo } from 'react';
import { ShieldCheck, Wallet, Flame, Armchair, Zap, Plus, Laptop, CookingPot, Shirt, Camera } from 'lucide-react';
import type { Product } from '../api/types';
import { formatCurrency } from '../api/types';
import { removeVietnameseTones } from '../constants/locations';
import { ProductCard } from '../components/ProductCard';
import { SearchableLocationSelect } from '../components/SearchableLocationSelect';
import { CATALOG_CATEGORIES, PRICE_PRESETS } from '../utils/routing';
import { getPrimaryMedia } from '../utils/media';

interface MarketplaceViewProps {
  products: Product[];
  isLoadingProducts: boolean;
  isDefaultHome: boolean;
  hasActiveFilters: boolean;
  searchTerm: string;
  activeCategory: string;
  selectedLocation: string;
  selectedConditions: string[];
  minPrice: number | null;
  maxPrice: number | null;
  sortBy: 'newest' | 'price_asc' | 'price_desc';
  onSelectProduct: (product: Product) => void;
  onEnterFilterCategory: (categoryId: string) => void;
  onSelectCategory: (categoryId: string) => void;
  onEnterFilterCondition: (conditionId: string) => void;
  onSetConditions: React.Dispatch<React.SetStateAction<string[]>>;
  onSelectLocation: (location: string) => void;
  onPriceRangeChange: (min: number | null, max: number | null) => void;
  onSortChange: (sort: 'newest' | 'price_asc' | 'price_desc') => void;
  onResetFilters: () => void;
  onGoHome: () => void;
  onOpenSell: () => void;
  onEnterFilterBrowse: () => void;
  favoriteIds?: Set<string>;
  onToggleFavorite?: (product: Product) => void;
}

const HOME_CATEGORY_TILES = [
  {
    id: 'tech',
    name: 'Điện tử & Công nghệ',
    iconBgClass: 'bg-blue-50 text-blue-600',
    iconPath:
      'M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25',
  },
  {
    id: 'furniture',
    name: 'Nội thất & Bàn ghế',
    iconBgClass: 'bg-amber-50 text-amber-600',
    iconPath:
      'M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z',
  },
  {
    id: 'kitchen',
    name: 'Gia dụng & Nhà bếp',
    iconBgClass: 'bg-orange-50 text-orange-600',
    iconPath:
      'M15.362 5.214A8.252 8.252 0 0112 21 8.25 8.25 0 016.038 7.048 8.287 8.287 0 009 9.6a8.983 8.983 0 013.361-6.867 8.21 8.21 0 003 2.48z',
  },
  {
    id: 'fashion',
    name: 'Thời trang & Phụ kiện',
    iconBgClass: 'bg-rose-50 text-rose-600',
    iconPath:
      'M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z',
  },
  {
    id: 'camera',
    name: 'Máy ảnh & Sưu tầm',
    iconBgClass: 'bg-purple-50 text-purple-600',
    iconPath:
      'M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z',
  },
] as const;

export const MarketplaceView: React.FC<MarketplaceViewProps> = ({
  products,
  isLoadingProducts,
  isDefaultHome,
  hasActiveFilters,
  searchTerm,
  activeCategory,
  selectedLocation,
  selectedConditions,
  minPrice,
  maxPrice,
  sortBy,
  onSelectProduct,
  onEnterFilterCategory,
  onSelectCategory,
  onEnterFilterCondition,
  onSetConditions,
  onSelectLocation,
  onPriceRangeChange,
  onSortChange,
  onResetFilters,
  onGoHome,
  onOpenSell,
  onEnterFilterBrowse,
  favoriteIds,
  onToggleFavorite,
}) => {
  const [heroSlide, setHeroSlide] = useState(0);
  const [homeCategory, setHomeCategory] = useState<string>('all');
  const [homeFeedTab, setHomeFeedTab] = useState<'for_you' | 'newest'>('for_you');
  const committedKey = `${minPrice ?? ''}:${maxPrice ?? ''}`;
  const [draftPrice, setDraftPrice] = useState<{ key: string; min: string; max: string }>({
    key: committedKey,
    min: minPrice !== null ? String(minPrice) : '',
    max: maxPrice !== null ? String(maxPrice) : '',
  });

  const minPriceInput =
    draftPrice.key === committedKey ? draftPrice.min : minPrice !== null ? String(minPrice) : '';
  const maxPriceInput =
    draftPrice.key === committedKey ? draftPrice.max : maxPrice !== null ? String(maxPrice) : '';

  const availableProducts = useMemo(
    () => products.filter((p) => p.status === 'AVAILABLE'),
    [products]
  );

  const likeNewShowcase = useMemo(
    () => availableProducts.filter((p) => (p.condition || 'good') === 'like_new').slice(0, 4),
    [availableProducts]
  );

  const heroSlides = useMemo(() => {
    const techItems = availableProducts.filter((p) => ['tech', 'camera'].includes(p.category || 'tech'));
    const techImgs = (techItems.length >= 2 ? techItems : availableProducts).slice(0, 2);
    const minTechPrice = techItems.length > 0 ? Math.min(...techItems.map((p) => p.price)) : 1_650_000;

    const furnitureItems = availableProducts.filter((p) => (p.category || 'tech') === 'furniture');
    const furnitureImgs = (furnitureItems.length > 0 ? furnitureItems : availableProducts).slice(0, 2);
    const minFurniturePrice = furnitureItems.length > 0 ? Math.min(...furnitureItems.map((p) => p.price)) : 1_200_000;

    return [
      {
        id: 'tech',
        category: 'tech',
        bgClass: 'bg-gradient-to-r from-zinc-900 via-emerald-950 to-teal-900 text-white',
        badgeIcon: 'zap' as const,
        badge: 'DEAL CÔNG NGHỆ LƯỚT',
        badgeClass: 'bg-amber-400 text-emerald-950',
        title: 'Nâng cấp góc máy — Tiết kiệm tới 40%',
        desc: 'Bàn phím cơ, MacBook, Tai nghe, Máy ảnh còn như mới 99%.',
        ctaLabel: 'Khám phá ngay',
        ctaClass: 'bg-amber-400 hover:bg-amber-300 text-emerald-950',
        priceLabel: `Từ ${formatCurrency(minTechPrice)}`,
        images: techImgs,
      },
      {
        id: 'furniture',
        category: 'furniture',
        bgClass: 'bg-gradient-to-r from-amber-900 via-stone-900 to-zinc-800 text-white',
        badgeIcon: 'armchair' as const,
        badge: 'NỘI THẤT & GÓC LÀM VIỆC',
        badgeClass: 'bg-orange-400 text-zinc-950',
        title: 'Dọn phòng đón đồ mới — Sofa & Bàn làm việc giá hời',
        desc: 'Sofa nỉ, bàn ghế làm việc gỗ tự nhiên được kiểm tra 48 giờ.',
        ctaLabel: 'Xem đồ nội thất',
        ctaClass: 'bg-amber-400 hover:bg-amber-300 text-zinc-950',
        priceLabel: `Từ ${formatCurrency(minFurniturePrice)}`,
        images: furnitureImgs,
      },
    ];
  }, [availableProducts]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setHeroSlide((prev) => (prev + 1) % heroSlides.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [heroSlides.length]);

  const filteredProducts = useMemo(() => {
    return products
      .filter((p) => {
        if (p.status !== 'AVAILABLE') return false;

        if (searchTerm.trim()) {
          const q = searchTerm.trim().toLowerCase();
          const matches = p.title.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
          if (!matches) return false;
        }

        if (activeCategory !== 'all') {
          const prodCat = p.category || 'tech';
          if (prodCat !== activeCategory) return false;
        }

        if (selectedLocation !== 'all' && selectedLocation !== '') {
          const targetNorm = removeVietnameseTones(selectedLocation);
          const prodLocNorm = removeVietnameseTones(p.sellerLocation || '');
          if (!prodLocNorm.includes(targetNorm) && !targetNorm.includes(prodLocNorm)) return false;
        }

        if (selectedConditions.length > 0) {
          const prodCond = p.condition || 'good';
          if (!selectedConditions.includes(prodCond)) return false;
        }

        if (minPrice !== null && p.price < minPrice) return false;
        if (maxPrice !== null && p.price > maxPrice) return false;

        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'price_asc') return a.price - b.price;
        if (sortBy === 'price_desc') return b.price - a.price;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [products, searchTerm, activeCategory, selectedLocation, selectedConditions, minPrice, maxPrice, sortBy]);

  const homeFeedProducts = useMemo(() => {
    const base = availableProducts.filter(
      (p) => homeCategory === 'all' || (p.category || 'tech') === homeCategory
    );

    if (homeFeedTab === 'newest') {
      return [...base]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 12);
    }

    // "Dành cho bạn": prioritize like_new items and interleave categories for variety
    const buckets = new Map<string, Product[]>();
    for (const item of [...base].sort((a, b) => {
      const aLikeNew = (a.condition || 'good') === 'like_new' ? 1 : 0;
      const bLikeNew = (b.condition || 'good') === 'like_new' ? 1 : 0;
      if (aLikeNew !== bLikeNew) return bLikeNew - aLikeNew;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    })) {
      const cat = item.category || 'tech';
      const list = buckets.get(cat) ?? [];
      list.push(item);
      buckets.set(cat, list);
    }

    const mixed: Product[] = [];
    const queues = Array.from(buckets.values());
    let round = 0;
    while (mixed.length < 12) {
      let added = false;
      for (const q of queues) {
        if (round < q.length) {
          mixed.push(q[round]);
          added = true;
          if (mixed.length >= 12) break;
        }
      }
      if (!added) break;
      round += 1;
    }
    return mixed;
  }, [availableProducts, homeCategory, homeFeedTab]);

  const applyPriceInputs = () => {
    const cleanMin = minPriceInput.replace(/\D/g, '');
    const cleanMax = maxPriceInput.replace(/\D/g, '');
    let nextMin = cleanMin ? Number(cleanMin) : null;
    let nextMax = cleanMax ? Number(cleanMax) : null;
    if (nextMin !== null && nextMax !== null && nextMin > nextMax) {
      [nextMin, nextMax] = [nextMax, nextMin];
    }
    setDraftPrice({
      key: `${nextMin ?? ''}:${nextMax ?? ''}`,
      min: nextMin !== null ? String(nextMin) : '',
      max: nextMax !== null ? String(nextMax) : '',
    });
    onPriceRangeChange(nextMin, nextMax);
  };

  const selectPricePreset = (presetMin: number | null, presetMax: number | null) => {
    if (minPrice === presetMin && maxPrice === presetMax) {
      onPriceRangeChange(null, null);
      return;
    }
    onPriceRangeChange(presetMin, presetMax);
  };

  const activeCatLabel = CATALOG_CATEGORIES.find((c) => c.id === activeCategory)?.name;
  const activeBreadcrumbLabel = searchTerm.trim()
    ? `Tìm kiếm "${searchTerm.trim()}"`
    : activeCategory !== 'all' && activeCatLabel
    ? activeCatLabel
    : hasActiveFilters
    ? 'Lọc sản phẩm'
    : 'Tất cả sản phẩm';

  const renderCatalogBody = (
    gridClassName: string,
    skeletonCount: number,
    itemsToRender: Product[] = filteredProducts
  ) => {
    if (isLoadingProducts && products.length === 0) {
      return (
        <div aria-busy="true" aria-label="Đang tải danh sách sản phẩm" className={gridClassName}>
          {Array.from({ length: skeletonCount }).map((_, idx) => (
            <div key={idx} className="bg-white rounded-xl border border-zinc-200/80 overflow-hidden animate-pulse">
              <div className="aspect-square bg-zinc-200/70" />
              <div className="p-2.5 space-y-2">
                <div className="h-3.5 bg-zinc-200/80 rounded w-11/12" />
                <div className="h-3.5 bg-zinc-200/70 rounded w-2/3" />
                <div className="h-4 bg-zinc-200/90 rounded w-1/2 mt-1" />
                <div className="h-3 bg-zinc-100 rounded w-full pt-1" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (itemsToRender.length === 0) {
      return (
        <div role="status" className="bg-white rounded-xl border border-zinc-200/80 py-12 px-4 text-center space-y-3">
          <div className="w-11 h-11 mx-auto rounded-full bg-zinc-100 text-zinc-400 flex items-center justify-center">
            <svg width="20" height="20" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
          </div>
          <h2 className="text-sm font-semibold text-zinc-900">
            {hasActiveFilters
              ? 'Chưa có sản phẩm nào khớp bộ lọc — Xóa bộ lọc để xem tất cả'
              : 'Chưa có sản phẩm nào đang mở bán'}
          </h2>
          <p className="text-xs text-zinc-500 max-w-md mx-auto">
            {hasActiveFilters
              ? 'Thay đổi từ khóa, chọn khu vực khác hoặc xóa bộ lọc hiện tại.'
              : 'Hãy quay lại sau hoặc bấm Đăng tin để rao bán món đồ đầu tiên.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="h-9 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      );
    }

    return (
      <div id="catalog-listing" className={gridClassName}>
        {itemsToRender.map((p) => (
          <ProductCard
            key={p.id}
            product={p}
            onSelect={onSelectProduct}
            isFavorited={favoriteIds?.has(p.id)}
            onToggleFavorite={onToggleFavorite}
          />
        ))}
      </div>
    );
  };

  const activeHero = heroSlides[heroSlide % heroSlides.length];

  return (
    <div className="space-y-4">
      {/* Home Storefront Blocks (only when isDefaultHome === true) */}
      {isDefaultHome && (
        <div className="space-y-4">
          {/* Block 1: E-commerce Promotional Hero Banner (2/3 Promo Carousel + 1/3 Escrow & Sell Sub-banners) */}
          <section aria-label="Khuyến mãi và dịch vụ nổi bật" className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
            {/* Left: Promo Carousel */}
            <div
              className={`lg:col-span-2 rounded-2xl p-5 relative overflow-hidden flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm transition-colors ${activeHero.bgClass}`}
            >
              <div className="space-y-2.5 min-w-0 z-10 pb-4 sm:pb-3">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide ${activeHero.badgeClass}`}
                >
                  {activeHero.badgeIcon === 'zap' ? (
                    <Zap className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                  ) : (
                    <Armchair className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                  )}
                  <span>{activeHero.badge}</span>
                </span>
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight leading-snug max-w-md">
                  {activeHero.title}
                </h2>
                <p className="text-xs sm:text-sm text-white/80 max-w-md leading-relaxed">{activeHero.desc}</p>
                <div className="pt-0.5">
                  <button
                    type="button"
                    onClick={() => onEnterFilterCategory(activeHero.category)}
                    className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-colors cursor-pointer ${activeHero.ctaClass}`}
                  >
                    {activeHero.ctaLabel}
                  </button>
                </div>
              </div>

              {/* Right Product Collage */}
              <div className="relative flex items-center justify-center flex-shrink-0 self-center sm:self-auto pr-1 z-10">
                {activeHero.images.length > 0 ? (
                  activeHero.images.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectProduct(item)}
                      title={item.title}
                      className={`relative rounded-xl shadow-2xl border-2 border-white/20 overflow-hidden bg-zinc-800 cursor-pointer flex-shrink-0 ${
                        idx === 0
                          ? '-rotate-6 z-10 w-28 h-28 sm:w-36 sm:h-36'
                          : 'rotate-3 -ml-10 sm:-ml-12 z-20 w-28 h-28 sm:w-36 sm:h-36'
                      }`}
                    >
                      {(() => {
                        const primary = getPrimaryMedia(item.imageUrls);
                        return primary.isVideo ? (
                          <video src={primary.url} muted playsInline preload="metadata" className="w-full h-full object-cover bg-black" />
                        ) : (
                          <img src={primary.url} alt={item.title} className="w-full h-full object-cover" />
                        );
                      })()}
                    </button>
                  ))
                ) : (
                  <div className="w-32 h-32 sm:w-36 sm:h-36 rounded-xl border-2 border-white/20 bg-white/10" />
                )}
                <span className="absolute -bottom-2 right-0 z-30 bg-white text-zinc-900 font-bold text-[11px] sm:text-xs px-2.5 py-1 rounded-full shadow-lg tabular-nums">
                  {activeHero.priceLabel}
                </span>
              </div>

              {/* Carousel Dots */}
              <div
                role="tablist"
                aria-label="Chọn slide quảng cáo"
                className="absolute bottom-3 left-5 sm:left-6 flex items-center gap-1.5 z-20"
              >
                {heroSlides.map((s, idx) => {
                  const isActive = idx === heroSlide % heroSlides.length;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={`Slide ${idx + 1}: ${s.title}`}
                      onClick={() => setHeroSlide(idx)}
                      className={`h-2 rounded-full transition-all cursor-pointer ${
                        isActive ? 'w-6 bg-amber-400' : 'w-2 bg-white/40 hover:bg-white/70'
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Right: 2 Stacked Sub-Banners */}
            <div className="lg:col-span-1 flex flex-col gap-3.5 h-full">
              {/* Top: Escrow 48h Protection */}
              <div className="bg-gradient-to-r from-emerald-50 to-teal-100/70 border border-emerald-200 rounded-2xl p-3.5 sm:p-4 flex-1 flex items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/95 text-emerald-800 border border-emerald-200/80 shadow-2xs text-[10px] font-bold tracking-wide">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" aria-hidden="true" />
                    <span>AN TÂM MUA SẮM</span>
                  </span>
                  <h3 className="text-sm sm:text-base font-bold text-emerald-950 leading-snug">
                    Giữ tiền hộ 48 giờ
                  </h3>
                  <p className="text-xs text-emerald-900/80 leading-snug">
                    Nhận hàng kiểm tra đúng mô tả mới giải ngân cho người bán.
                  </p>
                </div>
                <span className="w-11 h-11 rounded-xl bg-white/80 text-emerald-600 flex items-center justify-center flex-shrink-0 shadow-2xs">
                  <ShieldCheck className="w-5 h-5 text-emerald-600" aria-hidden="true" />
                </span>
              </div>

              {/* Bottom: Invite to Sell */}
              <button
                type="button"
                onClick={onOpenSell}
                className="w-full text-left bg-gradient-to-r from-amber-50 to-orange-100/70 border border-amber-200 rounded-2xl p-3.5 sm:p-4 flex-1 flex items-center justify-between gap-3 cursor-pointer hover:shadow-sm transition-shadow"
              >
                <div className="space-y-1 min-w-0">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-orange-600 text-white text-[10px] font-bold tracking-wide">
                    <Wallet className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                    <span>BÁN ĐỒ NHANH</span>
                  </span>
                  <h3 className="text-sm sm:text-base font-bold text-zinc-900 leading-snug">
                    Dọn nhà thanh lý đồ cũ?
                  </h3>
                  <span className="inline-block text-xs font-semibold text-orange-700">
                    Đăng tin miễn phí ngay →
                  </span>
                </div>
                <span className="w-11 h-11 rounded-xl bg-white/80 text-orange-600 flex items-center justify-center flex-shrink-0 shadow-2xs">
                  <Plus className="w-5 h-5" aria-hidden="true" />
                </span>
              </button>
            </div>
          </section>

          {/* Block 2: Explore by Category Strip (5 main categories) */}
          <section aria-label="Khám phá theo danh mục">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {HOME_CATEGORY_TILES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onEnterFilterCategory(cat.id)}
                  className="group bg-white shadow-sm ring-1 ring-zinc-900/[0.04] hover:shadow-md hover:-translate-y-0.5 motion-reduce:hover:translate-y-0 transition-[box-shadow,transform] duration-200 rounded-xl p-3 min-h-[56px] text-left flex items-center gap-3 cursor-pointer"
                >
                  <span className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${cat.iconBgClass}`}>
                    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" strokeWidth="1.9" stroke="currentColor" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d={cat.iconPath} />
                    </svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-zinc-900 leading-snug line-clamp-2 sm:line-clamp-1 group-hover:text-emerald-800 transition-colors">{cat.name}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {isDefaultHome ? (
        <div className="space-y-6">
          {/* Section 1: Like-New Showcase */}
          {!isLoadingProducts && likeNewShowcase.length > 0 && (
            <section
              aria-label="Săn đồ như mới, giao dịch đảm bảo"
              className="bg-gradient-to-r from-amber-50/80 to-orange-50/50 border border-amber-200/60 rounded-2xl p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-orange-600 text-white text-[11px] font-bold tracking-wide flex-shrink-0">
                    <Flame className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                    <span>CHỌN LỌC</span>
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-zinc-900 tracking-tight">
                    Săn đồ như mới · Giao dịch đảm bảo
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onEnterFilterCondition('like_new')}
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 transition-colors cursor-pointer flex-shrink-0"
                >
                  Xem tất cả →
                </button>
              </div>
              <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-4">
                {likeNewShowcase.map((p) => (
                  <ProductCard
            key={p.id}
            product={p}
            onSelect={onSelectProduct}
            isFavorited={favoriteIds?.has(p.id)}
            onToggleFavorite={onToggleFavorite}
          />
                ))}
              </div>
            </section>
          )}

          {/* Section 2: Recent Listings split into Box 1 (Big Category Box) + Box 2 (For You / Newest 12 items + Xem thêm) */}
          <section aria-label="Tin mới đăng gần đây" className="space-y-4">
            {/* Hộp 1: Danh mục sản phẩm (kiểu icon dọc to rõ) */}
            <div className="bg-white rounded-2xl border border-zinc-200/80 shadow-xs p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base sm:text-lg font-bold text-zinc-900 tracking-tight">
                  Khám phá danh mục
                </h2>
                {homeCategory !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setHomeCategory('all')}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 transition-colors cursor-pointer"
                  >
                    Hiển thị tất cả
                  </button>
                )}
              </div>

              <div role="tablist" aria-label="Danh mục sản phẩm" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {HOME_CATEGORY_TILES.map((cat) => {
                  const active = homeCategory === cat.id;
                  const Icon =
                    cat.id === 'tech'
                      ? Laptop
                      : cat.id === 'furniture'
                      ? Armchair
                      : cat.id === 'kitchen'
                      ? CookingPot
                      : cat.id === 'fashion'
                      ? Shirt
                      : Camera;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setHomeCategory(active ? 'all' : cat.id)}
                      className={`group rounded-2xl p-4 sm:p-5 flex flex-col items-center justify-center text-center gap-3 transition-all cursor-pointer ${
                        active
                          ? 'bg-emerald-50/90 ring-2 ring-emerald-600 shadow-xs'
                          : 'bg-zinc-50/70 hover:bg-zinc-100/80 ring-1 ring-zinc-200/70 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0'
                      }`}
                    >
                      <span
                        className={`w-16 h-16 sm:w-20 sm:h-20 rounded-2xl flex items-center justify-center shadow-2xs transition-transform group-hover:scale-105 ${cat.iconBgClass}`}
                      >
                        <Icon className="w-8 h-8 sm:w-10 sm:h-10" strokeWidth={1.8} aria-hidden="true" />
                      </span>
                      <span className="block text-sm font-semibold leading-snug">
                        {cat.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Hộp 2: Dành cho bạn / Mới nhất (bên trái, cỡ chữ lớn) + 12 sản phẩm + Xem thêm ngay dưới */}
            <div className="bg-white rounded-2xl border border-zinc-200/80 shadow-xs p-4 sm:p-5 space-y-4">
              <div role="tablist" aria-label="Chế độ hiển thị tin đăng" className="flex items-center justify-start gap-6 border-b border-zinc-200/80">
                {[
                  { id: 'for_you' as const, label: 'Dành cho bạn' },
                  { id: 'newest' as const, label: 'Mới nhất' },
                ].map((tab) => {
                  const active = homeFeedTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setHomeFeedTab(tab.id)}
                      className={`pb-3 px-1 text-base sm:text-lg font-bold border-b-2 -mb-px transition-colors cursor-pointer ${
                        active
                          ? 'border-emerald-700 text-emerald-800'
                          : 'border-transparent text-zinc-500 hover:text-zinc-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {renderCatalogBody('grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4', 8, homeFeedProducts)}

              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    if (homeCategory !== 'all') {
                      onEnterFilterCategory(homeCategory);
                    } else {
                      onEnterFilterBrowse();
                    }
                  }}
                  className="h-10 px-6 rounded-xl bg-zinc-50 border border-zinc-200/90 hover:border-zinc-300 hover:bg-zinc-100 text-sm font-semibold text-zinc-800 shadow-2xs transition-colors cursor-pointer"
                >
                  Xem thêm
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : (
        <>
          {/* Mobile Compact Filter Bar (< md) to avoid pushing product grid below the fold */}
          <section aria-label="Bộ lọc nhanh trên di động" className="md:hidden space-y-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {CATALOG_CATEGORIES.map((cat) => {
                const active = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectCategory(cat.id)}
                    className={`h-8 px-3 rounded-full text-xs font-medium flex-shrink-0 transition-colors cursor-pointer ${
                      active ? 'bg-emerald-700 text-white' : 'bg-white border border-zinc-200/80 text-zinc-700'
                    }`}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <SearchableLocationSelect
                  id="location-filter-mobile"
                  value={selectedLocation}
                  onChange={onSelectLocation}
                  includeAll
                  placeholder="Toàn quốc"
                />
              </div>
              <select
                aria-label="Sắp xếp sản phẩm"
                value={sortBy}
                onChange={(e) => onSortChange(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
                className="h-9 bg-white border border-zinc-200/90 rounded-lg px-2 text-xs font-medium text-zinc-800 cursor-pointer"
              >
                <option value="newest">Mới nhất</option>
                <option value="price_asc">Giá tăng</option>
                <option value="price_desc">Giá giảm</option>
              </select>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="h-9 px-2.5 rounded-lg bg-zinc-100 text-zinc-700 hover:bg-zinc-200 text-xs font-semibold flex-shrink-0 cursor-pointer"
                >
                  Đặt lại
                </button>
              )}
            </div>
          </section>

          {/* Desktop 2-Column E-Commerce Layout (Left Filter Sidebar + Right Product Grid) */}
          <div className="grid grid-cols-1 md:grid-cols-[230px_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)] gap-5 lg:gap-6 items-start md:min-h-[calc(100vh-6rem)]">
            {/* LEFT SIDEBAR FILTER (Desktop >= md, sticky until the footer reaches it) */}
            <div className="hidden md:block self-stretch">
              <aside
                aria-label="Bộ lọc sản phẩm"
                className="[@media(min-height:700px)]:sticky top-24 bg-white p-4 rounded-xl shadow-sm space-y-4 text-sm z-20"
              >
                {/* Categories */}
                <div>
                  <h2 className="text-sm font-bold text-zinc-900 mb-2">Danh mục liên quan</h2>
                  <ul className="space-y-1">
                    {CATALOG_CATEGORIES.map((cat) => {
                      const active = activeCategory === cat.id;
                      return (
                        <li key={cat.id}>
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => onSelectCategory(cat.id)}
                            className={`w-full py-2 px-2.5 rounded-lg text-left text-sm flex items-center transition-colors cursor-pointer ${
                              active
                                ? 'bg-emerald-50 text-emerald-800 font-semibold'
                                : 'text-zinc-700 font-medium hover:bg-zinc-50 hover:text-zinc-900'
                            }`}
                          >
                            <span className="truncate">{cat.name}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {/* Location */}
                <div className="pt-3 border-t border-zinc-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="location-filter" className="text-sm font-bold text-zinc-900">
                      Khu vực
                    </label>
                    {selectedLocation !== 'all' && (
                      <button
                        type="button"
                        onClick={() => onSelectLocation('all')}
                        className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                      >
                        Tất cả
                      </button>
                    )}
                  </div>
                  <SearchableLocationSelect
                    id="location-filter"
                    value={selectedLocation}
                    onChange={onSelectLocation}
                    includeAll
                    placeholder="Toàn quốc"
                  />
                </div>

                {/* Price Range */}
                <fieldset className="pt-3 border-t border-zinc-100 space-y-2.5">
                  <legend className="text-sm font-bold text-zinc-900">Khoảng giá</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {PRICE_PRESETS.map((preset) => {
                      const active = minPrice === preset.min && maxPrice === preset.max;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => selectPricePreset(preset.min, preset.max)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200'
                              : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 border border-transparent'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Giá tối thiểu"
                      value={minPriceInput}
                      onChange={(e) =>
                        setDraftPrice({ key: committedKey, min: e.target.value, max: maxPriceInput })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyPriceInputs();
                        }
                      }}
                      placeholder="Từ ₫"
                      className="w-full min-w-0 h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-emerald-600 tabular-nums"
                    />
                    <span className="text-zinc-400 flex-shrink-0">-</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Giá tối đa"
                      value={maxPriceInput}
                      onChange={(e) =>
                        setDraftPrice({ key: committedKey, min: minPriceInput, max: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyPriceInputs();
                        }
                      }}
                      placeholder="Đến ₫"
                      className="w-full min-w-0 h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-emerald-600 tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={applyPriceInputs}
                    className="w-full h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    Áp dụng
                  </button>
                </fieldset>

                {/* Condition */}
                <fieldset className="pt-3 border-t border-zinc-100 space-y-2">
                  <legend className="text-sm font-bold text-zinc-900">Tình trạng</legend>
                  <div className="space-y-1.5">
                    {[
                      { id: 'like_new', label: 'Còn như mới (95–99%)' },
                      { id: 'good', label: 'Đang dùng tốt' },
                    ].map((cond) => {
                      const checked = selectedConditions.includes(cond.id);
                      return (
                        <label
                          key={cond.id}
                          className="flex items-center gap-2.5 text-sm text-zinc-700 hover:text-zinc-900 cursor-pointer select-none"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                onSetConditions((prev) => [...prev, cond.id]);
                              } else {
                                onSetConditions((prev) => prev.filter((c) => c !== cond.id));
                              }
                            }}
                            className="w-4 h-4 rounded border-zinc-300 accent-emerald-700"
                          />
                          <span>{cond.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="pt-3 border-t border-zinc-100">
                  <button
                    type="button"
                    onClick={onResetFilters}
                    className="w-full h-9 px-3 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-sm font-semibold transition-colors cursor-pointer"
                  >
                    Đặt lại bộ lọc
                  </button>
                </div>
              </aside>
            </div>

            {/* RIGHT MAIN RESULTS & PRODUCT GRID */}
            <div className="min-w-0 space-y-3.5">
              {/* Breadcrumb + Results Header + Sort Bar */}
              <div className="pb-3 border-b border-zinc-200/80 flex flex-wrap items-end justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-zinc-500">
                    <button
                      type="button"
                      onClick={onGoHome}
                      className="hover:text-zinc-900 font-medium transition-colors cursor-pointer"
                    >
                      Trang chủ
                    </button>
                    <span aria-hidden="true">/</span>
                    <span className="text-zinc-800 font-medium truncate">{activeBreadcrumbLabel}</span>
                  </nav>
                  {(searchTerm.trim() || (activeCategory !== 'all' && activeCatLabel) || !hasActiveFilters) && (
                    <h1 className="text-lg sm:text-xl font-bold text-zinc-900 tracking-tight truncate">
                      {searchTerm.trim()
                        ? `Kết quả tìm kiếm cho "${searchTerm.trim()}"`
                        : activeCategory !== 'all' && activeCatLabel
                        ? activeCatLabel
                        : 'Tất cả sản phẩm'}
                    </h1>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                    <span className="tabular-nums">
                      Tìm thấy <strong className="font-semibold text-zinc-800">{filteredProducts.length}</strong> sản phẩm
                    </span>
                    {hasActiveFilters && (
                      <>
                        {selectedLocation !== 'all' && (
                          <span className="px-2 py-0.5 rounded bg-white text-zinc-700 shadow-2xs text-[11px] font-medium">
                            {selectedLocation}
                          </span>
                        )}
                        {(minPrice !== null || maxPrice !== null) && (
                          <span className="px-2 py-0.5 rounded bg-white text-zinc-700 shadow-2xs text-[11px] font-medium tabular-nums">
                            {minPrice !== null ? formatCurrency(minPrice) : '0 ₫'} –{' '}
                            {maxPrice !== null ? formatCurrency(maxPrice) : 'Trở lên'}
                          </span>
                        )}
                        {selectedConditions.map((condId) => (
                          <span key={condId} className="px-2 py-0.5 rounded bg-white text-zinc-700 shadow-2xs text-[11px] font-medium">
                            {condId === 'like_new' ? 'Như mới' : 'Dùng tốt'}
                          </span>
                        ))}
                      </>
                    )}
                  </div>
                </div>

                <div className="hidden md:flex items-center gap-2 text-xs flex-shrink-0">
                  <label htmlFor="sort-by" className="text-zinc-500 font-medium">
                    Sắp xếp theo:
                  </label>
                  <select
                    id="sort-by"
                    value={sortBy}
                    onChange={(e) => onSortChange(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
                    className="h-9 bg-white border border-zinc-200/90 hover:border-zinc-300 rounded-lg px-2.5 text-xs font-medium text-zinc-800 cursor-pointer transition-colors"
                  >
                    <option value="newest">Mới đăng gần nhất</option>
                    <option value="price_asc">Giá thấp đến cao</option>
                    <option value="price_desc">Giá cao đến thấp</option>
                  </select>
                </div>
              </div>

              {renderCatalogBody('grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4', 8)}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
