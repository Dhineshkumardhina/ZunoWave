import React from 'react';
import { useApp } from '../context/AppContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useApp();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
    >
      {toasts.map((toast) => {
        const style =
          toast.tone === 'success'
            ? 'bg-success-container text-on-success-container border-success/30'
            : toast.tone === 'warning'
              ? 'bg-warning-container text-on-warning-container border-warning/30'
              : toast.tone === 'error'
                ? 'bg-light-error-container text-light-on-error-container border-light-error/30'
                : 'bg-light-inverse-surface text-light-inverse-on-surface border-transparent';

        const icon =
          toast.tone === 'success'
            ? 'check_circle'
            : toast.tone === 'warning'
              ? 'warning'
              : toast.tone === 'error'
                ? 'error'
                : 'info';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-lg text-[13px] font-medium transition-all ${style}`}
          >
            <span className="material-symbols-outlined text-[18px] shrink-0">{icon}</span>
            <span className="flex-1 leading-snug">{toast.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="opacity-70 hover:opacity-100 p-0.5 rounded shrink-0"
              aria-label="Dismiss notification"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        );
      })}
    </div>
  );
};
