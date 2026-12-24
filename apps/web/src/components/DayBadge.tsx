import { useTranslation } from 'react-i18next';
import { CalendarDays, CalendarPlus, ChevronDown } from 'lucide-react';
import { dayToneForNumber, withAlpha } from '../lib/clusterColors';

export interface DayCalendarBadgeProps {
  dayNumber: number;
  color: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** Mini calendar-page icon used as the visual marker for an itinerary day. */
export function DayCalendarBadge({
  dayNumber,
  color,
  size = 'md',
  className = '',
}: DayCalendarBadgeProps): React.JSX.Element {
  const sizeClass = size === 'sm' ? 'h-5 w-5 rounded-[5px]' : 'h-7 w-7 rounded-lg';
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 flex-col items-center overflow-hidden rounded-lg bg-white leading-none shadow-2xs ${sizeClass} ${className}`.trim()}
      style={{ border: `1px solid ${withAlpha(color, 0.35)}` }}
    >
      <span
        className={size === 'sm' ? 'h-[5px] w-full shrink-0' : 'h-[7px] w-full shrink-0'}
        style={{ backgroundColor: color }}
      />
      <span
        className={`flex flex-1 items-center justify-center font-bold tabular-nums ${
          size === 'sm' ? 'text-[9.5px]' : 'text-[12px]'
        }`}
        style={{ color }}
      >
        {dayNumber}
      </span>
    </span>
  );
}

export interface SpotDayTriggerProps {
  dayNumber: number | null;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  variant?: 'desktop' | 'mobile';
  className?: string;
}

/** Interactive pill that opens the day picker for a spot. */
export function SpotDayTrigger({
  dayNumber,
  onClick,
  variant = 'desktop',
  className = '',
}: SpotDayTriggerProps): React.JSX.Element {
  const { t } = useTranslation();
  const sizeClass = variant === 'mobile' ? 'h-7 px-1.5 text-[10.5px]' : 'h-6 px-2 text-[11px]';

  if (dayNumber !== null) {
    const tone = dayToneForNumber(dayNumber);
    return (
      <button
        type="button"
        data-no-drag
        onClick={onClick}
        aria-label={t('itinerary.moveSpotToDay')}
        title={t('itinerary.moveSpotToDay')}
        style={{
          backgroundColor: tone.soft,
          color: tone.text,
          borderColor: withAlpha(tone.color, 0.32),
        }}
        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-semibold transition hover:brightness-95 active:scale-[0.98] ${sizeClass} ${className}`.trim()}
      >
        <CalendarDays className="h-3 w-3 shrink-0" aria-hidden="true" />
        {variant === 'mobile'
          ? t('itinerary.dayShortBadge', { day: dayNumber })
          : t('itinerary.dayLabel', { day: dayNumber })}
        <ChevronDown className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      data-no-drag
      onClick={onClick}
      aria-label={t('itinerary.moveSpotToDay')}
      title={t('itinerary.moveSpotToDay')}
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-slate-300 bg-slate-50 font-semibold text-slate-600 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 active:scale-[0.98] ${sizeClass} ${className}`.trim()}
    >
      <CalendarPlus className="h-3 w-3 shrink-0" aria-hidden="true" />
      {variant === 'mobile' ? t('itinerary.addDayShort') : t('itinerary.assignDay')}
      <ChevronDown className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
    </button>
  );
}
