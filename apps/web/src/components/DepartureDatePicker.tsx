import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDepartureDateLabel } from './DayFilterBar';

/** Popover width in px — keep in sync with the `w-72` class on the dialog. */
const POPOVER_WIDTH = 288;
/** Minimum gap kept between the popover and the viewport edges. */
const VIEWPORT_GUTTER = 12;
/** Space needed below the trigger before the popover flips upward instead. */
const POPOVER_ESTIMATED_HEIGHT = 330;
/** Gap between the trigger and the popover. */
const POPOVER_OFFSET = 6;
const MS_PER_DAY = 86_400_000;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CalendarDayCell {
  iso: string;
  day: number;
  inCurrentMonth: boolean;
  isPast: boolean;
  isToday: boolean;
  isSelected: boolean;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function pad4(value: number): string {
  return String(value).padStart(4, '0');
}

/** Local (device timezone) `"YYYY-MM-DD"` for the given instant. */
export function getLocalTodayIso(now: Date = new Date()): string {
  return `${pad4(now.getFullYear())}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/** True when `iso` is strictly before `todayIso` (both `"YYYY-MM-DD"`). */
export function isPastIsoDate(iso: string, todayIso: string): boolean {
  return iso < todayIso;
}

/** True when the selected ISO date is the device's current local day. */
export function isTodayIsoDate(iso: string | null | undefined, todayIso: string): boolean {
  return typeof iso === 'string' && iso.length > 0 && iso === todayIso;
}

interface IsoDateParts {
  year: number;
  month: number;
  day: number;
}

/** Parses `"YYYY-MM-DD"` with pure UTC math; rejects impossible dates. */
function parseIsoDate(iso: string | null | undefined): IsoDateParts | null {
  if (!iso) {
    return null;
  }
  const match = ISO_DATE_PATTERN.exec(iso);
  if (!match) {
    return null;
  }
  const yearRaw = match[1];
  const monthRaw = match[2];
  const dayRaw = match[3];
  if (yearRaw === undefined || monthRaw === undefined || dayRaw === undefined) {
    return null;
  }
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Whether the calendar may step back to `(viewYear, viewMonth)`. The month grid
 * never navigates into the past, so the previous-month chevron disables as soon
 * as the view lands on the current month.
 */
export function canNavigatePrevMonth(
  viewYear: number,
  viewMonth: number,
  todayIso: string,
): boolean {
  const today = parseIsoDate(todayIso);
  if (!today) {
    return false;
  }
  if (viewYear !== today.year) {
    return viewYear > today.year;
  }
  return viewMonth > today.month;
}

/**
 * Builds a Monday-first month grid (whole weeks only) using `Date.UTC`, so
 * calendar cells never shift across timezones.
 */
export function buildMonthCalendarDays(
  viewYear: number,
  viewMonth: number,
  todayIso: string,
  selectedIso: string | null,
): CalendarDayCell[] {
  const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth - 1, 1));
  const leadingDays = (firstOfMonth.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
  const totalCells = Math.ceil((leadingDays + daysInMonth) / 7) * 7;
  const startUtc = firstOfMonth.getTime() - leadingDays * MS_PER_DAY;

  const cells: CalendarDayCell[] = [];
  for (let index = 0; index < totalCells; index += 1) {
    const date = new Date(startUtc + index * MS_PER_DAY);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const iso = `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
    cells.push({
      iso,
      day,
      inCurrentMonth: year === viewYear && month === viewMonth,
      isPast: isPastIsoDate(iso, todayIso),
      isToday: iso === todayIso,
      isSelected: selectedIso !== null && iso === selectedIso,
    });
  }
  return cells;
}

function dayCellClass(cell: CalendarDayCell): string {
  const base =
    'flex h-8 w-full select-none items-center justify-center rounded-lg text-[12px] tabular-nums transition';
  if (cell.isSelected && !cell.isPast) {
    return `${base} bg-brand-600 font-semibold text-white shadow-xs`;
  }
  if (cell.isSelected && cell.isPast) {
    return `${base} cursor-not-allowed bg-slate-100 text-slate-400 ring-1 ring-slate-200`;
  }
  if (cell.isPast) {
    return `${base} cursor-not-allowed text-slate-300`;
  }
  if (cell.isToday) {
    return `${base} bg-brand-50/50 font-semibold text-brand-700 ring-1 ring-brand-500 hover:bg-brand-100`;
  }
  if (!cell.inCurrentMonth) {
    return `${base} text-slate-400 hover:bg-slate-100`;
  }
  return `${base} font-medium text-slate-700 hover:bg-brand-50 hover:text-brand-700`;
}

