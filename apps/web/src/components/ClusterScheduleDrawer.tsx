import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, ChevronUp, Clock, Plus, X } from 'lucide-react';
import { MAX_TRIP_DAYS } from '@travel-planner/shared';
import { formatClockTime, isTwelveHourLocale } from '../lib/format';
import { formatDayChipLabel } from './DayFilterBar';

const QUICK_TIMES = ['08:00', '10:00', '14:00', '18:00'] as const;

/** Every half-hour departure slot in canonical 24-hour form (`00:00` … `23:30`). */
export const HALF_HOUR_SLOTS: readonly string[] = Array.from({ length: 48 }, (_, index) => {
  const hour = Math.floor(index / 2);
  const minute = index % 2 === 0 ? '00' : '30';
  return `${String(hour).padStart(2, '0')}:${minute}`;
});

export interface ParsedTimeInputResult {
  time24: string;
  period: 'AM' | 'PM';
}

interface RawTimeParts {
  hour: number;
  minute: number;
}

function toTime24(hour24: number, minute: number): string {
  return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function toHour12(hour24: number): number {
  const rest = hour24 % 12;
  return rest === 0 ? 12 : rest;
}

function toHour24(hour12: number, period: 'AM' | 'PM'): number {
  if (period === 'AM') {
    return hour12 === 12 ? 0 : hour12;
  }
  return hour12 === 12 ? 12 : hour12 + 12;
}

function parseRawTimeParts(value: string): RawTimeParts | null {
  const colonMatch = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (colonMatch) {
    const hourRaw = colonMatch[1];
    const minuteRaw = colonMatch[2];
    if (hourRaw === undefined || minuteRaw === undefined) {
      return null;
    }
    return { hour: Number(hourRaw), minute: Number(minuteRaw) };
  }

  const compactMatch = /^(\d{1,4})$/.exec(value);
  if (!compactMatch) {
    return null;
  }
  const digits = compactMatch[1];
  if (digits === undefined) {
    return null;
  }
  if (digits.length <= 2) {
    return { hour: Number(digits), minute: 0 };
  }
  return {
    hour: Number(digits.slice(0, digits.length - 2)),
    minute: Number(digits.slice(digits.length - 2)),
  };
}

function isValidMinute(minute: number): boolean {
  return minute >= 0 && minute <= 59;
}

/**
 * Parses typed departure-time text into canonical 24-hour `"HH:mm"`. Vietnamese
 * mode is strictly 24-hour and rejects letters; English mode accepts an optional
 * `am`/`pm` suffix and otherwise falls back to the active segmented period.
 */
export function parseTimeInput(
  raw: string,
  use12h: boolean,
  fallbackPeriod: 'AM' | 'PM',
): ParsedTimeInputResult | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let body = trimmed;
  let explicitPeriod: 'AM' | 'PM' | null = null;
  if (use12h) {
    const suffixMatch = /^(.*?)\s*([ap]m)$/i.exec(trimmed);
    if (suffixMatch) {
      const bodyRaw = suffixMatch[1];
      const suffixRaw = suffixMatch[2];
      if (bodyRaw === undefined || suffixRaw === undefined) {
        return null;
      }
      body = bodyRaw.trim();
      explicitPeriod = suffixRaw.toLowerCase() === 'am' ? 'AM' : 'PM';
    }
  }

  const parts = parseRawTimeParts(body);
  if (!parts || !isValidMinute(parts.minute)) {
    return null;
  }

  if (!use12h) {
    if (parts.hour < 0 || parts.hour > 23) {
      return null;
    }
    return {
      time24: toTime24(parts.hour, parts.minute),
      period: parts.hour >= 12 ? 'PM' : 'AM',
    };
  }

  if (explicitPeriod !== null) {
    if (parts.hour < 1 || parts.hour > 12) {
      return null;
    }
    return {
      time24: toTime24(toHour24(parts.hour, explicitPeriod), parts.minute),
      period: explicitPeriod,
    };
  }

  if (parts.hour >= 13 && parts.hour <= 23) {
    return {
      time24: toTime24(parts.hour, parts.minute),
      period: 'PM',
    };
  }

  if (parts.hour === 0) {
    return {
      time24: toTime24(0, parts.minute),
      period: 'AM',
    };
  }

  if (parts.hour >= 1 && parts.hour <= 12) {
    return {
      time24: toTime24(toHour24(parts.hour, fallbackPeriod), parts.minute),
      period: fallbackPeriod,
    };
  }

  return null;
}

