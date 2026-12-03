import React, { useCallback, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { FeedbackContext, type FeedbackApi, type PromptOptions, type ToastTone } from './feedback-context';
import { Modal } from './Modal';
import { CloseButton } from './CloseButton';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface DialogState extends PromptOptions {
  kind: 'confirm' | 'prompt';
  resolve: (value: boolean | string | null) => void;
}

const TOAST_STYLES: Record<ToastTone, { icon: React.ReactNode; className: string }> = {
  success: {
    icon: <CheckCircle2 className="w-5 h-5 text-emerald-600" aria-hidden="true" />,
    className: 'border-emerald-200',
  },
  error: {
    icon: <AlertCircle className="w-5 h-5 text-rose-600" aria-hidden="true" />,
    className: 'border-rose-200',
  },
  info: {
    icon: <Info className="w-5 h-5 text-sky-600" aria-hidden="true" />,
    className: 'border-zinc-200',
  },
};

export const FeedbackProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const [promptError, setPromptError] = useState('');
  const idRef = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const id = ++idRef.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      // Errors stay longer so they can be read
      window.setTimeout(() => dismiss(id), tone === 'error' ? 7000 : 4500);
    },
    [dismiss]
  );

  const api = useMemo<FeedbackApi>(
    () => ({
      toast,
      success: (m) => toast(m, 'success'),
      error: (m) => toast(m, 'error'),
      info: (m) => toast(m, 'info'),
      confirm: (opts) =>
        new Promise<boolean>((resolve) => {
          setDialog({ ...opts, kind: 'confirm', resolve: (v) => resolve(Boolean(v)) });
        }),
      prompt: (opts) =>
        new Promise<string | null>((resolve) => {
          setPromptValue('');
          setPromptError('');
          setDialog({ ...opts, kind: 'prompt', resolve: (v) => resolve(typeof v === 'string' ? v : null) });
        }),
    }),
    [toast]
  );

  const closeDialog = (value: boolean | string | null) => {
    dialog?.resolve(value);
    setDialog(null);
  };

  const submitDialog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dialog) return;
    if (dialog.kind === 'prompt') {
      const trimmed = promptValue.trim();
      if ((dialog.required ?? true) && !trimmed) {
        setPromptError('Vui lòng nhập nội dung trước khi xác nhận.');
        return;
      }
      closeDialog(trimmed);
      return;
    }
    closeDialog(true);
  };

  const isDanger = dialog?.tone === 'danger';

  return (
    <FeedbackContext.Provider value={api}>
      {children}

      {/* Toast region: polite live region, bottom-center on mobile, bottom-right on desktop */}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="fixed z-[90] bottom-4 inset-x-4 sm:inset-x-auto sm:right-5 sm:bottom-5 flex flex-col gap-2 sm:w-[380px] pointer-events-none"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start gap-3 bg-white border ${TOAST_STYLES[t.tone].className} shadow-lg shadow-zinc-900/10 rounded-xl pl-3.5 pr-1.5 py-2.5 animate-toast-in`}
          >
            <span className="mt-0.5 flex-shrink-0">{TOAST_STYLES[t.tone].icon}</span>
            <p className="flex-1 text-sm text-zinc-800 leading-snug py-0.5">{t.message}</p>
            <CloseButton size="sm" label="Ẩn thông báo" onClick={() => dismiss(t.id)} className="-my-0.5" />
          </div>
        ))}
      </div>

      {dialog && (
        <Modal
          onClose={() => closeDialog(dialog.kind === 'prompt' ? null : false)}
          labelledBy="feedback-dialog-title"
          zIndexClassName="z-[80]"
          panelClassName="sm:max-w-md"
        >
          <form onSubmit={submitDialog} className="p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              {isDanger && (
                <span className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 inline-flex items-center justify-center flex-shrink-0">
                  <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                </span>
              )}
              <div className="space-y-1.5 min-w-0">
                <h2 id="feedback-dialog-title" className="text-base font-semibold text-zinc-900">
                  {dialog.title}
                </h2>
                {dialog.message && <p className="text-sm text-zinc-600 leading-relaxed">{dialog.message}</p>}
              </div>
            </div>

            {dialog.kind === 'prompt' && (
              <div className="space-y-1.5">
                <label htmlFor="feedback-dialog-input" className="block text-xs font-semibold text-zinc-700">
                  {dialog.inputLabel || 'Nội dung'}
                </label>
                {dialog.multiline ?? true ? (
                  <textarea
                    id="feedback-dialog-input"
                    data-autofocus
                    rows={3}
                    value={promptValue}
                    onChange={(e) => {
                      setPromptValue(e.target.value);
                      if (promptError) setPromptError('');
                    }}
                    placeholder={dialog.placeholder}
                    aria-invalid={Boolean(promptError)}
                    aria-describedby={promptError ? 'feedback-dialog-error' : undefined}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-zinc-300 rounded-xl resize-none focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 aria-[invalid=true]:border-rose-400"
                  />
                ) : (
                  <input
                    id="feedback-dialog-input"
                    data-autofocus
                    value={promptValue}
                    onChange={(e) => {
                      setPromptValue(e.target.value);
                      if (promptError) setPromptError('');
                    }}
                    placeholder={dialog.placeholder}
                    aria-invalid={Boolean(promptError)}
                    aria-describedby={promptError ? 'feedback-dialog-error' : undefined}
                    className="w-full h-11 px-3 text-sm bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 aria-[invalid=true]:border-rose-400"
                  />
                )}
                {promptError && (
                  <p id="feedback-dialog-error" className="text-xs font-medium text-rose-600">
                    {promptError}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                data-autofocus={dialog.kind === 'confirm' && isDanger ? true : undefined}
                onClick={() => closeDialog(dialog.kind === 'prompt' ? null : false)}
                className="h-11 px-4 rounded-xl text-sm font-semibold text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 transition-colors cursor-pointer"
              >
                {dialog.cancelLabel || 'Hủy'}
              </button>
              <button
                type="submit"
                data-autofocus={dialog.kind === 'confirm' && !isDanger ? true : undefined}
                className={`h-11 px-5 rounded-xl text-sm font-semibold text-white transition-colors cursor-pointer ${
                  isDanger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                {dialog.confirmLabel || 'Xác nhận'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </FeedbackContext.Provider>
  );
};
