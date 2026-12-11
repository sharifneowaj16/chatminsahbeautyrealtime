'use client';

import React, { useMemo } from 'react';
import {
  Home,
  ShoppingBag,
  Grid,
  Search,
  Sparkles,
  Clock,
  Heart,
  Bell,
  User,
} from 'lucide-react';
import { NavButtonKey } from '@/types/navigation-config';
import {
  parseSafeSvgIcon,
  toReactSvgProps,
  type SafeSvgNode,
} from '@/lib/navigation/svg-sanitizer';

interface SafeSvgRendererProps {
  buttonKey: NavButtonKey;
  iconType?: 'system' | 'custom_svg';
  customSvg?: string;
  className?: string;
  active?: boolean;
}

const SYSTEM_ICONS: Record<NavButtonKey, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  home_shop: Home,
  categories: Grid,
  cart_drawer: ShoppingBag,
  search: Search,
  offers: Sparkles,
  recent: Clock,
  wishlist: Heart,
  notifications: Bell,
  account: User,
};

function renderSafeSvgNodes(nodes: SafeSvgNode[], keyPrefix = 'n'): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    const props = {
      ...toReactSvgProps(node.attrs),
      key,
    };
    const children =
      node.children.length > 0 ? renderSafeSvgNodes(node.children, key) : undefined;
    return React.createElement(node.tag, props, children);
  });
}

export const SafeSvgRenderer: React.FC<SafeSvgRendererProps> = ({
  buttonKey,
  iconType = 'system',
  customSvg,
  className = 'w-5 h-5',
  active = false,
}) => {
  const parsedSvg = useMemo(() => {
    if (iconType !== 'custom_svg' || !customSvg) return null;
    return parseSafeSvgIcon(customSvg);
  }, [iconType, customSvg]);

  // Render strictly allowlisted SVG AST via pure React.createElement (no raw HTML injection)
  if (parsedSvg) {
    const rootReactProps = toReactSvgProps(parsedSvg.attrs);
    return (
      <span className="inline-flex items-center justify-center shrink-0 [&>svg]:w-full [&>svg]:h-full">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox={parsedSvg.viewBox}
          fill={rootReactProps.fill || 'none'}
          stroke={rootReactProps.stroke || 'currentColor'}
          strokeWidth={rootReactProps.strokeWidth}
          strokeLinecap={rootReactProps.strokeLinecap as 'butt' | 'round' | 'square' | undefined}
          strokeLinejoin={rootReactProps.strokeLinejoin as 'miter' | 'round' | 'bevel' | undefined}
          className={className}
          aria-hidden="true"
        >
          {renderSafeSvgNodes(parsedSvg.children)}
        </svg>
      </span>
    );
  }

  // Fallback to system icon
  const IconComponent = SYSTEM_ICONS[buttonKey] || Home;
  return (
    <IconComponent
      className={className}
      strokeWidth={active ? 2.25 : 1.75}
      aria-hidden="true"
    />
  );
};

export default SafeSvgRenderer;
