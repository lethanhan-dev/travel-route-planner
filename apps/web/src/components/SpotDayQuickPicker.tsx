import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { MAX_TRIP_DAYS } from '@travel-planner/shared';
import { dayColorForNumber } from '../lib/clusterColors';
import { formatDayChipLabel } from './DayFilterBar';

export interface SpotDayQuickPickerProps {
  open: boolean;
  spotName: string;
  currentDay: number | null;
  days: readonly number[];
  startDate?: string | null;
  anchor?: { left: number; top: number } | null;
  variant?: 'desktop' | 'mobile';
  onSelectDay: (dayNumber: number | null) => void;
  onAddDay: () => number;
  onClose: () => void;
}

const POPOVER_WIDTH = 268;
const POPOVER_HEIGHT = 250;

export function SpotDayQuickPicker({
  open,
  spotName,
  currentDay,
  days,
  startDate = null,
  anchor = null,
  variant = 'desktop',
  onSelectDay,
  onAddDay,
  onClose,
}: SpotDayQuickPickerProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const mobile = variant === 'mobile';

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const maxDay = Math.max(0, ...days, currentDay ?? 0);
  const canAddDay = maxDay < MAX_TRIP_DAYS;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
  const rawLeft = anchor?.left ?? 16;
  const rawTop = anchor?.top ?? 16;
  const left = Math.max(8, Math.min(rawLeft, viewportWidth - POPOVER_WIDTH - 8));
  const top = Math.max(8, Math.min(rawTop, viewportHeight - POPOVER_HEIGHT - 8));
  const chipVariant = mobile ? 'mobile' : 'desktop';
  const pillClass =
    'inline-flex min-h-[30px] items-center justify-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition';
  const unscheduledActivePill = 'border-slate-800 bg-slate-800 text-white shadow-xs';
  const inactivePill = 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50';

  const selectDay = (dayNumber: number | null): void => {
    onSelectDay(dayNumber);
    onClose();
  };

  const addDay = (): void => {
    const next = onAddDay();
    onSelectDay(next);
    onClose();
  };

  const panelContent = (
    <>
      {mobile ? (
        <span
          aria-hidden="true"
          className="mx-auto mb-2 block h-1 w-10 shrink-0 rounded-full bg-slate-300"
        />
      ) : null}
      <p className="mb-2 truncate text-[12px] font-semibold text-slate-700">{spotName}</p>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => selectDay(null)}
          aria-pressed={currentDay === null}
          className={`${pillClass} ${currentDay === null ? unscheduledActivePill : inactivePill}`}
        >
          {t('itinerary.unscheduled')}
        </button>
        {days.map((day) => {
          const active = currentDay === day;
          const dayColor = dayColorForNumber(day);
          return (
            <button
              key={day}
              type="button"
              onClick={() => selectDay(day)}
              aria-pressed={active}
              className={`${pillClass} ${active ? 'border text-white shadow-xs' : inactivePill}`}
              style={active ? { backgroundColor: dayColor, borderColor: dayColor } : undefined}
            >
              {!active ? (
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: dayColor }}
                />
              ) : null}
              {formatDayChipLabel(day, startDate, chipVariant, t)}
            </button>
          );
        })}
        {canAddDay ? (
          <button
            type="button"
            onClick={addDay}
            className="inline-flex min-h-[30px] items-center justify-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            {t('itinerary.addDay')}
          </button>
        ) : null}
      </div>
    </>
  );

  const content = (
    <>
      <button
        type="button"
        aria-label={t('common.closeMenu')}
        onClick={onClose}
        className="fixed inset-0 z-[1299] cursor-default bg-slate-900/20"
        style={{ zIndex: 1299 }}
      />
      {mobile ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={spotName}
          className="fixed inset-x-0 bottom-0 z-[1300] max-h-[70dvh] overflow-y-auto rounded-t-2xl border-t border-slate-200 bg-white p-3 pb-5 shadow-2xl thin-scrollbar"
          style={{ zIndex: 1300 }}
        >
          {panelContent}
        </div>
      ) : (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={spotName}
          className="fixed z-[1300] overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-2xl ring-1 ring-slate-900/5"
          style={{ left, top, width: POPOVER_WIDTH, zIndex: 1300 }}
        >
          {panelContent}
        </div>
      )}
    </>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
