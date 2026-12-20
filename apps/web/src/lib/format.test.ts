import { describe, expect, it } from 'vitest';
import {
  formatClockTime,
  formatOpeningHoursDisplay,
  isTwelveHourLocale,
} from './format';

describe('isTwelveHourLocale', () => {
  it('returns false for Vietnamese locales', () => {
    expect(isTwelveHourLocale('vi')).toBe(false);
    expect(isTwelveHourLocale('vi-VN')).toBe(false);
  });

  it('returns true for English locales', () => {
    expect(isTwelveHourLocale('en')).toBe(true);
    expect(isTwelveHourLocale('en-US')).toBe(true);
  });

  it('falls back to the default Vietnamese locale for an empty value', () => {
    expect(isTwelveHourLocale('')).toBe(false);
  });
});

describe('formatClockTime', () => {
  const cases: readonly [string, string, string][] = [
    ['00:00', '00:00', '12:00 AM'],
    ['08:00', '08:00', '8:00 AM'],
    ['08:30', '08:30', '8:30 AM'],
    ['12:00', '12:00', '12:00 PM'],
    ['12:15', '12:15', '12:15 PM'],
    ['14:00', '14:00', '2:00 PM'],
    ['17:30', '17:30', '5:30 PM'],
    ['23:59', '23:59', '11:59 PM'],
    ['24:00', '24:00', '12:00 AM'],
  ];

  it('keeps the 24-hour clock for Vietnamese', () => {
    for (const [input, viExpected] of cases) {
      expect(formatClockTime(input, 'vi')).toBe(viExpected);
    }
  });

  it('formats 12-hour times with AM/PM for English', () => {
    for (const [input, , enExpected] of cases) {
      expect(formatClockTime(input, 'en')).toBe(enExpected);
    }
  });

  it('returns an empty string for missing input', () => {
    expect(formatClockTime('', 'vi')).toBe('');
    expect(formatClockTime(null, 'vi')).toBe('');
    expect(formatClockTime(undefined, 'en')).toBe('');
  });

  it('returns invalid input unchanged', () => {
    expect(formatClockTime('invalid', 'vi')).toBe('invalid');
    expect(formatClockTime('invalid', 'en')).toBe('invalid');
    expect(formatClockTime('25:00', 'vi')).toBe('25:00');
    expect(formatClockTime('25:00', 'en')).toBe('25:00');
  });
});

describe('formatOpeningHoursDisplay', () => {
  it('keeps 24-hour ranges for Vietnamese', () => {
    expect(formatOpeningHoursDisplay('07:00 – 17:30', 'vi')).toBe('07:00 – 17:30');
    expect(formatOpeningHoursDisplay('08:00 – 11:30, 13:30 – 21:00', 'vi')).toBe(
      '08:00 – 11:30, 13:30 – 21:00',
    );
  });

  it('converts every time token to 12-hour for English', () => {
    expect(formatOpeningHoursDisplay('07:00 – 17:30', 'en')).toBe('7:00 AM – 5:30 PM');
    expect(formatOpeningHoursDisplay('08:00 – 11:30, 13:30 – 21:00', 'en')).toBe(
      '8:00 AM – 11:30 AM, 1:30 PM – 9:00 PM',
    );
  });

  it('leaves 24/7 untouched in both locales', () => {
    expect(formatOpeningHoursDisplay('24/7', 'vi')).toBe('24/7');
    expect(formatOpeningHoursDisplay('24/7', 'en')).toBe('24/7');
  });

  it('returns an empty string for missing input', () => {
    expect(formatOpeningHoursDisplay(null, 'en')).toBe('');
    expect(formatOpeningHoursDisplay('', 'en')).toBe('');
    expect(formatOpeningHoursDisplay(undefined, 'vi')).toBe('');
  });
});
