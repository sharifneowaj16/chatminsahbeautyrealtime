import Image from 'next/image';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

export interface HomeCategory {
  id: string;
  name: string;
  slug: string;
  icon: string;
  color: string;
}

function getCategoryHref(category: HomeCategory) {
  const slug = category.slug || category.name.toLowerCase().replace(/\s+/g, '-');
  return `/categories/${slug}`;
}

function isImageIcon(icon: string) {
  return icon.startsWith('/') || icon.startsWith('http') || icon.startsWith('data:');
}

interface HomeCategoriesSectionProps {
  categories: HomeCategory[];
  title?: string;
  subtitle?: string;
  itemsToShow?: number;
  showViewAll?: boolean;
  selectedCategoryIds?: string[];
}

export default function HomeCategoriesSection({
  categories,
  title = 'Category Shortcuts',
  subtitle = 'Find your beauty essentials faster',
  itemsToShow = 8,
  showViewAll = true,
  selectedCategoryIds = [],
}: HomeCategoriesSectionProps) {
  const selectedSet = new Set(selectedCategoryIds.map((item) => item.toLowerCase()));
  const filteredCategories = selectedSet.size > 0
    ? categories.filter(
        (category) =>
          selectedSet.has(category.id.toLowerCase()) ||
          selectedSet.has(category.slug.toLowerCase()) ||
          selectedSet.has(category.name.toLowerCase())
      )
    : categories;
  const limit = Math.max(1, Math.min(16, itemsToShow));
  const visibleCategories = filteredCategories.filter((c) => Boolean(c.name)).slice(0, limit);

  if (visibleCategories.length === 0) {
    return null;
  }

  return (
    <section className="bg-white px-4 py-10 lg:px-8 lg:py-14">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight text-minsah-dark">{title}</h2>
            {subtitle && <p className="mt-1 text-xs font-normal text-minsah-secondary">{subtitle}</p>}
          </div>
          {showViewAll && (
            <Link
              href="/categories"
              aria-label="View all categories"
              className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-minsah-surface-subtle px-4 py-2 text-xs font-semibold text-minsah-primary transition hover:bg-minsah-accent"
            >
              View All <ChevronRight size={14} />
            </Link>
          )}
        </div>

        <div className="flex min-h-[112px] gap-4 overflow-x-auto pb-2 no-scrollbar sm:grid sm:grid-cols-4 lg:grid-cols-8 lg:overflow-visible">
          {visibleCategories.map((category) => (
            <Link
              key={category.id || category.name}
              href={getCategoryHref(category)}
              className="group flex w-20 flex-shrink-0 flex-col items-center gap-2 rounded-xl p-2 transition hover:bg-minsah-surface-subtle sm:w-auto"
            >
              <div className={`relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full ${category.color} text-minsah-primary ring-1 ring-stone-200/70 transition group-hover:scale-105`}>
                {category.icon && isImageIcon(category.icon) ? (
                  <Image
                    src={category.icon}
                    alt={category.name}
                    fill
                    sizes="64px"
                    className="object-cover"
                  />
                ) : (
                  <span className="text-lg font-bold">{category.name.charAt(0).toUpperCase()}</span>
                )}
              </div>
              <span className="min-h-[28px] text-center text-xs font-medium leading-4 text-minsah-dark line-clamp-2">
                {category.name}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
