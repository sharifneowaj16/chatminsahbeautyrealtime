'use client';

import { forwardRef, type ButtonHTMLAttributes, type MouseEvent } from 'react';
import { usePathname } from 'next/navigation';
import {
  handleDirectionalPillEnter,
  handleDirectionalPillLeave,
} from '@/lib/ui/directional-pill';

type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'danger'
  | 'checkout-pill'
  | 'slide-add'
  | 'border-draw'
  | 'unstyled';
type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon';

type ButtonBaseProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  fullWidth?: boolean;
};

type TextButtonProps = ButtonBaseProps & {
  size?: Exclude<ButtonSize, 'icon'>;
};

type IconButtonProps = ButtonBaseProps & {
  size: 'icon';
  'aria-label'?: string;
};

export type ButtonProps = TextButtonProps | IconButtonProps;

const variants: Record<Exclude<ButtonVariant, 'unstyled'>, string> = {
  primary:
    'bg-[#1C3A13] text-white [@media(hover:hover)]:hover:bg-[#2A521D] active:scale-[0.98] disabled:bg-[#F2F2F2] disabled:text-[#8F8F8F] disabled:shadow-none',
  secondary:
    'border border-[#D4D4D4] bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)] [@media(hover:hover)]:hover:border-[#1C3A13] [@media(hover:hover)]:hover:text-[#1C3A13] active:scale-[0.98] disabled:border-[#E2DED8] disabled:bg-[#F2F2F2] disabled:text-[#8F8F8F] disabled:shadow-none',
  ghost:
    'bg-transparent text-[#171717] [@media(hover:hover)]:hover:bg-[#1C3A13]/[0.08] active:scale-[0.98] disabled:text-[#8F8F8F]',
  danger:
    'bg-[#C81E1E] text-white [@media(hover:hover)]:hover:bg-[#A61818] active:scale-[0.98] disabled:bg-[#F2F2F2] disabled:text-[#8F8F8F] disabled:shadow-none',
  'checkout-pill':
    'minsah-pill-slide rounded-full bg-[#1C3A13] text-white shadow-[0_6px_18px_rgba(28,58,19,0.22)]',
  'slide-add':
    'minsah-btn-slide rounded-[8px]',
  'border-draw':
    'minsah-btn-border-draw rounded-[8px]',
};

const adminVariants: Record<Exclude<ButtonVariant, 'unstyled'>, string> = {
  primary:
    'bg-[#5e6ad2] text-white hover:bg-[#6d78d5] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] disabled:bg-white/[0.04] disabled:text-[#62666d] border border-transparent',
  secondary:
    'border border-[#232636] bg-[#161824] text-[#f7f8f8] hover:bg-white/[0.06] hover:border-white/20 disabled:border-[#232636] disabled:text-[#62666d]',
  ghost:
    'bg-transparent text-[#8a8f98] hover:bg-white/[0.06] hover:text-[#f7f8f8] disabled:text-[#62666d]',
  danger:
    'bg-rose-600 text-white hover:bg-rose-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] disabled:bg-white/[0.04] disabled:text-[#62666d] border border-transparent',
  'checkout-pill':
    'bg-[#5e6ad2] text-white hover:bg-[#6d78d5] rounded-full disabled:bg-white/[0.04] disabled:text-[#62666d]',
  'slide-add':
    'border border-[#232636] bg-[#161824] text-[#f7f8f8] hover:bg-white/[0.06]',
  'border-draw':
    'border border-[#232636] bg-[#161824] text-[#f7f8f8] hover:bg-white/[0.06]',
};

const sizes: Record<ButtonSize, string> = {
  xs: 'min-h-[44px] sm:min-h-[24px] sm:h-6 rounded-[6px] px-2.5 text-xs font-medium tracking-tight',
  sm: 'min-h-[44px] sm:min-h-[32px] sm:h-8 rounded-[6px] px-3 text-sm font-medium tracking-tight',
  md: 'min-h-[44px] sm:min-h-[40px] sm:h-10 rounded-[6px] px-4 text-sm font-medium tracking-tight',
  lg: 'h-12 min-h-[48px] rounded-[8px] px-6 text-base font-medium tracking-tight',
  icon: 'h-11 w-11 sm:h-10 sm:w-10 rounded-[8px] p-0 flex items-center justify-center',
};

const adminSizes: Record<ButtonSize, string> = {
  xs: 'h-6 min-h-6 rounded-md px-2 py-0.5 text-[11px] font-medium tracking-tight',
  sm: 'h-7 min-h-7 rounded-md px-4 py-1 text-xs font-medium tracking-tight',
  md: 'h-8 min-h-8 rounded-md px-5 py-1.5 text-xs font-medium tracking-tight',
  lg: 'h-9 min-h-9 rounded-md px-6 py-2 text-sm font-medium tracking-tight',
  icon: 'h-7 min-h-7 w-7 min-w-7 rounded-md p-0',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    className = '',
    variant,
    size,
    fullWidth = false,
    type = 'button',
    onMouseEnter,
    onMouseLeave,
    ...props
  },
  ref,
) {
  const pathname = usePathname();
  const isAdmin = Boolean(pathname?.startsWith('/admin'));

  const activeVariants = isAdmin ? adminVariants : variants;
  const activeSizes = isAdmin ? adminSizes : sizes;

  const resolvedVariant = variant ?? (isAdmin && /\bbg-/.test(className) ? 'unstyled' : 'primary');
  const variantClass = resolvedVariant === 'unstyled' ? '' : activeVariants[resolvedVariant];

  const resolvedSize = size ?? (isAdmin && /\b(h-|p[xy]?-)/.test(className) ? undefined : 'md');
  const sizeClass = resolvedSize ? activeSizes[resolvedSize] : '';
  const isDirectionalPill = !isAdmin && resolvedVariant === 'checkout-pill';

  const handleEnter = (e: MouseEvent<HTMLButtonElement>) => {
    if (isDirectionalPill) handleDirectionalPillEnter(e);
    onMouseEnter?.(e);
  };

  const handleLeave = (e: MouseEvent<HTMLButtonElement>) => {
    if (isDirectionalPill) handleDirectionalPillLeave(e);
    onMouseLeave?.(e);
  };

  return (
    <button
      ref={ref}
      type={type}
      data-icon-only={resolvedSize === 'icon' ? 'true' : undefined}
      data-enter={isDirectionalPill ? 'left' : undefined}
      onMouseEnter={isDirectionalPill || onMouseEnter ? handleEnter : undefined}
      onMouseLeave={isDirectionalPill || onMouseLeave ? handleLeave : undefined}
      className={`minsah-control inline-flex shrink-0 whitespace-nowrap items-center justify-center gap-2 leading-none tabular-nums touch-manipulation select-none ${sizeClass} ${variantClass} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...props}
    />
  );
});
