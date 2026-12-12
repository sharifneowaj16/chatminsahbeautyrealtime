import type React from 'react';

export type PointerSide = 'left' | 'right' | 'top' | 'bottom';

function supportsFineHover(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function getPointerSide(
  clientX: number,
  clientY: number,
  el: HTMLElement,
): PointerSide {
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return 'left';
  const x = (clientX - rect.left - rect.width / 2) / (rect.width / 2);
  const y = (clientY - rect.top - rect.height / 2) / (rect.height / 2);
  if (Math.abs(x) > Math.abs(y)) {
    return x > 0 ? 'right' : 'left';
  }
  return y > 0 ? 'bottom' : 'top';
}

export function handleDirectionalPillEnter(
  event: React.MouseEvent<HTMLElement>,
): void {
  if (!supportsFineHover()) return;
  const el = event.currentTarget;
  const side = getPointerSide(event.clientX, event.clientY, el);
  el.dataset.enterPrep = 'true';
  el.dataset.enter = side;
  // Force style flush so the ::before layer jumps to the entry edge before animating in.
  void el.offsetWidth;
  delete el.dataset.enterPrep;
}

export function handleDirectionalPillLeave(
  event: React.MouseEvent<HTMLElement>,
): void {
  if (!supportsFineHover()) return;
  const el = event.currentTarget;
  el.dataset.enter = getPointerSide(event.clientX, event.clientY, el);
}

export const directionalPillHandlers = {
  onMouseEnter: handleDirectionalPillEnter,
  onMouseLeave: handleDirectionalPillLeave,
} as const;
