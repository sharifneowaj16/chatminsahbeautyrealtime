'use client';

import React, { useEffect, useState } from 'react';
import { SearchBarStyleId } from '@/types/navigation-config';
import LinearDarkSearchWrapper from './variants/LinearDarkSearchWrapper';
import RoyalForestSearchWrapper from './variants/RoyalForestSearchWrapper';
import DualSegmentedSearchWrapper from './variants/DualSegmentedSearchWrapper';

interface DynamicSearchWrapperProps {
  styleId?: SearchBarStyleId;
  children: React.ReactNode;
  className?: string;
}

let cachedSearchBarStyle: SearchBarStyleId | null = null;
let searchBarStylePromise: Promise<SearchBarStyleId | null> | null = null;

export const DynamicSearchWrapper: React.FC<DynamicSearchWrapperProps> = ({
  styleId: controlledStyleId,
  children,
  className = '',
}) => {
  const [styleId, setStyleId] = useState<SearchBarStyleId>(
    controlledStyleId || cachedSearchBarStyle || 'style-01'
  );

  useEffect(() => {
    if (controlledStyleId) {
      setStyleId(controlledStyleId);
      return;
    }

    let active = true;
    if (cachedSearchBarStyle) {
      setStyleId(cachedSearchBarStyle);
    } else {
      if (!searchBarStylePromise) {
        searchBarStylePromise = fetch('/api/navigation-config')
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            const next = (data?.config?.searchBarStyle as SearchBarStyleId | undefined) || null;
            if (next) cachedSearchBarStyle = next;
            return next;
          })
          .catch(() => null)
          .finally(() => {
            searchBarStylePromise = null;
          });
      }
      void searchBarStylePromise.then((next) => {
        if (active && next) setStyleId(next);
      });
    }

    const handleUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<{ searchBarStyle?: SearchBarStyleId }>;
      if (customEvent.detail?.searchBarStyle) {
        cachedSearchBarStyle = customEvent.detail.searchBarStyle;
        setStyleId(customEvent.detail.searchBarStyle);
      }
    };

    window.addEventListener('minsah:navigation-config-updated', handleUpdate);
    return () => {
      active = false;
      window.removeEventListener('minsah:navigation-config-updated', handleUpdate);
    };
  }, [controlledStyleId]);

  switch (styleId) {
    case 'style-03':
      return (
        <RoyalForestSearchWrapper className={className}>
          {children}
        </RoyalForestSearchWrapper>
      );
    case 'style-07':
      return (
        <DualSegmentedSearchWrapper className={className}>
          {children}
        </DualSegmentedSearchWrapper>
      );
    case 'style-01':
    default:
      return (
        <LinearDarkSearchWrapper className={className}>
          {children}
        </LinearDarkSearchWrapper>
      );
  }
};

export default DynamicSearchWrapper;

