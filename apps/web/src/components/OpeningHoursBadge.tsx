import { useTranslation } from 'react-i18next';
import { Clock } from 'lucide-react';
import { evaluateOpeningHours } from '@travel-planner/shared';

export interface OpeningHoursBadgeProps {
  openingHours?: string | null;
  size?: 'xs' | 'sm';
  className?: string;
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

/**
 * Compact live open/closed indicator derived from a spot's opening-hours string.
 * Renders nothing when the spot has no hours or the schedule can't be displayed.
 */
export function OpeningHoursBadge({
  openingHours,
  size = 'xs',
  className = '',
}: OpeningHoursBadgeProps): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!openingHours) {
    return null;
  }
  const evaluation = evaluateOpeningHours(openingHours);
  if (evaluation.display.length === 0) {
    return null;
  }

  const textSize = size === 'xs' ? 'text-[10.5px]' : 'text-[11.5px]';
  const wrapper = `inline-flex max-w-full items-center gap-1 leading-tight ${textSize} ${className}`;

  if (evaluation.status === 'unknown') {
    return (
      <span className={wrapper}>
        <Clock className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
        <span className="min-w-0 truncate text-slate-500">{evaluation.display}</span>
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
      <span className="min-w-0 truncate text-slate-500">· {evaluation.display}</span>
    </span>
  );
}
