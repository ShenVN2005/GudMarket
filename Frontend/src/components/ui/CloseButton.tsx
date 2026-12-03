import React from 'react';
import { X } from 'lucide-react';

interface CloseButtonProps {
  onClick: () => void;
  label?: string;
  className?: string;
  size?: 'sm' | 'md';
}

/** Icon-only close button with an accessible name and a ≥40px hit area. */
export const CloseButton: React.FC<CloseButtonProps> = ({ onClick, label = 'Đóng', className = '', size = 'md' }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className={`${
      size === 'sm' ? 'w-8 h-8' : 'w-10 h-10'
    } -mr-1.5 flex-shrink-0 rounded-lg inline-flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 active:bg-zinc-200/70 transition-colors duration-150 cursor-pointer ${className}`}
  >
    <X className={size === 'sm' ? 'w-4 h-4' : 'w-[18px] h-[18px]'} strokeWidth={2.25} aria-hidden="true" />
  </button>
);
