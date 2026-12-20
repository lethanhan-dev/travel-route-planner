import { describe, expect, it } from 'vitest';
import {
  buildMonthCalendarDays,
  canNavigatePrevMonth,
  getLocalTodayIso,
  isPastIsoDate,
  isTodayIsoDate,
  type CalendarDayCell,
} from './DepartureDatePicker';

function findCell(cells: readonly CalendarDayCell[], iso: string): CalendarDayCell {
  const found = cells.find((cell) => cell.iso === iso);
  if (!found) {
    throw new Error(`Missing calendar cell: ${iso}`);
  }
  return found;
}

describe('getLocalTodayIso', () => {
  it('formats a local date as YYYY-MM-DD', () => {
    expect(getLocalTodayIso(new Date(2026, 11, 20))).toBe('2026-12-20');
  });

  it('zero-pads single-digit months and days', () => {
    expect(getLocalTodayIso(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('isPastIsoDate', () => {
  const today = '2026-12-20';

  it('flags yesterday as past', () => {
    expect(isPastIsoDate('2026-12-19', today)).toBe(true);
  });

  it('keeps today selectable', () => {
    expect(isPastIsoDate(today, today)).toBe(false);
  });

  it('keeps tomorrow selectable', () => {
    expect(isPastIsoDate('2026-12-21', today)).toBe(false);
  });
});

describe('isTodayIsoDate', () => {
  const today = '2026-12-20';

  it('is true when the selected date matches today', () => {
    expect(isTodayIsoDate(today, today)).toBe(true);
  });

  it('is false for other dates, empty, and missing values', () => {
    expect(isTodayIsoDate('2026-12-19', today)).toBe(false);
    expect(isTodayIsoDate('2026-12-21', today)).toBe(false);
    expect(isTodayIsoDate('', today)).toBe(false);
    expect(isTodayIsoDate(null, today)).toBe(false);
    expect(isTodayIsoDate(undefined, today)).toBe(false);
  });
});

describe('canNavigatePrevMonth', () => {
  const today = '2026-12-20';

  it('blocks the current month', () => {
    expect(canNavigatePrevMonth(2026, 12, today)).toBe(false);
  });

  it('blocks earlier months in the same year', () => {
    expect(canNavigatePrevMonth(2026, 11, today)).toBe(false);
  });

  it('blocks earlier years', () => {
    expect(canNavigatePrevMonth(2025, 12, today)).toBe(false);
  });

  it('allows the next month', () => {
    expect(canNavigatePrevMonth(2027, 1, today)).toBe(true);
  });

  it('allows the next year', () => {
    expect(canNavigatePrevMonth(2027, 12, today)).toBe(true);
  });
});

describe('buildMonthCalendarDays', () => {
  const cells = buildMonthCalendarDays(2026, 12, '2026-12-20', '2026-12-25');

  it('starts the grid on the Monday before the 1st', () => {
    const first = cells[0];
    expect(first?.iso).toBe('2026-11-30');
    expect(first?.inCurrentMonth).toBe(false);
    expect(first?.isPast).toBe(true);
  });

  it('builds whole weeks only', () => {
    expect(cells.length % 7).toBe(0);
    expect([35, 42]).toContain(cells.length);
  });

  it('marks every day before today as past', () => {
    const pastCells = cells.filter((cell) => cell.iso < '2026-12-20');
    expect(pastCells.length).toBeGreaterThan(0);
    for (const cell of pastCells) {
      expect(cell.isPast).toBe(true);
    }
    expect(findCell(cells, '2026-12-19').isPast).toBe(true);
  });

  it('flags today without marking it past', () => {
    const today = findCell(cells, '2026-12-20');
    expect(today.isToday).toBe(true);
    expect(today.isPast).toBe(false);
  });

  it('flags the selected day without marking it past', () => {
    const selected = findCell(cells, '2026-12-25');
    expect(selected.isSelected).toBe(true);
    expect(selected.isPast).toBe(false);
  });
});
