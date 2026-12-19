import { useEffect, useRef } from 'react';

const LIVE_UPDATE_EVENT = 'cw:data-updated';

/**
 * Broadcast an instant refresh signal to all mounted views in the current tab
 * after any mutation (report created, verified, rejected, assigned, deleted, etc.).
 */
export function emitDataUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LIVE_UPDATE_EVENT));
  }
}

/**
 * Keep a view's data automatically synchronized with the backend without manual refresh:
 * - Polls silently every `intervalMs` ONLY while the browser tab is visible
 * - Refreshes immediately when the tab regains focus or network reconnects
 * - Refreshes immediately whenever `emitDataUpdated()` fires after any mutation
 */
export function useLiveRefresh(callback, { intervalMs = 8000, enabled = true } = {}) {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (!enabled) return undefined;

    const trigger = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      cbRef.current();
    };

    const intervalId = setInterval(trigger, intervalMs);
    window.addEventListener('focus', trigger);
    window.addEventListener('online', trigger);
    window.addEventListener(LIVE_UPDATE_EVENT, trigger);
    document.addEventListener('visibilitychange', trigger);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', trigger);
      window.removeEventListener('online', trigger);
      window.removeEventListener(LIVE_UPDATE_EVENT, trigger);
      document.removeEventListener('visibilitychange', trigger);
    };
  }, [intervalMs, enabled]);
}
