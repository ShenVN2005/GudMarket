import React, { useState, useRef, useEffect } from 'react';
import { VIETNAM_34_PROVINCES, filterProvinces } from '../constants/locations';

interface SearchableLocationSelectProps {
  value: string;
  onChange: (value: string) => void;
  includeAll?: boolean; // If true, includes 'Toàn quốc' option (value: 'all')
  placeholder?: string;
  label?: string;
  className?: string;
  id?: string;
}

export const SearchableLocationSelect: React.FC<SearchableLocationSelectProps> = ({
  value,
  onChange,
  includeAll = false,
  placeholder = 'Chọn khu vực...',
  className = '',
  id,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Focus search input when popover opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);
    } else {
      setSearch('');
    }
  }, [isOpen]);

  const filtered = filterProvinces(search);

  // Determine display label
  const getDisplayLabel = () => {
    if (includeAll && (value === 'all' || !value)) return 'Toàn quốc';
    return value || placeholder;
  };

  const isAllSelected = includeAll && (value === 'all' || !value);

  const handleSelect = (val: string) => {
    onChange(val);
    setIsOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(includeAll ? 'all' : '');
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {/* Trigger Button */}
      <button
        id={id}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full h-9 bg-white border border-zinc-200/90 hover:border-zinc-300 rounded-lg px-2.5 text-xs sm:text-sm font-medium text-zinc-800 focus:outline-none focus:border-zinc-900 transition-colors flex items-center justify-between gap-1.5 cursor-pointer shadow-2xs"
      >
        <div className="flex items-center gap-2 min-w-0 truncate">
          <svg
            width="14"
            height="14"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth="2"
            stroke="currentColor"
            className="text-zinc-400 flex-shrink-0"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
          </svg>
          <span className={`truncate ${!value && !includeAll ? 'text-zinc-400' : 'text-zinc-800'}`}>
            {getDisplayLabel()}
          </span>
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          {value && value !== 'all' && (
            <span
              role="button"
              tabIndex={0}
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleClear(e as unknown as React.MouseEvent);
                }
              }}
              title="Xóa lựa chọn"
              className="w-4 h-4 rounded-full hover:bg-zinc-100 flex items-center justify-center text-zinc-400 hover:text-zinc-700 cursor-pointer"
            >
              ✕
            </span>
          )}
          <svg
            width="14"
            height="14"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth="2"
            stroke="currentColor"
            className={`text-zinc-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
          </svg>
        </div>
      </button>

      {/* Popover Dropdown */}
      {isOpen && (
        <div className="absolute z-50 left-0 right-0 mt-1.5 bg-white border border-zinc-200 rounded-xl shadow-lg overflow-hidden animate-in fade-in zoom-in-95 duration-100">
          {/* Search Input Bar */}
          <div className="p-2 border-b border-zinc-100 bg-zinc-50/70">
            <div className="relative">
              <svg
                width="13"
                height="13"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2.2"
                stroke="currentColor"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm 34 tỉnh thành (VD: Hà Nội, HCM, Đà Nẵng)..."
                className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-900 text-zinc-900 placeholder:text-zinc-400"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 text-xs cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
            <div className="flex items-center justify-between text-[10px] text-zinc-400 mt-1.5 px-1">
              <span>{filtered.length} / {VIETNAM_34_PROVINCES.length} tỉnh thành</span>
              <span>Theo 34 tỉnh thành mới</span>
            </div>
          </div>

          {/* List of Provinces */}
          <div className="max-h-56 overflow-y-auto divide-y divide-zinc-50 p-1">
            {includeAll && !search && (
              <button
                type="button"
                onClick={() => handleSelect('all')}
                className={`w-full px-2.5 py-1.5 text-xs text-left rounded-lg flex items-center justify-between cursor-pointer transition-colors ${
                  isAllSelected
                    ? 'bg-zinc-900 text-white font-semibold'
                    : 'text-zinc-800 hover:bg-zinc-100'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="text-[11px]">🇻🇳</span>
                  <span>Toàn quốc</span>
                </span>
                {isAllSelected && <span className="text-[11px]">✓</span>}
              </button>
            )}

            {filtered.length === 0 ? (
              <div className="p-4 text-center text-xs text-zinc-400">
                Không tìm thấy tỉnh thành nào khớp với &quot;{search}&quot;
              </div>
            ) : (
              filtered.map((prov) => {
                const isSelected = value === prov;
                return (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => handleSelect(prov)}
                    className={`w-full px-2.5 py-1.5 text-xs text-left rounded-lg flex items-center justify-between cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-zinc-900 text-white font-semibold'
                        : 'text-zinc-800 hover:bg-zinc-100'
                    }`}
                  >
                    <span>{prov}</span>
                    {isSelected && <span className="text-[11px]">✓</span>}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