export interface DepartureDatePickerProps {
  value: string | null;
  onChange: (next: string | null) => void;
  variant?: 'pill' | 'field';
  ariaLabel?: string;
  className?: string;
  size?: 'desktop' | 'mobile';
}

interface PopoverPosition {
  left: number;
  top: number | null;
  bottom: number | null;
}

/**
 * Dependency-free month calendar for the trip departure date. Clicking the
 * trigger opens a popover immediately (no native date input) and every day
 * before today in the local timezone is disabled.
 */
export function DepartureDatePicker({
  value,
  onChange,
  variant = 'pill',
  ariaLabel,
  className = '',
  size = 'desktop',
}: DepartureDatePickerProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [todayIso, setTodayIso] = useState<string>(() => getLocalTodayIso());
  const [view, setView] = useState<{ year: number; month: number }>(() => {
    const parts = parseIsoDate(getLocalTodayIso());
    return { year: parts?.year ?? 1970, month: parts?.month ?? 1 };
  });
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const locale = i18n.language || 'vi';

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null;
      if (target === null) {
        return;
      }
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      // Keep parent modals (`CreateTripModal` / `EditTripModal`) open.
      event.stopPropagation();
      setOpen(false);
    };
    const onResize = (): void => setOpen(false);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const openCalendar = (): void => {
    const trigger = triggerRef.current;
    if (!trigger) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const today = getLocalTodayIso();
    const parsedValue = parseIsoDate(value);
    const seed = parsedValue !== null && value !== null && value >= today ? parsedValue : parseIsoDate(today);
    if (seed === null) {
      return;
    }
    const left = Math.max(
      VIEWPORT_GUTTER,
      Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - VIEWPORT_GUTTER),
    );
    const fitsBelow = window.innerHeight - rect.bottom >= POPOVER_ESTIMATED_HEIGHT;
    setTodayIso(today);
    setView({ year: seed.year, month: seed.month });
    setPosition({
      left,
      top: fitsBelow ? rect.bottom + POPOVER_OFFSET : null,
      bottom: fitsBelow ? null : window.innerHeight - rect.top + POPOVER_OFFSET,
    });
    setOpen(true);
  };

  const toggle = (): void => {
    if (open) {
      setOpen(false);
      return;
    }
    openCalendar();
  };

  const select = (next: string | null): void => {
    onChange(next);
    setOpen(false);
  };

  const goPrevMonth = (): void => {
    if (!canNavigatePrevMonth(view.year, view.month, todayIso)) {
      return;
    }
    setView((current) =>
      current.month === 1
        ? { year: current.year - 1, month: 12 }
        : { year: current.year, month: current.month - 1 },
    );
  };

  const goNextMonth = (): void => {
    setView((current) =>
      current.month === 12
        ? { year: current.year + 1, month: 1 }
        : { year: current.year, month: current.month + 1 },
    );
  };

  const cells = useMemo(
    () => buildMonthCalendarDays(view.year, view.month, todayIso, value),
    [view.year, view.month, todayIso, value],
  );

  const monthLabel = useMemo(() => {
    const label = new Intl.DateTimeFormat(locale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(view.year, view.month - 1, 1)));
    return label.charAt(0).toUpperCase() + label.slice(1);
  }, [locale, view.year, view.month]);

  const weekdayLabels = useMemo(() => {
    const labels = t('itinerary.weekdays', { returnObjects: true }) as unknown as readonly string[];
    return [1, 2, 3, 4, 5, 6, 0].map((index) => labels[index] ?? '');
  }, [t]);

  const formattedValue = useMemo(() => {
    const parts = parseIsoDate(value);
    if (parts === null) {
      return null;
    }
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
    const english = locale.toLowerCase().startsWith('en');
    const formatter = new Intl.DateTimeFormat(
      locale,
      english
        ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }
        : { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' },
    );
    return formatter.format(date);
  }, [locale, value]);

  const pillLabel = formatDepartureDateLabel(value, t);
  const isSelectedToday = isTodayIsoDate(value, todayIso);
  const canGoPrev = canNavigatePrevMonth(view.year, view.month, todayIso);
  const resolvedAriaLabel = ariaLabel ?? t('itinerary.departureDateLabel');

  const todayBadge = (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100/90 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-emerald-700">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      {t('itinerary.today')}
    </span>
  );

  const triggerClass =
    variant === 'field'
      ? 'flex w-full items-center gap-2 rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-left text-sm font-medium text-slate-900 transition focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20'
      : `flex w-full items-center gap-1.5 rounded-full border text-left font-semibold transition ${
          size === 'mobile' ? 'px-2.5 py-1 text-[11.5px]' : 'px-2.5 py-1 text-[11px]'
        } ${
          pillLabel
            ? 'border-brand-100 bg-brand-50/70 text-brand-700 hover:bg-brand-100'
            : size === 'mobile'
              ? 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50'
              : 'border-slate-200 bg-slate-50/70 text-slate-400 hover:bg-slate-100'
        }`;

  const popover =
    open && position !== null ? (
      <div
        ref={popoverRef}
        role="dialog"
        aria-label={t('itinerary.calendarDialogAria')}
        style={{
          left: `${position.left}px`,
          top: position.top === null ? undefined : `${position.top}px`,
          bottom: position.bottom === null ? undefined : `${position.bottom}px`,
          zIndex: 1300,
        }}
        className="fixed z-[1300] w-72 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl ring-1 ring-slate-900/5"
      >
        <div className="mb-2 flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={goPrevMonth}
            disabled={!canGoPrev}
            aria-label={t('itinerary.prevMonthAria')}
            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition ${
              canGoPrev
                ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                : 'cursor-not-allowed text-slate-300'
            }`}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-[12.5px] font-semibold text-slate-800">
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={goNextMonth}
            aria-label={t('itinerary.nextMonthAria')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mb-1 grid grid-cols-7 gap-1">
          {weekdayLabels.map((label, index) => (
            <span
              key={`weekday-${index}`}
              className="flex h-6 items-center justify-center text-[10.5px] font-semibold text-slate-400"
            >
              {label}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell) => (
            <button
              key={cell.iso}
              type="button"
              disabled={cell.isPast}
              aria-disabled={cell.isPast ? 'true' : undefined}
              aria-pressed={cell.isSelected}
              onClick={() => {
                if (cell.isPast) {
                  return;
                }
                select(cell.iso);
              }}
              className={dayCellClass(cell)}
            >
              {cell.day}
            </button>
          ))}
        </div>

        <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2">
          <button
            type="button"
            onClick={() => select(todayIso)}
            className="rounded-lg px-2 py-1 text-[11.5px] font-semibold text-brand-700 transition hover:bg-brand-50"
          >
            {t('itinerary.today')}
          </button>
          {value ? (
            <button
              type="button"
              onClick={() => select(null)}
              className="rounded-lg px-2 py-1 text-[11.5px] font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
            >
              {t('itinerary.clearDate')}
            </button>
          ) : null}
        </div>
      </div>
    ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-label={resolvedAriaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={resolvedAriaLabel}
        className={`${triggerClass} ${className}`}
      >
        {variant === 'field' ? (
          <>
            <Calendar className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
            <span
              className={`min-w-0 flex-1 truncate ${
                formattedValue === null ? 'text-slate-400' : 'text-slate-900'
              }`}
            >
              {formattedValue ?? t('itinerary.selectDatePlaceholder')}
            </span>
            {isSelectedToday ? todayBadge : null}
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </>
        ) : (
          <>
            <Calendar className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {pillLabel ?? t('itinerary.addDepartureDate')}
            </span>
            {isSelectedToday ? todayBadge : null}
            <ChevronDown className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
          </>
        )}
      </button>

      {popover !== null && typeof document !== 'undefined'
        ? createPortal(popover, document.body)
        : null}
    </>
  );
}
