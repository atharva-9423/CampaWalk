import { useEffect } from 'react';
import { X } from 'lucide-react';

export function SheetModal({ open, onClose, title, subtitle, pillLabel, tone = 'cherry', headerAction, children }) {
  useEffect(() => {
    if (!open) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;

  const toneClasses = {
    cherry: {
      shell: 'bg-oat text-bordeaux',
      header: 'bg-cherry text-vanilla border-b-[1.5px] border-bordeaux',
      sub: 'text-gold-light',
      pill: 'bg-gold text-bordeaux border border-bordeaux',
      handle: 'bg-vanilla/50',
    },
    neutral: {
      shell: 'bg-vanilla text-charcoal',
      header: 'bg-teal text-vanilla border-b-[1.5px] border-bordeaux',
      sub: 'text-teal-soft',
      pill: 'bg-vanilla text-bordeaux border border-bordeaux',
      handle: 'bg-vanilla/50',
    },
  };
  const palette = toneClasses[tone === 'neutral' ? 'neutral' : 'cherry'];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-bordeaux/60 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Details'}
      onClick={onClose}
    >
      <div
        className={`animate-cw-sheet w-full sm:max-w-xl max-h-[92dvh] overflow-hidden flex flex-col rounded-t-[1.85rem] sm:rounded-[1.85rem] border-[1.5px] border-bordeaux shadow-nb-lg ${palette.shell}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`px-5 pt-3 pb-4 shrink-0 ${palette.header}`}>
          <div className={`w-12 h-1 rounded-full mx-auto mb-3 sm:hidden ${palette.handle}`} aria-hidden="true" />
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="cw-icon-btn w-9 h-9"
              aria-label="Close details"
            >
              <X className="w-4 h-4" />
            </button>
            {pillLabel && (
              <span className={`inline-flex items-center rounded-full px-4 py-1 text-[11px] font-extrabold tracking-wider uppercase truncate max-w-[60%] ${palette.pill}`}>
                {pillLabel}
              </span>
            )}
            <div className="w-9 flex justify-end">{headerAction}</div>
          </div>
          {(title || subtitle) && (
            <div className="mt-3.5 text-center px-2">
              {title && <h2 className="text-2xl sm:text-3xl font-black tracking-tight">{title}</h2>}
              {subtitle && <p className={`text-sm mt-1 font-medium ${palette.sub}`}>{subtitle}</p>}
            </div>
          )}
        </div>
        <div className="px-5 py-5 space-y-3 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