/** Formats canonical 24-hour text for the editable input (12-hour text omits AM/PM). */
export function formatTimeForInput(time24: string, use12h: boolean): string {
  const parsed = parseTimeInput(time24, false, 'AM');
  if (!parsed) {
    return '';
  }
  if (!use12h) {
    return parsed.time24;
  }
  const [hourRaw, minuteRaw] = parsed.time24.split(':');
  if (hourRaw === undefined || minuteRaw === undefined) {
    return '';
  }
  return `${String(toHour12(Number(hourRaw))).padStart(2, '0')}:${minuteRaw}`;
}

/** Filters the half-hour slots by raw 24-hour text, compact digits, or localized labels. */
export function filterHalfHourSlots(
  query: string,
  use12h: boolean,
  locale: string,
): readonly string[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return HALF_HOUR_SLOTS;
  }

  const compactNeedle = needle.replace(/[\s:]/g, '');
  const matches = HALF_HOUR_SLOTS.filter((slot) => {
    const label = formatClockTime(slot, locale).toLowerCase();
    const candidates = [slot, slot.replace(':', ''), label];
    if (use12h) {
      candidates.push(label.replace(/[\s:]/g, ''));
    }
    return candidates.some(
      (candidate) =>
        candidate.includes(needle) || candidate.replace(/[\s:]/g, '').includes(compactNeedle),
    );
  });
  return matches.length > 0 ? matches : HALF_HOUR_SLOTS;
}

/** Contiguous day numbers `1..maxDay` shown by the schedule drawer. */
export function buildScheduleDrawerDays(
  existingDays: readonly number[],
  extraDays: readonly number[],
  dayNumber: number | null,
): number[] {
  const maxDay = Math.max(1, ...existingDays, ...extraDays, dayNumber ?? 0);
  return Array.from({ length: maxDay }, (_, index) => index + 1);
}

/**
 * Draft-state update after deleting a day: selection stays equivalent and
 * unsaved extra days shift down to close the gap.
 */
export function removeDayFromDraft(
  dayToDelete: number,
  selectedDay: number | null,
  extraDays: readonly number[],
): { nextSelectedDay: number | null; nextExtraDays: number[] } {
  const nextSelectedDay =
    selectedDay === dayToDelete
      ? null
      : selectedDay !== null && selectedDay > dayToDelete
        ? selectedDay - 1
        : selectedDay;
  const shifted = extraDays
    .filter((day) => day !== dayToDelete)
    .map((day) => (day > dayToDelete ? day - 1 : day));
  const nextExtraDays = Array.from(new Set(shifted)).sort((a, b) => a - b);
  return { nextSelectedDay, nextExtraDays };
}

export interface ClusterScheduleDrawerProps {
  open: boolean;
  clusterName: string;
  existingDays: readonly number[];
  countsByDay?: Readonly<Record<number, number>>;
  startDate?: string | null;
  dayNumber: number | null;
  startTime: string | null;
  variant?: 'desktop' | 'mobile';
  onSave: (patch: { dayNumber: number | null; startTime: string | null }) => void;
  onDeleteDay?: (dayNumber: number) => Promise<void> | void;
  onClose: () => void;
}

/**
 * Day + departure-time picker for a cluster. Mobile renders as a bottom sheet,
 * desktop as a centered card; both mount in a body portal above the app chrome.
 */
