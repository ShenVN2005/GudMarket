import React, { useState, useRef, useEffect } from 'react';
import { MapPin, Search, Check, ChevronDown, X } from 'lucide-react';
import { filterProvinces } from '../constants/locations';

interface SearchableLocationSelectProps {
  value: string;
  onChange: (value: string) => void;
  includeAll?: boolean; // If true, includes 'Toàn quốc' option (value: 'all')
  placeholder?: string;
  label?: string;
  className?: string;
  id?: string;
  variant?: 'default' | 'header';
}

export const SearchableLocationSelect: React.FC<SearchableLocationSelectProps> = ({
  value,
  onChange,
  includeAll = false,
  placeholder = 'Chọn khu vực...',
  className = '',
  id,
  variant = 'default',
}) => {
  const isHeader = variant === 'header';
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setSearch('');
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
    if (!isOpen) return;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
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
    setSearch('');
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
        onClick={() => {
          setIsOpen((prev) => {
            if (prev) setSearch('');
            return !prev;
          });
        }}
        className={
          isHeader
            ? 'h-9 px-2.5 rounded-lg bg-transparent hover:bg-zinc-100 border-0 shadow-none text-xs sm:text-sm font-medium text-zinc-700 focus:outline-none transition-colors flex items-center justify-between gap-1.5 cursor-pointer max-w-[140px] sm:max-w-[165px]'
            : 'w-full h-9 bg-white border border-zinc-200/90 hover:border-zinc-300 rounded-lg px-2.5 text-xs sm:text-sm font-medium text-zinc-800 focus:outline-none focus:border-zinc-900 transition-colors flex items-center justify-between gap-1.5 cursor-pointer shadow-2xs'
        }
      >
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          <MapPin
            className={`w-3.5 h-3.5 flex-shrink-0 ${isHeader ? 'text-emerald-600' : 'text-zinc-400'}`}
            aria-hidden="true"
          />
          <span className={`truncate ${!value && !includeAll ? 'text-zinc-400' : isHeader ? 'text-zinc-700' : 'text-zinc-800'}`}>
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
              <X className="w-3 h-3" aria-hidden="true" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </div>
      </button>

      {/* Popover Dropdown */}
      {isOpen && (
        <div
          className={`absolute z-50 ${
            isHeader ? 'w-64 right-0 left-auto' : 'left-0 right-0'
          } mt-1.5 bg-white border border-zinc-200 rounded-xl shadow-lg overflow-hidden animate-in fade-in zoom-in-95 duration-100`}
        >
          {/* Search Input Bar */}
          <div className="p-1.5 border-b border-zinc-100 bg-zinc-50/70">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tỉnh / thành..."
                className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-900 text-zinc-900 placeholder:text-zinc-400"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Xóa từ khóa"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer inline-flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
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
                <span className="inline-flex items-center gap-1.5">
                  <MapPin
                    className={`w-3.5 h-3.5 flex-shrink-0 ${isAllSelected ? 'text-emerald-400' : 'text-emerald-600'}`}
                    aria-hidden="true"
                  />
                  <span>Toàn quốc</span>
                </span>
                {isAllSelected && <Check className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />}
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
                    {isSelected && <Check className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />}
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

