import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { resolveDayDate, type DayFilter, type TripDaysSummary } from '@travel-planner/shared';
import { dayColorForNumber } from '../lib/clusterColors';

export type DayChipVariant = 'desktop' | 'mobile' | 'full';

export interface DayFilterBarProps {
  tripDays: TripDaysSummary;
  startDate?: string | null;
  value: DayFilter;
  onChange: (next: DayFilter) => void;
  variant?: 'desktop' | 'mobile';
  className?: string;
  onDeleteDay?: (dayNumber: number) => Promise<void> | void;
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
  onDeleteDay,
}: DayFilterBarProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [confirmDeleteDay, setConfirmDeleteDay] = useState<number | null>(null);
  const [deletingDay, setDeletingDay] = useState(false);

  useEffect(() => {
    if (confirmDeleteDay !== null && !tripDays.days.includes(confirmDeleteDay)) {
      setConfirmDeleteDay(null);
    }
  }, [confirmDeleteDay, tripDays.days]);

  if (tripDays.days.length === 0) {
    return null;
  }

  const sizeClass =
    variant === 'mobile' ? 'h-[30px] px-2.5 text-[11.5px]' : 'min-h-[30px] px-2.5 text-[11.5px]';
  const pillClass = `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition ${sizeClass}`;
  const daySelectClass = onDeleteDay
    ? `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-semibold transition ${
        variant === 'mobile' ? 'h-[28px]' : 'min-h-[28px]'
      } pl-2.5 pr-1 text-[11.5px]`
    : pillClass;
  const allActiveClass = 'border border-slate-900 bg-slate-900 text-white shadow-xs';
  const unscheduledActiveClass = 'border border-slate-700 bg-slate-700 text-white shadow-xs';
  const inactiveClass = 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
  const inactiveEmptyClass =
    'border border-dashed border-slate-300 bg-slate-50/80 text-slate-500 hover:border-slate-400 hover:bg-slate-100';
  const countBadgeClass =
    'inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums';

  const containerClass =
    variant === 'desktop'
      ? `flex flex-wrap items-center gap-1.5${
          tripDays.days.length > 5 ? ' max-h-[76px] overflow-y-auto thin-scrollbar pr-0.5' : ''
        }`
      : 'flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar';

  const handleRequestDeleteDay = async (day: number): Promise<void> => {
    if (!onDeleteDay) {
      return;
    }
    if ((tripDays.countsByDay[day] ?? 0) === 0) {
      await onDeleteDay(day);
      return;
    }
    setConfirmDeleteDay(day);
  };

  const handleConfirmDeleteDay = async (): Promise<void> => {
    if (!onDeleteDay || confirmDeleteDay === null || deletingDay) {
      return;
    }
    setDeletingDay(true);
    try {
      await onDeleteDay(confirmDeleteDay);
      setConfirmDeleteDay(null);
    } finally {
      setDeletingDay(false);
    }
  };

  const renderDayButton = (day: number): React.JSX.Element => {
    const count = tripDays.countsByDay[day] ?? 0;
    const isEmpty = count === 0;
    const active = value === day;
    const dayColor = dayColorForNumber(day);
    const tone = active ? 'border text-white shadow-xs' : isEmpty ? inactiveEmptyClass : inactiveClass;
    const style = active ? { backgroundColor: dayColor, borderColor: dayColor } : undefined;
    const content = (
      <>
        {!active ? (
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: dayColor }}
          />
        ) : null}
        {formatDayChipLabel(day, startDate, variant, t)}
      </>
    );

    if (!onDeleteDay) {
      return (
        <button
          key={day}
          type="button"
          onClick={() => onChange(day)}
          aria-pressed={active}
          title={isEmpty ? t('itinerary.emptyDayTooltip') : undefined}
          style={style}
          className={`${pillClass} ${tone}`}
        >
          {content}
        </button>
      );
    }

    return (
      <span
        key={day}
        style={style}
        className={`inline-flex shrink-0 items-center rounded-full border transition ${
          active
            ? 'text-white shadow-xs'
            : isEmpty
              ? 'border-dashed border-slate-300 bg-slate-50/80 text-slate-500 hover:border-slate-400 hover:bg-slate-100'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
      >
        <button
          type="button"
          onClick={() => onChange(day)}
          aria-pressed={active}
          title={isEmpty ? t('itinerary.emptyDayTooltip') : undefined}
          className={daySelectClass}
        >
          {content}
        </button>
        <button
          type="button"
          onClick={() => void handleRequestDeleteDay(day)}
          disabled={deletingDay}
          aria-label={t('itinerary.deleteDayAria', { day })}
          className={`mr-1 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full transition disabled:opacity-40 ${
            active
              ? 'text-white/80 hover:bg-white/20 hover:text-white'
              : 'text-slate-400 hover:bg-rose-50 hover:text-rose-600'
          }`}
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </span>
    );
  };

  const confirmBox =
    onDeleteDay && confirmDeleteDay !== null && tripDays.days.includes(confirmDeleteDay) ? (
      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-2">
        <div className="min-w-0">
          <p className="text-[11.5px] font-semibold text-rose-800">
            {t('itinerary.deleteDayConfirmTitle', { day: confirmDeleteDay })}
          </p>
          <p className="text-[10.5px] leading-snug text-rose-700">
            {t('itinerary.deleteDayConfirmBody', {
              count: tripDays.countsByDay[confirmDeleteDay] ?? 0,
            })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setConfirmDeleteDay(null)}
            disabled={deletingDay}
            className="rounded-lg border border-rose-200 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDeleteDay()}
            disabled={deletingDay}
            className="rounded-lg bg-rose-600 px-2 py-1 text-[10.5px] font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
          >
            {t('itinerary.deleteDayConfirm')}
          </button>
        </div>
      </div>
    ) : null;

  return (
    <div className={className.trim() || undefined}>
      <div className={containerClass}>
        <button
          type="button"
          onClick={() => onChange('all')}
          aria-pressed={value === 'all'}
          className={`${pillClass} ${value === 'all' ? allActiveClass : inactiveClass}`}
        >
          {t('itinerary.allDays')}
        </button>
        {tripDays.days.map((day) => renderDayButton(day))}
        {tripDays.hasUnscheduled ? (
          <button
            type="button"
            onClick={() => onChange('unscheduled')}
            aria-pressed={value === 'unscheduled'}
            className={`${pillClass} ${
              value === 'unscheduled' ? unscheduledActiveClass : inactiveClass
            }`}
          >
            {t('itinerary.unscheduled')}
            <span
              className={`${countBadgeClass} ${
                value === 'unscheduled'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {tripDays.unscheduledCount}
            </span>
          </button>
        ) : null}
      </div>
      {confirmBox}
    </div>
  );
}
