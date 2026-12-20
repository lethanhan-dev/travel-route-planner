import { useTranslation } from 'react-i18next';
import { CATEGORY_FILTERS } from '../lib/categories';
import type { SpotFilterCounts } from '../lib/spotFilters';
import type { SpotVisitedFilter } from '../lib/spotList';

export interface SpotFilterBarProps {
  totalSpots: number;
  categoryFilter: string;
  visitedFilter: SpotVisitedFilter;
  openNowOnly: boolean;
  hasActiveFilters: boolean;
  counts: SpotFilterCounts;
  onCategoryChange: (id: string) => void;
  onVisitedChange: (filter: SpotVisitedFilter) => void;
  onOpenNowChange: (openNow: boolean) => void;
  onReset: () => void;
  variant?: 'desktop' | 'mobile';
  className?: string;
}

export function SpotFilterBar({
  totalSpots,
  categoryFilter,
  visitedFilter,
  openNowOnly,
  hasActiveFilters,
  counts,
  onCategoryChange,
  onVisitedChange,
  onOpenNowChange,
  onReset,
  variant = 'desktop',
  className = '',
}: SpotFilterBarProps): React.JSX.Element | null {
  const { t } = useTranslation();

  if (totalSpots === 0 && !hasActiveFilters) {
    return null;
  }

  const isMobile = variant === 'mobile';
  const visibleFilters = CATEGORY_FILTERS.filter(
    (filter) =>
      filter.id === 'all' || (counts.byCategory[filter.id] ?? 0) > 0 || filter.id === categoryFilter,
  );

  const categoryRowClass = isMobile
    ? 'flex items-center gap-1 overflow-x-auto pb-0.5 thin-scrollbar'
    : 'flex flex-wrap gap-1';
  const statusRowClass = isMobile
    ? 'flex items-center gap-1 overflow-x-auto pb-0.5 thin-scrollbar'
    : 'flex flex-wrap items-center gap-1';
  const categoryPillBase = isMobile
    ? 'min-h-[30px] shrink-0 rounded-full px-2.5 text-[11px] font-semibold transition'
    : 'min-h-[26px] rounded-full px-2 py-0.5 text-[11px] font-semibold transition';
  const statusPillBase = isMobile
    ? 'inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition'
    : 'inline-flex min-h-[26px] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition';

  return (
    <div className={`space-y-1.5 ${className}`.trim()}>
      <div role="group" aria-label={t('spotFilters.categoryFiltersAria')} className={categoryRowClass}>
        {visibleFilters.map((filter) => {
          const active = filter.id === categoryFilter;
          const count = counts.byCategory[filter.id] ?? 0;
          return (
            <button
              key={filter.id}
              type="button"
              onClick={() => onCategoryChange(filter.id)}
              aria-pressed={active}
              className={`${categoryPillBase} ${
                active
                  ? 'bg-ink-900 text-white'
                  : count > 0
                    ? 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                    : 'bg-slate-50 text-slate-400'
              }`}
            >
              {t(filter.labelKey)}
              <span className={`ml-1 tabular-nums ${active ? 'text-white/60' : 'text-slate-400'}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div role="group" aria-label={t('spotFilters.statusFiltersAria')} className={statusRowClass}>
        <button
          type="button"
          onClick={() => onVisitedChange(visitedFilter === 'pending' ? 'all' : 'pending')}
          aria-pressed={visitedFilter === 'pending'}
          className={`${statusPillBase} ${
            visitedFilter === 'pending'
              ? 'border-brand-600 bg-brand-50 text-brand-700'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span>{t('spotFilters.pending')}</span>
          <span
            className={`tabular-nums ${
              visitedFilter === 'pending' ? 'text-brand-600/80' : 'text-slate-400'
            }`}
          >
            {counts.pending}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onVisitedChange(visitedFilter === 'visited' ? 'all' : 'visited')}
          aria-pressed={visitedFilter === 'visited'}
          className={`${statusPillBase} ${
            visitedFilter === 'visited'
              ? 'border-brand-600 bg-brand-50 text-brand-700'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span>{t('spotFilters.visited')}</span>
          <span
            className={`tabular-nums ${
              visitedFilter === 'visited' ? 'text-brand-600/80' : 'text-slate-400'
            }`}
          >
            {counts.visited}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenNowChange(!openNowOnly)}
          aria-pressed={openNowOnly}
          aria-label={t('spotFilters.openNowAria')}
          className={`${statusPillBase} ${
            openNowOnly
              ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>{t('spotFilters.openNow')}</span>
          <span
            className={`tabular-nums ${openNowOnly ? 'text-emerald-600/80' : 'text-slate-400'}`}
          >
            {counts.openNow}
          </span>
        </button>

        {hasActiveFilters ? (
          <button
            type="button"
            onClick={onReset}
            aria-label={t('spotFilters.clearFilterAria')}
            className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            {t('spotFilters.clearFilters')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
