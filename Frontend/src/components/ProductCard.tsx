import React from 'react';
import { ShieldCheck, Play, Images, Heart } from 'lucide-react';
import type { Product } from '../api/types';
import { formatCurrency } from '../api/types';
import { getPrimaryMedia, hasVideoMedia } from '../utils/media';

interface ProductCardProps {
  product: Product;
  onSelect: (product: Product) => void;
  isFavorited?: boolean;
  onToggleFavorite?: (product: Product) => void;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product: p,
  onSelect,
  isFavorited = false,
  onToggleFavorite,
}) => {
  const isAvailable = p.status === 'AVAILABLE';
  const isReserved = p.status === 'RESERVED';
  const isSold = p.status === 'SOLD';
  const conditionText = (p.condition || 'good') === 'like_new' ? 'Như mới' : 'Đang dùng tốt';
  const shortDate = new Date(p.createdAt).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
  });

  const primary = getPrimaryMedia(p.imageUrls);
  const containsVideo = hasVideoMedia(p.imageUrls);
  const mediaCount = p.imageUrls.filter(Boolean).length;

  return (
    <article
      className={`group relative bg-white rounded-xl overflow-hidden shadow-sm ring-1 ring-zinc-900/[0.04] hover:shadow-lg hover:shadow-zinc-900/[0.08] hover:-translate-y-0.5 motion-reduce:hover:translate-y-0 transition-[box-shadow,transform] duration-200 ease-out flex flex-col has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-emerald-600 has-[button:focus-visible]:ring-offset-2 ${
        isReserved ? 'ring-2 ring-emerald-500/70' : isSold ? 'opacity-75' : ''
      }`}
    >
      <div className="aspect-square bg-zinc-100 overflow-hidden relative">
        {primary.isVideo ? (
          <video
            src={primary.url}
            muted
            playsInline
            preload="metadata"
            className={`w-full h-full object-cover bg-black ${isSold ? 'grayscale' : ''}`}
          />
        ) : (
          <img
            src={primary.url}
            alt={p.title}
            loading="lazy"
            decoding="async"
            width={400}
            height={400}
            className={`w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04] motion-reduce:transform-none ${
              isSold ? 'grayscale' : ''
            }`}
          />
        )}
        <span className="absolute top-2 left-2 text-[11px] font-medium px-2 py-0.5 rounded bg-black/60 text-white backdrop-blur-sm">
          {conditionText}
        </span>
        {onToggleFavorite && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleFavorite(p);
            }}
            aria-label={isFavorited ? 'Bỏ khỏi danh sách yêu thích' : 'Thêm vào danh sách yêu thích'}
            aria-pressed={isFavorited}
            className={`absolute top-2 right-2 z-20 w-8 h-8 rounded-full flex items-center justify-center backdrop-blur-md transition-all cursor-pointer shadow-xs ${
              isFavorited
                ? 'bg-rose-500 text-white hover:bg-rose-600'
                : 'bg-white/85 text-zinc-700 hover:bg-white hover:text-rose-500'
            }`}
          >
            <Heart className={`w-4 h-4 ${isFavorited ? 'fill-current' : ''}`} aria-hidden="true" />
          </button>
        )}
        {!isAvailable && (
          <span
            className={`absolute ${
              onToggleFavorite ? 'bottom-2 left-2' : 'top-2 right-2'
            } backdrop-blur-md bg-white/90 text-zinc-900 border border-black/5 text-[11px] font-medium px-2 py-0.5 rounded-full`}
          >
            {isReserved ? 'Đang giao dịch' : 'Đã bán'}
          </span>
        )}
        {(containsVideo || mediaCount > 1) && (
          <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/65 text-white backdrop-blur-sm text-[10px] font-medium tabular-nums">
            {containsVideo && (
              <span className="inline-flex items-center gap-0.5">
                <Play className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                <span>Video</span>
              </span>
            )}
            {containsVideo && mediaCount > 1 && <span aria-hidden="true">·</span>}
            {mediaCount > 1 && (
              <span className="inline-flex items-center gap-0.5">
                <Images className="w-2.5 h-2.5" aria-hidden="true" />
                <span>{mediaCount}</span>
              </span>
            )}
          </span>
        )}
      </div>

      <div className="p-2.5 flex flex-col gap-1.5 flex-1">
        <h2 className="text-xs leading-4 min-h-[2rem] h-8 sm:text-sm sm:leading-5 sm:min-h-[2.5rem] sm:h-10 font-medium text-zinc-900 overflow-hidden">
          <button
            type="button"
            onClick={() => onSelect(p)}
            className="block w-full text-left line-clamp-2 after:absolute after:inset-0 cursor-pointer focus-visible:outline-none group-hover:text-emerald-800 transition-colors"
          >
            {p.title}
          </button>
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-1">
          <p
            className={`text-sm sm:text-base font-bold tabular-nums leading-tight ${
              isSold ? 'line-through text-zinc-400' : 'text-amber-700'
            }`}
          >
            {formatCurrency(p.price)}
          </p>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[10px] font-medium whitespace-nowrap">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" aria-hidden="true" />
            <span>Giữ tiền 48h</span>
          </span>
        </div>

        <div className="mt-auto pt-1 border-t border-zinc-100 flex items-center justify-between gap-1.5 text-[11px] text-zinc-500">
          <span className="inline-flex items-center gap-1 min-w-0 truncate">
            <svg
              width="11"
              height="11"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="2"
              stroke="currentColor"
              className="flex-shrink-0 text-zinc-400"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z"
              />
            </svg>
            <span className="truncate">{p.sellerName || 'Người bán'}</span>
          </span>
          <span className="flex-shrink-0 truncate max-w-[55%] text-right tabular-nums">
            {p.sellerLocation || 'Toàn quốc'} · {shortDate}
          </span>
        </div>
      </div>
    </article>
  );
};
