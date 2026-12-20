import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Clock } from 'lucide-react';
import {
  evaluateOpeningHours,
  isClosedAllDayOnWeekday,
  resolveScheduledEvaluationDate,
  type ClusterScheduleContext,
} from '@travel-planner/shared';
import { formatClockTime, formatOpeningHoursDisplay } from '../lib/format';

export interface OpeningHoursBadgeProps {
  openingHours?: string | null;
  size?: 'xs' | 'sm';
  className?: string;
  schedule?: ClusterScheduleContext;
}

interface StatusTone {
  dot: string;
  label: string;
  key: 'hours.openNow' | 'hours.closingSoon' | 'hours.closed';
}

const STATUS_TONES: Record<'open' | 'closing_soon' | 'closed', StatusTone> = {
  open: { dot: 'bg-emerald-500', label: 'font-semibold text-emerald-700', key: 'hours.openNow' },
  closing_soon: {
    dot: 'bg-amber-500',
    label: 'font-semibold text-amber-700',
    key: 'hours.closingSoon',
  },
  closed: { dot: 'bg-rose-500', label: 'font-semibold text-rose-600', key: 'hours.closed' },
};

function weekdayLabel(dayOfWeek: number, t: TFunction): string {
  const weekdays = t('itinerary.weekdays', { returnObjects: true }) as unknown as readonly string[];
  return weekdays[dayOfWeek] ?? '';
}

/**
 * Compact open/closed indicator derived from a spot's opening-hours string.
 * Without a `schedule` context (or day/time) it evaluates against "now";
 * when the cluster is scheduled it evaluates the day/time being planned
 * instead of the wall clock. Renders nothing when hours are missing.
 */
export function OpeningHoursBadge({
  openingHours,
  size = 'xs',
  className = '',
  schedule,
}: OpeningHoursBadgeProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  if (!openingHours) {
    return null;
  }

  const textSize = size === 'xs' ? 'text-[10.5px]' : 'text-[11.5px]';
  const wrapper = `inline-flex max-w-full items-center gap-1 leading-tight ${textSize} ${className}`;
  const pill = `inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 font-semibold leading-tight ${textSize} ${className}`;

  const target = schedule ? resolveScheduledEvaluationDate(schedule) : null;
  const mode = target?.mode ?? 'live';

  if (target && mode !== 'live') {
    const evaluation = evaluateOpeningHours(openingHours, target.date, {
      ignoreWeekday: target.ignoreWeekday,
    });

    if (mode === 'scheduled_day') {
      if (
        target.dayOfWeek !== undefined &&
        isClosedAllDayOnWeekday(openingHours, target.dayOfWeek)
      ) {
        return (
          <span className={`${pill} bg-rose-50 text-rose-700`}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" aria-hidden="true" />
            <span className="shrink-0">
              {t('hours.closedDay', { weekday: weekdayLabel(target.dayOfWeek, t) })}
            </span>
          </span>
        );
      }
      if (evaluation.display.length === 0) {
        return null;
      }
      return (
        <span className={wrapper}>
          <Clock className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
          <span className="min-w-0 truncate text-slate-500">
            {formatOpeningHoursDisplay(evaluation.display, i18n.language)}
          </span>
        </span>
      );
    }

    if (evaluation.status === 'always_open') {
      return (
        <span className={`${pill} bg-emerald-50 text-emerald-700`}>
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
          <span className="shrink-0">24/7</span>
        </span>
      );
    }

    if (evaluation.status === 'unknown') {
      if (evaluation.display.length === 0) {
        return null;
      }
      return (
        <span className={wrapper}>
          <Clock className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
          <span className="min-w-0 truncate text-slate-500">
            {formatOpeningHoursDisplay(evaluation.display, i18n.language)}
          </span>
        </span>
      );
    }

    if (evaluation.status === 'closed') {
      if (
        mode === 'scheduled_datetime' &&
        target.dayOfWeek !== undefined &&
        isClosedAllDayOnWeekday(openingHours, target.dayOfWeek)
      ) {
        return (
          <span className={`${pill} bg-rose-50 text-rose-700`}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" aria-hidden="true" />
            <span className="shrink-0">
              {t('hours.closedDay', { weekday: weekdayLabel(target.dayOfWeek, t) })}
            </span>
          </span>
        );
      }
      return (
        <span className={`${pill} bg-rose-50 text-rose-700`}>
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" aria-hidden="true" />
          <span className="shrink-0">
            {t('hours.closedAt', {
              time: formatClockTime(target.scheduledTime ?? '', i18n.language),
            })}
          </span>
        </span>
      );
    }

    if (evaluation.status === 'closing_soon') {
      return (
        <span className={`${pill} bg-amber-50 text-amber-800`}>
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
          <span className="shrink-0">
            {evaluation.closesAt
              ? t('hours.closingSoonAt', {
                  time: formatClockTime(evaluation.closesAt, i18n.language),
                })
              : t('hours.closingSoon')}
          </span>
        </span>
      );
    }

    return (
      <span className={`${pill} bg-emerald-50 text-emerald-700`}>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
        <span className="shrink-0">{t('hours.openScheduled')}</span>
      </span>
    );
  }

  const evaluation = evaluateOpeningHours(openingHours);
  if (evaluation.display.length === 0) {
    return null;
  }

  if (evaluation.status === 'unknown') {
    return (
      <span className={wrapper}>
        <Clock className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
        <span className="min-w-0 truncate text-slate-500">
          {formatOpeningHoursDisplay(evaluation.display, i18n.language)}
        </span>
      </span>
    );
  }

  if (evaluation.status === 'always_open') {
    return (
      <span className={wrapper}>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" aria-hidden="true" />
        <span className="shrink-0 font-medium text-brand-700">{t('hours.alwaysOpen')}</span>
      </span>
    );
  }

  const tone = STATUS_TONES[evaluation.status];
  return (
    <span className={wrapper}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
      <span className={`shrink-0 ${tone.label}`}>{t(tone.key)}</span>
      <span className="min-w-0 truncate text-slate-500">
        · {formatOpeningHoursDisplay(evaluation.display, i18n.language)}
      </span>
    </span>
  );
}
