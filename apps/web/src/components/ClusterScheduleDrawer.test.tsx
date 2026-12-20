import { describe, expect, it } from 'vitest';
import {
  HALF_HOUR_SLOTS,
  buildScheduleDrawerDays,
  filterHalfHourSlots,
  formatTimeForInput,
  parseTimeInput,
  removeDayFromDraft,
} from './ClusterScheduleDrawer';

describe('HALF_HOUR_SLOTS', () => {
  it('exposes 48 half-hour slots from 00:00 through 23:30', () => {
    expect(HALF_HOUR_SLOTS).toHaveLength(48);
    expect(HALF_HOUR_SLOTS[0]).toBe('00:00');
    expect(HALF_HOUR_SLOTS[1]).toBe('00:30');
    expect(HALF_HOUR_SLOTS[47]).toBe('23:30');
  });
});

describe('parseTimeInput in 24-hour mode (VI)', () => {
  it('accepts colon, compact, and bare-hour formats', () => {
    expect(parseTimeInput('08:30', false, 'AM')).toEqual({ time24: '08:30', period: 'AM' });
    expect(parseTimeInput('8:30', false, 'AM')).toEqual({ time24: '08:30', period: 'AM' });
    expect(parseTimeInput('830', false, 'AM')).toEqual({ time24: '08:30', period: 'AM' });
    expect(parseTimeInput('1745', false, 'AM')).toEqual({ time24: '17:45', period: 'PM' });
    expect(parseTimeInput('9', false, 'AM')).toEqual({ time24: '09:00', period: 'AM' });
    expect(parseTimeInput('0', false, 'AM')).toEqual({ time24: '00:00', period: 'AM' });
  });

  it('rejects AM/PM, letters, and out-of-range values', () => {
    expect(parseTimeInput('25:00', false, 'AM')).toBeNull();
    expect(parseTimeInput('08:60', false, 'AM')).toBeNull();
    expect(parseTimeInput('8:30 pm', false, 'AM')).toBeNull();
    expect(parseTimeInput('abc', false, 'AM')).toBeNull();
    expect(parseTimeInput('', false, 'AM')).toBeNull();
    expect(parseTimeInput('   ', false, 'AM')).toBeNull();
  });
});

describe('parseTimeInput in 12-hour mode (EN)', () => {
  it('uses the fallback period for bare 12-hour values', () => {
    expect(parseTimeInput('5:30', true, 'PM')).toEqual({ time24: '17:30', period: 'PM' });
    expect(parseTimeInput('12:00', true, 'AM')).toEqual({ time24: '00:00', period: 'AM' });
    expect(parseTimeInput('12:30', true, 'PM')).toEqual({ time24: '12:30', period: 'PM' });
    expect(parseTimeInput('530', true, 'PM')).toEqual({ time24: '17:30', period: 'PM' });
  });

  it('honours explicit am/pm suffixes', () => {
    expect(parseTimeInput('5:30 pm', true, 'AM')).toEqual({ time24: '17:30', period: 'PM' });
    expect(parseTimeInput('8:00AM', true, 'PM')).toEqual({ time24: '08:00', period: 'AM' });
  });

  it('auto-infers PM for 24-hour style values without a suffix', () => {
    expect(parseTimeInput('17:30', true, 'AM')).toEqual({ time24: '17:30', period: 'PM' });
  });

  it('rejects out-of-range values and invalid explicit suffixes', () => {
    expect(parseTimeInput('13:00 pm', true, 'AM')).toBeNull();
    expect(parseTimeInput('0:30 pm', true, 'AM')).toBeNull();
    expect(parseTimeInput('99:99', true, 'AM')).toBeNull();
  });
});

describe('formatTimeForInput', () => {
  it('formats 24-hour and 12-hour text without an AM/PM suffix', () => {
    expect(formatTimeForInput('00:15', true)).toBe('12:15');
    expect(formatTimeForInput('00:15', false)).toBe('00:15');
    expect(formatTimeForInput('17:30', true)).toBe('05:30');
    expect(formatTimeForInput('17:30', false)).toBe('17:30');
  });

  it('returns an empty string for empty or invalid input', () => {
    expect(formatTimeForInput('', true)).toBe('');
    expect(formatTimeForInput('', false)).toBe('');
    expect(formatTimeForInput('abc', true)).toBe('');
  });
});

describe('filterHalfHourSlots', () => {
  it('returns all 48 slots for an empty query', () => {
    expect(filterHalfHourSlots('', false, 'vi')).toHaveLength(48);
    expect(filterHalfHourSlots('   ', true, 'en')).toHaveLength(48);
  });

  it('matches raw 24-hour text and compact digits', () => {
    expect(filterHalfHourSlots('08:30', false, 'vi')).toEqual(['08:30']);
    expect(filterHalfHourSlots('0830', false, 'vi')).toEqual(['08:30']);
  });

  it('matches localized 12-hour labels', () => {
    expect(filterHalfHourSlots('5:30 pm', true, 'en')).toEqual(['17:30']);
  });

  it('falls back to all 48 slots when nothing matches', () => {
    expect(filterHalfHourSlots('08:15', false, 'vi')).toHaveLength(48);
  });
});

describe('buildScheduleDrawerDays', () => {
  it('returns contiguous days from 1 through the highest day', () => {
    expect(buildScheduleDrawerDays([1, 3], [4], 2)).toEqual([1, 2, 3, 4]);
    expect(buildScheduleDrawerDays([], [5], null)).toEqual([1, 2, 3, 4, 5]);
  });

  it('always includes Day 1 even when nothing is scheduled', () => {
    expect(buildScheduleDrawerDays([], [], null)).toEqual([1]);
    expect(buildScheduleDrawerDays([], [], 1)).toEqual([1]);
  });

  it('fills gaps left by existing days and includes the active day', () => {
    expect(buildScheduleDrawerDays([3], [], 3)).toEqual([1, 2, 3]);
    expect(buildScheduleDrawerDays([1], [], 4)).toEqual([1, 2, 3, 4]);
  });
});

describe('removeDayFromDraft', () => {
  it('clears the selection when the selected day is deleted', () => {
    expect(removeDayFromDraft(2, 2, [])).toEqual({
      nextSelectedDay: null,
      nextExtraDays: [],
    });
  });

  it('shifts a later selection down by one day', () => {
    expect(removeDayFromDraft(2, 4, [])).toEqual({
      nextSelectedDay: 3,
      nextExtraDays: [],
    });
  });

  it('keeps an earlier selection unchanged', () => {
    expect(removeDayFromDraft(3, 1, [])).toEqual({
      nextSelectedDay: 1,
      nextExtraDays: [],
    });
    expect(removeDayFromDraft(3, null, [])).toEqual({
      nextSelectedDay: null,
      nextExtraDays: [],
    });
  });

  it('removes the deleted extra day, shifts later ones, dedupes and sorts', () => {
    expect(removeDayFromDraft(2, 3, [2, 3, 4])).toEqual({
      nextSelectedDay: 2,
      nextExtraDays: [2, 3],
    });
    expect(removeDayFromDraft(2, null, [4, 4, 3])).toEqual({
      nextSelectedDay: null,
      nextExtraDays: [2, 3],
    });
  });
});
