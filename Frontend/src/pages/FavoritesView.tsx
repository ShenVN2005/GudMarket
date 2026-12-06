import React, { useEffect, useState } from 'react';
import { Heart, ArrowLeft } from 'lucide-react';
import type { FavoriteProduct, Product } from '../api/types';
import { apiClient } from '../api/client';
import { ProductCard } from '../components/ProductCard';
import { useFeedback } from '../components/ui/feedback-context';

interface FavoritesViewProps {
  favoriteIds: Set<string>;
  onToggleFavorite: (product: Product) => void;
  onSelectProduct: (product: Product) => void;
  onBackToMarketplace: () => void;
}

const PAGE_SIZE = 24;

export const FavoritesView: React.FC<FavoritesViewProps> = ({
  favoriteIds,
  onToggleFavorite,
  onSelectProduct,
  onBackToMarketplace,
}) => {
  const feedback = useFeedback();
  const [items, setItems] = useState<FavoriteProduct[]>([]);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    apiClient
      .getFavorites(page, PAGE_SIZE)
      .then((res) => {
        if (!isMounted) return;
        setItems(res.items);
        setTotalCount(res.totalCount);
        setHasMore(res.hasMore);
      })
      .catch((err) => {
        if (isMounted) {
          feedback.error((err as Error).message || 'Không thể tải danh sách yêu thích.');
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [feedback, page]);

  const handleToggleInView = (product: Product) => {
    onToggleFavorite(product);
    if (favoriteIds.has(product.id)) {
      setItems((prev) => prev.filter((item) => item.id !== product.id));
      setTotalCount((prev) => Math.max(0, prev - 1));
    }
  };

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
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 tracking-tight">
              Danh sách yêu thích
            </h1>
            {!isLoading && (
              <span className="px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200/70 text-xs font-semibold tabular-nums">
                {totalCount} sản phẩm
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4" aria-busy="true">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="bg-white rounded-xl border border-zinc-200/70 overflow-hidden animate-pulse">
              <div className="aspect-square bg-zinc-200/70" />
              <div className="p-3 space-y-2">
                <div className="h-4 bg-zinc-200/80 rounded w-5/6" />
                <div className="h-5 bg-zinc-200/80 rounded w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white border border-zinc-200/80 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-rose-50 mx-auto flex items-center justify-center text-rose-500">
            <Heart className="w-6 h-6" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold text-zinc-900">Chưa có sản phẩm yêu thích nào</p>
          <p className="text-xs text-zinc-500 max-w-sm mx-auto">
            Nhấn vào biểu tượng trái tim trên các sản phẩm bạn quan tâm để lưu lại và theo dõi dễ dàng hơn.
          </p>
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Khám phá sản phẩm
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4">
            {items.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onSelect={onSelectProduct}
                isFavorited={favoriteIds.has(product.id)}
                onToggleFavorite={handleToggleInView}
              />
            ))}
          </div>

          {totalCount > PAGE_SIZE && (
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => {
                  setIsLoading(true);
                  setPage((p) => Math.max(1, p - 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="h-9 px-3.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                Trang trước
              </button>
              <span className="text-xs text-zinc-500 tabular-nums px-2">
                Trang {page} / {Math.max(1, Math.ceil(totalCount / PAGE_SIZE))}
              </span>
              <button
                type="button"
                disabled={!hasMore}
                onClick={() => {
                  setIsLoading(true);
                  setPage((p) => p + 1);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="h-9 px-3.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                Trang sau
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
