import React from 'react';
import { ShieldCheck, Wallet, Truck, RotateCcw } from 'lucide-react';

interface SiteFooterProps {
  onGoHome: () => void;
  onOpenSell: () => void;
  onOpenOrders: () => void;
  onOpenWallet: () => void;
  /** Copyright line only, so the sticky filter sidebar is never pushed up. */
  compact?: boolean;
}

const TRUST_POINTS = [
  { icon: ShieldCheck, title: 'Giữ tiền an toàn', text: 'Tiền chỉ đến tay người bán khi bạn nhận đúng hàng.' },
  { icon: Truck, title: 'Theo dõi vận đơn', text: 'Cập nhật trạng thái giao hàng ở mọi bước.' },
  { icon: RotateCcw, title: 'Khiếu nại trong 48 giờ', text: 'Hàng sai mô tả? Gửi ảnh/video, sàn xử lý giúp bạn.' },
  { icon: Wallet, title: 'Rút tiền về ngân hàng', text: 'Số dư ví chuyển khoản qua VietQR nhanh chóng.' },
];

export const SiteFooter: React.FC<SiteFooterProps> = ({ onGoHome, onOpenSell, onOpenOrders, onOpenWallet, compact = false }) => {
  const linkClass =
    'text-left text-sm text-zinc-600 hover:text-emerald-700 transition-colors duration-150 cursor-pointer py-1 rounded';

  const copyright = (
    <p className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 text-xs text-zinc-500">
      © 2026 GudMarket — Mua bán đồ cũ với thanh toán giữ hộ 48 giờ.
    </p>
  );

  if (compact) {
    return <footer className="relative z-10 mt-6 border-t border-zinc-200/80 bg-white">{copyright}</footer>;
  }

  return (
    <footer className="relative z-10 mt-16 border-t border-zinc-200/80 bg-white">
      {/* Trust strip */}
      <div className="border-b border-zinc-100">
        <ul className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {TRUST_POINTS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 inline-flex items-center justify-center flex-shrink-0">
                <Icon className="w-5 h-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-zinc-900">{title}</p>
                <p className="text-xs text-zinc-500 leading-relaxed mt-0.5">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-2 md:grid-cols-4 gap-8">
        <div className="col-span-2">
          <button type="button" onClick={onGoHome} className="flex items-center gap-2.5 cursor-pointer rounded-lg">
            <span className="w-9 h-9 rounded-xl bg-zinc-900 text-white text-sm font-bold inline-flex items-center justify-center tracking-tight">
              GM
            </span>
            <span className="text-lg font-bold tracking-tight text-zinc-900">GudMarket</span>
          </button>
          <p className="mt-3 text-sm text-zinc-500 leading-relaxed max-w-sm">
            Mua bán đồ cũ giữa người với người. GudMarket giữ tiền hộ bạn đến khi nhận hàng đúng mô tả.
          </p>
        </div>

        <nav aria-label="Mua sắm">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">Mua sắm</p>
          <ul className="space-y-1">
            <li>
              <button type="button" onClick={onGoHome} className={linkClass}>
                Khám phá đồ cũ
              </button>
            </li>
            <li>
              <button type="button" onClick={onOpenOrders} className={linkClass}>
                Đơn hàng của tôi
              </button>
            </li>
          </ul>
        </nav>

        <nav aria-label="Bán hàng">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">Bán hàng</p>
          <ul className="space-y-1">
            <li>
              <button type="button" onClick={onOpenSell} className={linkClass}>
                Đăng tin bán
              </button>
            </li>
            <li>
              <button type="button" onClick={onOpenWallet} className={linkClass}>
                Ví & rút tiền
              </button>
            </li>
          </ul>
        </nav>
      </div>

      <div className="border-t border-zinc-100">
        {copyright}
      </div>
    </footer>
  );
};