export function ClusterScheduleDrawer({
  open,
  clusterName,
  existingDays,
  countsByDay,
  startDate = null,
  dayNumber,
  startTime,
  variant = 'desktop',
  onSave,
  onDeleteDay,
  onClose,
}: ClusterScheduleDrawerProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const [selectedDay, setSelectedDay] = useState<number | null>(dayNumber);
  const [time, setTime] = useState('');
  const [period, setPeriod] = useState<'AM' | 'PM'>('AM');
  const [inputText, setInputText] = useState('');
  const [isDirtyInput, setIsDirtyInput] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [extraDays, setExtraDays] = useState<number[]>([]);
  const [confirmDeleteDay, setConfirmDeleteDay] = useState<number | null>(null);
  const [deletingDay, setDeletingDay] = useState(false);
  const comboboxRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();
  const use12h = isTwelveHourLocale(i18n.language);

  useEffect(() => {
    setConfirmDeleteDay(null);
    setDeletingDay(false);
    if (!open) {
      return;
    }
    setSelectedDay(dayNumber);
    setExtraDays([]);
    setListOpen(false);
    setIsDirtyInput(false);
    const parsedStart = startTime ? parseTimeInput(startTime, false, 'AM') : null;
    if (parsedStart) {
      setTime(parsedStart.time24);
      setPeriod(parsedStart.period);
      setInputText(formatTimeForInput(parsedStart.time24, use12h));
    } else {
      setTime('');
      setPeriod('AM');
      setInputText('');
    }
    // Re-seed the draft only when the drawer opens, not on parent re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !time) {
      return;
    }
    const trimmed = inputText.trim();
    const inputIsInvalid =
      trimmed.length > 0 && parseTimeInput(inputText, use12h, period) === null;
    if (inputIsInvalid) {
      return;
    }
    const parsedTime = parseTimeInput(time, false, 'AM');
    if (!parsedTime) {
      return;
    }
    setInputText(formatTimeForInput(parsedTime.time24, use12h));
    setPeriod(parsedTime.period);
    // Only re-format the visible text when the active locale changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i18n.language]);

  useEffect(() => {
    if (!listOpen || typeof document === 'undefined') {
      return;
    }
    const handleMouseDown = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (comboboxRef.current?.contains(target)) {
        return;
      }
      setListOpen(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [listOpen]);

  useEffect(() => {
    if (!listOpen || typeof document === 'undefined') {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      event.stopPropagation();
      setListOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [listOpen]);

  useEffect(() => {
    if (!listOpen) {
      return;
    }
    const targetSlot = time.length > 0 ? time : '08:00';
    const optionEl = listboxRef.current?.querySelector<HTMLElement>(`[data-slot="${targetSlot}"]`);
    optionEl?.scrollIntoView?.({ block: 'center' });
    // Scroll the current selection into view whenever the list opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listOpen]);

  const days = useMemo(
    () => buildScheduleDrawerDays(existingDays, extraDays, dayNumber),
    [existingDays, extraDays, dayNumber],
  );

  if (!open) {
    return null;
  }

  const maxDay = days[days.length - 1] ?? 1;
  const canAddDay = maxDay < MAX_TRIP_DAYS;
  const mobile = variant === 'mobile';
  const chipVariant = mobile ? 'mobile' : 'full';
  const pillSize = mobile ? 'min-h-[38px] px-3 text-xs' : 'min-h-[32px] px-2.5 text-[11.5px]';
  const pillClass = `shrink-0 whitespace-nowrap rounded-full font-semibold transition ${pillSize}`;
  const activePill = 'border border-brand-600 bg-brand-600 text-white shadow-xs';
  const inactivePill = 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
  const dayPillContainer = (active: boolean): string =>
    `inline-flex shrink-0 items-center rounded-full border font-semibold transition ${
      active
        ? 'border-brand-600 bg-brand-600 text-white shadow-xs'
        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
    }`;
  const daySelectButton = `whitespace-nowrap ${
    mobile ? 'min-h-[36px] pl-3 pr-1 text-xs' : 'min-h-[30px] pl-2.5 pr-1 text-[11.5px]'
  }`;
  const dayDeleteButton = (active: boolean): string =>
    `mr-1 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full transition disabled:opacity-50 ${
      active
        ? 'text-white/80 hover:bg-white/20 hover:text-white'
        : 'text-slate-400 hover:bg-rose-50 hover:text-rose-600'
    }`;

  const parsedFromInput = parseTimeInput(inputText, use12h, period);
  const hasInvalidInput = inputText.trim().length > 0 && parsedFromInput === null;
  const visibleSlots = isDirtyInput
    ? filterHalfHourSlots(inputText, use12h, i18n.language)
    : HALF_HOUR_SLOTS;

  const applyParsedTime = (parsedTime: ParsedTimeInputResult): void => {
    setTime(parsedTime.time24);
    setPeriod(parsedTime.period);
  };

  const normalizeInput = (): void => {
    const parsedInput = parseTimeInput(inputText, use12h, period);
    if (!parsedInput) {
      return;
    }
    applyParsedTime(parsedInput);
    setInputText(formatTimeForInput(parsedInput.time24, use12h));
    setIsDirtyInput(false);
  };

  const handleInputChange = (raw: string): void => {
    setInputText(raw);
    setIsDirtyInput(true);
    setListOpen(true);
    const parsedInput = parseTimeInput(raw, use12h, period);
    if (parsedInput) {
      applyParsedTime(parsedInput);
    } else if (raw.trim().length === 0) {
      setTime('');
    }
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      const parsedInput = parseTimeInput(inputText, use12h, period);
      if (parsedInput) {
        event.preventDefault();
        normalizeInput();
        setListOpen(false);
      }
      return;
    }
    if (event.key === 'Escape' && listOpen) {
      event.preventDefault();
      event.stopPropagation();
      setListOpen(false);
    }
  };

  const handleInputBlur = (): void => {
    normalizeInput();
  };

  const clearTime = (): void => {
    setInputText('');
    setTime('');
    setIsDirtyInput(false);
    setListOpen(false);
  };

  const toggleList = (): void => {
    const next = !listOpen;
    setListOpen(next);
    if (next) {
      setIsDirtyInput(false);
    }
  };

  const selectPeriod = (next: 'AM' | 'PM'): void => {
    setPeriod(next);
    const parsedInput = parseTimeInput(inputText, true, period);
    if (parsedInput) {
      const [hourRaw, minuteRaw] = parsedInput.time24.split(':');
      if (hourRaw === undefined || minuteRaw === undefined) {
        return;
      }
      const nextTime = toTime24(
        toHour24(toHour12(Number(hourRaw)), next),
        Number(minuteRaw),
      );
      setTime(nextTime);
      setInputText(formatTimeForInput(nextTime, true));
      return;
    }
    if (inputText.trim().length === 0) {
      const nextTime = next === 'AM' ? '08:00' : '14:00';
      setTime(nextTime);
      setInputText(formatTimeForInput(nextTime, true));
    }
  };

  const selectSlot = (slot: string): void => {
    const parsedSlot = parseTimeInput(slot, false, 'AM');
    if (!parsedSlot) {
      return;
    }
    applyParsedTime(parsedSlot);
    setInputText(formatTimeForInput(parsedSlot.time24, use12h));
    setIsDirtyInput(false);
    setListOpen(false);
  };

  const selectQuickTime = (quick: string): void => {
    const parsedQuick = parseTimeInput(quick, false, 'AM');
    if (!parsedQuick) {
      return;
    }
    applyParsedTime(parsedQuick);
    setInputText(formatTimeForInput(parsedQuick.time24, use12h));
    setIsDirtyInput(false);
    setListOpen(false);
  };

  const addDay = (): void => {
    if (!canAddDay) {
      return;
    }
    const nextDay = maxDay + 1;
    setExtraDays((current) => [...current, nextDay]);
    setSelectedDay(nextDay);
  };

  const handleRequestDeleteDay = async (day: number): Promise<void> => {
    const assignedCount = countsByDay?.[day] ?? 0;
    const hasLaterSavedDay = existingDays.some(
      (candidate) => candidate > day && (countsByDay?.[candidate] ?? 0) > 0,
    );
    if (assignedCount === 0) {
      const { nextSelectedDay, nextExtraDays } = removeDayFromDraft(day, selectedDay, extraDays);
      setSelectedDay(nextSelectedDay);
      setExtraDays(nextExtraDays);
      setConfirmDeleteDay(null);
      if (hasLaterSavedDay || existingDays.includes(day)) {
        await onDeleteDay?.(day);
      }
      return;
    }
    setConfirmDeleteDay(day);
  };

  const handleConfirmDeleteDay = async (): Promise<void> => {
    if (confirmDeleteDay === null) {
      return;
    }
    const day = confirmDeleteDay;
    setDeletingDay(true);
    try {
      await onDeleteDay?.(day);
      const { nextSelectedDay, nextExtraDays } = removeDayFromDraft(day, selectedDay, extraDays);
      setSelectedDay(nextSelectedDay);
      setExtraDays(nextExtraDays);
      setConfirmDeleteDay(null);
    } finally {
      setDeletingDay(false);
    }
  };

  const save = (): void => {
    if (hasInvalidInput) {
      return;
    }
    onSave({
      dayNumber: selectedDay,
      startTime: parsedFromInput ? parsedFromInput.time24 : null,
    });
    onClose();
  };

  const renderTimeOptions = (listClass: string): React.JSX.Element => (
    <div
      ref={listboxRef}
      id={listboxId}
      role="listbox"
      aria-label={t('itinerary.timeOptionsAria')}
      className={listClass}
    >
      {visibleSlots.map((slot) => {
        const selected = slot === time;
        return (
          <button
            key={slot}
            type="button"
            role="option"
            aria-selected={selected}
            data-slot={slot}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => selectSlot(slot)}
            className={`flex w-full items-center justify-between px-3 py-2 text-left text-[13px] leading-5 tabular-nums transition ${
              selected
                ? 'bg-brand-50 font-semibold text-brand-700'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>{formatClockTime(slot, i18n.language)}</span>
            {selected ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );

  const panel = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('itinerary.scheduleDrawerTitle', { name: clusterName })}
      className={
        mobile
          ? 'fixed inset-x-0 bottom-0 z-[1110] max-h-[85dvh] overflow-y-auto rounded-t-3xl bg-white px-4 pb-6 pt-3 shadow-2xl'
          : 'w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-slate-900/10'
      }
    >
      {mobile ? (
        <span
          aria-hidden="true"
          className="mx-auto mb-2 block h-1 w-10 rounded-full bg-slate-300"
        />
      ) : null}

      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-sm font-semibold text-slate-900">
          {t('itinerary.scheduleDrawerTitle', { name: clusterName })}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('itinerary.scheduleDrawerCloseAria')}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {t('itinerary.assignDayLabel')}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedDay(null)}
              aria-pressed={selectedDay === null}
              className={`${pillClass} ${selectedDay === null ? activePill : inactivePill}`}
            >
              {t('itinerary.unscheduled')}
            </button>
            {days.map((day) => {
              if (day === 1) {
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      setSelectedDay(day);
                      setConfirmDeleteDay(null);
                    }}
                    aria-pressed={selectedDay === day}
                    className={`${pillClass} ${selectedDay === day ? activePill : inactivePill}`}
                  >
                    {formatDayChipLabel(day, startDate, chipVariant, t)}
                  </button>
                );
              }
              const active = selectedDay === day;
              return (
                <span key={day} className={dayPillContainer(active)}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDay(day);
                      setConfirmDeleteDay(null);
                    }}
                    aria-pressed={active}
                    className={daySelectButton}
                  >
                    {formatDayChipLabel(day, startDate, chipVariant, t)}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRequestDeleteDay(day)}
                    disabled={deletingDay}
                    aria-label={t('itinerary.deleteDayAria', { day })}
                    className={dayDeleteButton(active)}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              );
            })}
            {canAddDay ? (
              <button
                type="button"
                onClick={addDay}
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-slate-300 font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 ${pillSize}`}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                {t('itinerary.addDay')}
              </button>
            ) : null}
          </div>
          {confirmDeleteDay !== null ? (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-rose-900">
                  {t('itinerary.deleteDayConfirmTitle', { day: confirmDeleteDay })}
                </p>
                <p className="text-[11px] leading-snug text-rose-700">
                  {t('itinerary.deleteDayConfirmBody', {
                    count: countsByDay?.[confirmDeleteDay] ?? 0,
                  })}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteDay(null)}
                  disabled={deletingDay}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeleteDay()}
                  disabled={deletingDay}
                  className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {t('itinerary.deleteDayConfirm')}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {t('itinerary.startTime')}
            </p>
            <span className="text-[11px] text-slate-400">{t('itinerary.timeInputHint')}</span>
          </div>

          <div ref={comboboxRef}>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Clock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  role="combobox"
                  aria-expanded={listOpen}
                  aria-controls={listboxId}
                  aria-label={t('itinerary.timeInputAria')}
                  aria-invalid={hasInvalidInput || undefined}
                  placeholder={
                    use12h
                      ? t('itinerary.timeInputPlaceholder12')
                      : t('itinerary.timeInputPlaceholder24')
                  }
                  value={inputText}
                  onChange={(event) => handleInputChange(event.currentTarget.value)}
                  onKeyDown={handleInputKeyDown}
                  onBlur={handleInputBlur}
                  autoComplete="off"
                  className={`w-full rounded-xl border bg-white py-2 pl-9 pr-16 text-sm font-semibold tabular-nums text-slate-900 outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-500/20 ${
                    hasInvalidInput ? 'border-rose-400' : 'border-slate-200'
                  }`}
                />
                {inputText.length > 0 ? (
                  <button
                    type="button"
                    aria-label={t('itinerary.clearTime')}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={clearTime}
                    className="absolute right-8 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={t('itinerary.toggleTimeOptionsAria')}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={toggleList}
                  className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                >
                  {listOpen ? (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                {!mobile && listOpen
                  ? renderTimeOptions(
                      'absolute left-0 right-0 top-full z-20 mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg ring-1 ring-slate-900/5',
                    )
                  : null}
              </div>

              {use12h ? (
                <div
                  role="group"
                  aria-label={t('itinerary.periodSelectAria')}
                  className="inline-flex shrink-0 items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5"
                >
                  {(['AM', 'PM'] as const).map((option) => {
                    const active = period === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => selectPeriod(option)}
                        aria-pressed={active}
                        className={`rounded-lg px-2 py-1 text-[11.5px] font-semibold transition ${
                          active
                            ? 'bg-brand-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {hasInvalidInput ? (
              <p role="alert" className="mt-1 text-[11.5px] font-medium text-rose-600">
                {use12h ? t('itinerary.invalidTimeError12') : t('itinerary.invalidTimeError24')}
              </p>
            ) : null}

            {mobile && listOpen
              ? renderTimeOptions(
                  'mt-1.5 max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xs',
                )
              : null}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {QUICK_TIMES.map((quick) => {
              const active = time === quick;
              return (
                <button
                  key={quick}
                  type="button"
                  onClick={() => selectQuickTime(quick)}
                  aria-pressed={active}
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums transition ${
                    active
                      ? 'border-brand-300 bg-brand-50 text-brand-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {formatClockTime(quick, i18n.language)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={save}
        disabled={hasInvalidInput}
        className="mt-4 w-full rounded-xl bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {t('itinerary.saveSchedule')}
      </button>
    </div>
  );

  const content = (
    <>
      <button
        type="button"
        aria-label={t('itinerary.scheduleDrawerCloseAria')}
        onClick={onClose}
        className={
          mobile
            ? 'fixed inset-0 z-[1100] cursor-default bg-slate-900/40'
            : 'fixed inset-0 z-[1100] cursor-default bg-slate-900/30 backdrop-blur-[1px]'
        }
      />
      {mobile ? (
        panel
      ) : (
        <div className="pointer-events-none fixed inset-0 z-[1110] flex items-center justify-center p-4">
          <div className="pointer-events-auto w-full max-w-sm">{panel}</div>
        </div>
      )}
    </>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
