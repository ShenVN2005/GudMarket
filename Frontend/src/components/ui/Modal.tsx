import React from 'react';
import { useDialogBehavior } from './useDialogBehavior';

interface ModalProps {
  isOpen?: boolean;
  onClose: () => void;
  /** Accessible name: pass either a label or the id of the visible title. */
  label?: string;
  labelledBy?: string;
  /** Classes for the white panel. */
  panelClassName?: string;
  /** Close when clicking the dimmed backdrop (default true). */
  closeOnBackdrop?: boolean;
  zIndexClassName?: string;
  /** Panel scrolls itself (default). Set false when the panel manages its own scroll area. */
  scrollable?: boolean;
  children: React.ReactNode;
}

/**
 * Accessible modal shell: dimmed backdrop + dialog panel with role="dialog",
 * Esc to close, focus trap, focus restore and scroll lock.
 */
export const Modal: React.FC<ModalProps> = ({
  isOpen = true,
  onClose,
  label,
  labelledBy,
  panelClassName = '',
  closeOnBackdrop = true,
  zIndexClassName = 'z-50',
  scrollable = true,
  children,
}) => {
  const panelRef = useDialogBehavior<HTMLDivElement>(isOpen, onClose);
  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClassName} flex items-end sm:items-center justify-center p-0 sm:p-4 bg-zinc-950/50 backdrop-blur-[2px] animate-fade-in`}
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        data-dialog-panel
        className={`w-full bg-white text-zinc-900 shadow-2xl border border-zinc-200/80 rounded-t-2xl sm:rounded-2xl max-h-[92vh] ${
          scrollable ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden'
        } focus:outline-none animate-pop-in ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
};
