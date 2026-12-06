import React, { useCallback, useState } from 'react';
import type { User } from '../api/types';
import { formatCurrency } from '../api/types';
import type { ViewMode } from '../utils/routing';
import { SearchableLocationSelect } from './SearchableLocationSelect';
import { UserMenuDropdown } from './UserMenuDropdown';
import { X } from 'lucide-react';

interface NavbarProps {
  currentUser: User | null;
  currentView: ViewMode;
  activeOrdersCount: number;
  searchInput: string;
  selectedLocation: string;
  onSearchInputChange: (val: string) => void;
  onSearchSubmit: () => void;
  onClearSearch: () => void;
  onLocationChange: (loc: string) => void;
  onGoHome: () => void;
  onNavigateView: (view: ViewMode) => void;
  onOpenCreateListing: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentUser,
  currentView,
  activeOrdersCount,
  searchInput,
  selectedLocation,
  onSearchInputChange,
  onSearchSubmit,
  onClearSearch,
  onLocationChange,
  onGoHome,
  onNavigateView,
  onOpenCreateListing,
  onLogout,
}) => {
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const closeUserMenu = useCallback(() => setIsUserMenuOpen(false), []);

  return (
    <header className="sticky top-0 z-30 bg-white/90 supports-[backdrop-filter]:bg-white/80 backdrop-blur-md border-b border-zinc-200/80 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 md:py-0 md:h-[76px] flex flex-wrap md:flex-nowrap items-center justify-between gap-3 md:gap-5">
        <button
          type="button"
          onClick={onGoHome}
          aria-label="GudMarket — Về trang chủ"
          className="group flex items-center gap-2.5 flex-shrink-0 rounded-lg cursor-pointer"
        >
          <span className="w-9 h-9 rounded-xl bg-zinc-900 group-hover:bg-emerald-700 transition-colors duration-200 text-white text-sm font-bold inline-flex items-center justify-center tracking-tight">
            GM
          </span>
          <span className="text-lg sm:text-xl font-bold tracking-tight text-zinc-900">GudMarket</span>
        </button>

        {/* Centered Search Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit();
          }}
          role="search"
          className="order-3 md:order-none w-full md:flex-1 md:max-w-2xl md:mx-auto"
        >
          <label htmlFor="search-input" className="sr-only">
            Tìm kiếm sản phẩm
          </label>
          <div className="flex items-center bg-white border-2 border-emerald-600 rounded-xl p-1 pl-3.5 gap-1.5 focus-within:ring-2 focus-within:ring-emerald-600/20">
            <input
              id="search-input"
              type="search"
              value={searchInput}
              onChange={(e) => onSearchInputChange(e.target.value)}
              placeholder="Tìm điện thoại, laptop, bàn ghế, máy ảnh…"
              className="flex-1 min-w-0 h-9 sm:h-10 bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={onClearSearch}
                aria-label="Xóa từ khóa tìm kiếm"
                className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 inline-flex items-center justify-center cursor-pointer flex-shrink-0 transition-colors"
              >
                <X className="w-4 h-4" strokeWidth={2.25} aria-hidden="true" />
              </button>
            )}
            <span aria-hidden="true" className="h-5 w-px bg-zinc-200 flex-shrink-0" />
            <SearchableLocationSelect
              id="location-filter-header"
              variant="header"
              value={selectedLocation}
              onChange={onLocationChange}
              includeAll
              placeholder="Toàn quốc"
            />
            <button
              type="submit"
              aria-label="Tìm kiếm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer flex-shrink-0 inline-flex items-center gap-1.5"
            >
              <svg
                width="15"
                height="15"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2.3"
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
                />
              </svg>
              <span className="hidden sm:inline">Tìm kiếm</span>
            </button>
          </div>
        </form>

        {/* Right Action Group: Primary CTA + Wallet + Account */}
        <nav aria-label="Điều hướng người dùng" className="flex items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={() => (currentUser ? onOpenCreateListing() : onNavigateView('LOGIN'))}
            className="h-10 px-3.5 sm:px-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-semibold shadow-2xs transition-colors cursor-pointer"
          >
            <svg
              width="14"
              height="14"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="2.4"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            <span>Đăng tin</span>
          </button>

          {currentUser ? (
            <>
              <button
                type="button"
                onClick={() => onNavigateView('WALLET')}
                aria-label={`Ví GudMarket, số dư ${formatCurrency(currentUser.balance)}`}
                aria-current={currentView === 'WALLET' ? 'page' : undefined}
                className={`inline-flex h-10 px-3 items-center gap-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  currentView === 'WALLET'
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'text-zinc-700 bg-zinc-100/90 hover:bg-zinc-200/80 border-zinc-200/80'
                }`}
              >
                <span className="hidden lg:inline">Ví:</span>
                <span className="font-bold tabular-nums">{formatCurrency(currentUser.balance)}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateView('ORDERS')}
                aria-current={currentView === 'ORDERS' ? 'page' : undefined}
                className={`h-10 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                  currentView === 'ORDERS'
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/80'
                }`}
              >
                <span className="hidden sm:inline">Đơn hàng</span>
                <span className="sm:hidden">Đơn</span>
                {activeOrdersCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full tabular-nums leading-none ${
                      currentView === 'ORDERS' ? 'bg-white text-zinc-900' : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {activeOrdersCount}
                    <span className="sr-only"> đơn đang xử lý</span>
                  </span>
                )}
              </button>

              {/* User Avatar Pill with Dropdown Panel */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                  aria-label={`Menu tài khoản ${currentUser.fullName}`}
                  aria-haspopup="true"
                  aria-expanded={isUserMenuOpen}
                  aria-controls="user-menu-panel"
                  className={`h-10 px-2.5 rounded-lg flex items-center gap-2 transition-colors cursor-pointer border ${
                    currentUser.role === 'ADMIN'
                      ? 'bg-emerald-50 border-emerald-300/90 hover:bg-emerald-100/80 text-emerald-950'
                      : 'border-zinc-200/80 hover:bg-zinc-100 text-zinc-900'
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-full text-white text-xs font-bold flex items-center justify-center ${
                      currentUser.role === 'ADMIN' ? 'bg-emerald-700' : 'bg-zinc-900'
                    }`}
                  >
                    {currentUser.fullName
                      ? currentUser.fullName
                          .split(' ')
                          .map((w) => w[0])
                          .slice(-2)
                          .join('')
                          .toUpperCase()
                      : 'U'}
                  </div>
                  <span
                    className={`hidden md:inline text-xs font-semibold max-w-[90px] truncate ${
                      currentUser.role === 'ADMIN' ? 'text-emerald-950' : 'text-zinc-900'
                    }`}
                  >
                    {currentUser.fullName.split(' ').slice(-1)[0]}
                  </span>
                  <svg
                    width="12"
                    height="12"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth="2.5"
                    stroke="currentColor"
                    className={currentUser.role === 'ADMIN' ? 'text-emerald-700' : 'text-zinc-400'}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                  </svg>
                </button>

                <UserMenuDropdown
                  user={currentUser}
                  isOpen={isUserMenuOpen}
                  onClose={closeUserMenu}
                  onLogout={onLogout}
                  onOpenAccount={() => onNavigateView('WALLET')}
                  onOpenMyOrders={() => onNavigateView('ORDERS')}
                  onOpenFavorites={() => onNavigateView('FAVORITES')}
                  onOpenReviews={() => onNavigateView('MY_REVIEWS')}
                  onOpenMyListings={() => onNavigateView('MY_LISTINGS')}
                  onOpenAdmin={() => onNavigateView('ADMIN')}
                />
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onNavigateView('LOGIN')}
              className="h-10 px-4 text-xs sm:text-sm font-semibold text-zinc-900 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors cursor-pointer"
            >
              Đăng nhập
            </button>
          )}
        </nav>
      </div>
    </header>
  );
};
