import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { resolveDayDate, type DayFilter, type TripDaysSummary } from '@travel-planner/shared';

export type DayChipVariant = 'desktop' | 'mobile' | 'full';

export interface DayFilterBarProps {
  tripDays: TripDaysSummary;
  startDate?: string | null;
  value: DayFilter;
  onChange: (next: DayFilter) => void;
  variant?: 'desktop' | 'mobile';
  className?: string;
}

function weekdayLabels(t: TFunction): readonly string[] {
  return t('itinerary.weekdays', { returnObjects: true }) as unknown as readonly string[];
}

/** Localized short weekday (`CN`, `T2`…`T7`) for a UTC day-of-week index. */
function weekdayLabel(dayOfWeek: number, t: TFunction): string {
  return weekdayLabels(t)[dayOfWeek] ?? '';
}

/** `DD/MM` date label used by the itinerary chips. */
function shortDate(month: number, day: number): string {
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
}

/**
 * Label for an itinerary day pill. Falls back to `Ngày N` when the trip has no
 * (or an invalid) start date, so chips never invent a calendar date.
 */
export function formatDayChipLabel(
  dayNumber: number,
  startDate: string | null | undefined,
  variant: DayChipVariant,
  t: TFunction,
): string {
  const resolved = resolveDayDate(startDate, dayNumber);
  if (!resolved) {
    return t('itinerary.dayLabel', { day: dayNumber });
  }
  const weekday = weekdayLabel(resolved.dayOfWeek, t);
  if (variant === 'mobile') {
    return t('itinerary.dayWithWeekday', { day: dayNumber, weekday });
  }
  return t('itinerary.dayWithDate', {
    day: dayNumber,
    weekday,
    date: shortDate(resolved.month, resolved.day),
  });
}

/** `Khởi hành: T7, 20/12` label for day 1, or `null` without a valid start date. */
export function formatDepartureDateLabel(
  startDate: string | null | undefined,
  t: TFunction,
): string | null {
  const resolved = resolveDayDate(startDate, 1);
  if (!resolved) {
    return null;
  }
  return t('itinerary.departureDate', {
    weekday: weekdayLabel(resolved.dayOfWeek, t),
    date: shortDate(resolved.month, resolved.day),
  });
}

/**
 * Horizontal itinerary day filter. Hidden entirely while every cluster is
 * still unscheduled, keeping brand-new trips uncluttered.
 */
export function DayFilterBar({
  tripDays,
  startDate = null,
  value,
  onChange,
  variant = 'desktop',
  className = '',
}: DayFilterBarProps): React.JSX.Element | null {
  const { t } = useTranslation();

  if (tripDays.days.length === 0) {
    return null;
  }

  const sizeClass =
    variant === 'mobile' ? 'h-[30px] px-2.5 text-[11.5px]' : 'min-h-[30px] px-2.5 text-[11.5px]';
  const pillClass = `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition ${sizeClass}`;
  const activeClass = 'border border-brand-600 bg-brand-600 text-white shadow-xs';
  const inactiveClass = 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
  const inactiveEmptyClass =
    'border border-dashed border-slate-300 bg-slate-50/80 text-slate-500 hover:border-slate-400 hover:bg-slate-100';
  const countBadgeClass =
    'inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums';

  const containerClass =
    variant === 'desktop'
      ? 'flex flex-wrap items-center gap-1.5'
      : 'flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar';

  return (
    <div className={`${containerClass} ${className}`.trim()}>
      <button
        type="button"
        onClick={() => onChange('all')}
        aria-pressed={value === 'all'}
        className={`${pillClass} ${value === 'all' ? activeClass : inactiveClass}`}
      >
        {t('itinerary.allDays')}
      </button>
      {tripDays.days.map((day) => {
        const count = tripDays.countsByDay[day] ?? 0;
        const isEmpty = count === 0;
        const active = value === day;
        const tone = active ? activeClass : isEmpty ? inactiveEmptyClass : inactiveClass;
        const badgeTone = active
          ? 'bg-white/20 text-white'
          : isEmpty
            ? 'bg-slate-200/70 text-slate-500'
            : 'bg-slate-100 text-slate-500';
        return (
          <button
            key={day}
            type="button"
            onClick={() => onChange(day)}
            aria-pressed={active}
            title={isEmpty ? t('itinerary.emptyDayTooltip') : undefined}
            className={`${pillClass} ${tone}`}
          >
            {formatDayChipLabel(day, startDate, variant, t)}
            <span className={`${countBadgeClass} ${badgeTone}`}>{count}</span>
          </button>
        );
      })}
      {tripDays.hasUnscheduled ? (
        <button
          type="button"
          onClick={() => onChange('unscheduled')}
          aria-pressed={value === 'unscheduled'}
          className={`${pillClass} ${value === 'unscheduled' ? activeClass : inactiveClass}`}
        >
          {t('itinerary.unscheduled')}
          <span
            className={`${countBadgeClass} ${
              value === 'unscheduled' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {tripDays.unscheduledCount}
          </span>
        </button>
      ) : null}
    </div>
  );
}
