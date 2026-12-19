import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { X } from 'lucide-react';
import { prefersReducedMotion } from '../hooks/useGsapReveal';

/**
 * Viewport-level modal/sheet rendered via React Portal into document.body
 * with crisp flat Sky/White styling and smooth GSAP entrance.
 */
export function SheetModal({
  open,
  onClose,
  title,
  subtitle,
  pillLabel,
  tone = 'cherry',
  headerAction,
  children,
}) {
  const backdropRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  useLayoutEffect(() => {
    if (!open || prefersReducedMotion()) return undefined;
    const ctx = gsap.context(() => {
      if (backdropRef.current) {
        gsap.fromTo(
          backdropRef.current,
          { opacity: 0 },
          { opacity: 1, duration: 0.22, ease: 'power2.out' }
        );
      }
      if (panelRef.current) {
        gsap.fromTo(
          panelRef.current,
          { opacity: 0, y: 18 },
          {
            opacity: 1,
            y: 0,
            duration: 0.34,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
          }
        );
      }
    });
    return () => ctx.revert();
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const toneClasses = {
    cherry: {
      shell: 'bg-[#F7D15C] text-[#1A1A1A]',
      header: 'bg-[#F7D15C] text-[#1A1A1A] border-b border-[#1A1A1A]/10',
      sub: 'text-[#1A1A1A]/75',
      pill: 'bg-[#1A1A1A] text-white',
      handle: 'bg-[#1A1A1A]/25',
    },
    neutral: {
      shell: 'bg-[#F2F1E8] text-[#1A1A1A]',
      header: 'bg-[#6E46F4] text-white border-b border-transparent',
      sub: 'text-white/85',
      pill: 'bg-white text-[#1A1A1A]',
      handle: 'bg-white/60',
    },
  };
  const palette = toneClasses[tone === 'neutral' ? 'neutral' : 'cherry'];

  return createPortal(
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-[#14191F]/35 p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Details'}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className={`w-full sm:max-w-xl max-h-[88dvh] overflow-hidden flex flex-col rounded-t-[1.75rem] sm:rounded-[1.75rem] border border-greige shadow-nb-lg ${palette.shell}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`px-5 pt-3.5 pb-4 shrink-0 ${palette.header}`}>
          <div className={`w-10 h-1 rounded-full mx-auto mb-3 sm:hidden ${palette.handle}`} aria-hidden="true" />
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="cw-icon-btn w-9 h-9 shrink-0"
              aria-label="Close details"
            >
              <X className="w-4 h-4" />
            </button>
            {pillLabel && (
              <span
                className={`inline-flex items-center rounded-full px-3.5 py-1 text-[11px] font-bold tracking-wider uppercase truncate max-w-[65%] ${palette.pill}`}
              >
                {pillLabel}
              </span>
            )}
            <div className="w-9 flex justify-end shrink-0">{headerAction}</div>
          </div>
          {(title || subtitle) && (
            <div className="mt-3 text-center px-2">
              {title && (
                <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight leading-snug">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className={`text-xs sm:text-sm mt-1 font-medium break-words ${palette.sub}`}>
                  {subtitle}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="mx-3 mb-3 rounded-[1.5rem] bg-white px-5 py-4 space-y-3 overflow-y-auto overscroll-contain text-[#1F1F1D]">{children}</div>
      </div>
    </div>,
    document.body
  );
}
