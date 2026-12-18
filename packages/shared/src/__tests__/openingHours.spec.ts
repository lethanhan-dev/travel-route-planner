import { describe, expect, it } from 'vitest';
import { evaluateOpeningHours, normalizeOpeningHours } from '../openingHours.js';

function atLocal(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

describe('normalizeOpeningHours', () => {
  it('returns null for blank values', () => {
    expect(normalizeOpeningHours(null)).toBeNull();
    expect(normalizeOpeningHours('   ')).toBeNull();
  });

  it('normalizes 24/7 aliases and strips redundant Mo-Su prefix', () => {
    expect(normalizeOpeningHours('Mở cả ngày')).toBe('24/7');
    expect(normalizeOpeningHours('00:00-24:00')).toBe('24/7');
    expect(normalizeOpeningHours('Mo-Su 07:00-22:00')).toBe('07:00 – 22:00');
    expect(normalizeOpeningHours('7:00-21:30')).toBe('07:00 – 21:30');
  });
});

describe('evaluateOpeningHours', () => {
  // 2026-12-18 is a Friday (day = 5)
  const friday = (h: number, m: number) => atLocal(2026, 12, 18, h, m);
  // 2026-12-19 is a Saturday (day = 6)
  const saturday = (h: number, m: number) => atLocal(2026, 12, 19, h, m);
  // 2026-12-21 is a Monday (day = 1)
  const monday = (h: number, m: number) => atLocal(2026, 12, 21, h, m);

  it('handles always-open strings', () => {
    expect(evaluateOpeningHours('24/7', friday(3, 0))).toEqual({
      status: 'always_open',
      display: '24/7',
    });
    expect(evaluateOpeningHours('Mở cả ngày', friday(23, 59))).toEqual({
      status: 'always_open',
      display: '24/7',
    });
  });

  it('distinguishes open, closing_soon (<=45m), and closed', () => {
    expect(evaluateOpeningHours('07:00 – 22:00', friday(10, 0))).toEqual({
      status: 'open',
      display: '07:00 – 22:00',
      closesAt: '22:00',
    });
    expect(evaluateOpeningHours('07:00 – 22:00', friday(21, 30))).toEqual({
      status: 'closing_soon',
      display: '07:00 – 22:00',
      closesAt: '22:00',
    });
    expect(evaluateOpeningHours('07:00 – 22:00', friday(6, 15))).toEqual({
      status: 'closed',
      display: '07:00 – 22:00',
      opensAt: '07:00',
    });
    expect(evaluateOpeningHours('07:00 – 22:00', friday(22, 30))).toEqual({
      status: 'closed',
      display: '07:00 – 22:00',
    });
  });

  it('supports lunch-break multi-interval schedules', () => {
    const schedule = '07:00-11:30, 13:30-21:00';
    expect(evaluateOpeningHours(schedule, friday(9, 0)).status).toBe('open');
    expect(evaluateOpeningHours(schedule, friday(12, 0))).toEqual({
      status: 'closed',
      display: '07:00 – 11:30, 13:30 – 21:00',
      opensAt: '13:30',
    });
    expect(evaluateOpeningHours(schedule, friday(15, 0)).status).toBe('open');
  });

  it('supports overnight ranges across midnight', () => {
    const schedule = '17:00 – 02:00';
    expect(evaluateOpeningHours(schedule, friday(23, 0))).toEqual({
      status: 'open',
      display: '17:00 – 02:00',
      closesAt: '02:00',
    });
    expect(evaluateOpeningHours(schedule, saturday(1, 30))).toEqual({
      status: 'closing_soon',
      display: '17:00 – 02:00',
      closesAt: '02:00',
    });
    expect(evaluateOpeningHours(schedule, saturday(3, 0)).status).toBe('closed');
  });

  it('supports OSM day-scoped rules and off days', () => {
    const schedule = 'Mo off; Tu-Fr 08:00-17:00; Sa-Su 09:00-18:00';
    expect(evaluateOpeningHours(schedule, monday(10, 0)).status).toBe('closed');
    expect(evaluateOpeningHours(schedule, friday(10, 0))).toEqual({
      status: 'open',
      display: '08:00 – 17:00',
      closesAt: '17:00',
    });
    expect(evaluateOpeningHours(schedule, saturday(8, 30))).toEqual({
      status: 'closed',
      display: '09:00 – 18:00',
      opensAt: '09:00',
    });
    expect(evaluateOpeningHours('Tu-Th,Sa-Su 07:30-10:30', friday(9, 0)).status).toBe('closed');
  });

  it('falls back cleanly to unknown for free-form text', () => {
    expect(evaluateOpeningHours('Mở cuối tuần', friday(10, 0))).toEqual({
      status: 'unknown',
      display: 'Mở cuối tuần',
    });
    expect(evaluateOpeningHours('', friday(10, 0))).toEqual({
      status: 'unknown',
      display: '',
    });
  });
});
