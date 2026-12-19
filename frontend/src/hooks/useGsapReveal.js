import { useLayoutEffect } from 'react';
import gsap from 'gsap';

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Smooth, reduced-motion-safe GSAP entrance hook scoped to a container ref.
 * Targets any child with `[data-gsap="stagger"]` (or custom selector).
 */
export function useGsapStagger(containerRef, deps = [], selector = '[data-gsap="item"]') {
  useLayoutEffect(() => {
    const root = containerRef?.current;
    if (!root || prefersReducedMotion()) return undefined;

    const ctx = gsap.context(() => {
      const targets = root.querySelectorAll(selector);
      if (!targets.length) return;
      gsap.fromTo(
        targets,
        { opacity: 0, y: 14 },
        {
          opacity: 1,
          y: 0,
          duration: 0.52,
          stagger: 0.06,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        }
      );
    }, root);

    return () => ctx.revert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * Smooth page transition whenever the active route pathname changes.
 */
export function useGsapPageEnter(ref, key) {
  useLayoutEffect(() => {
    const el = ref?.current;
    if (!el || prefersReducedMotion()) return undefined;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        el,
        { opacity: 0, y: 10 },
        {
          opacity: 1,
          y: 0,
          duration: 0.38,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        }
      );
    }, el);

    return () => ctx.revert();
  }, [ref, key]);
}
