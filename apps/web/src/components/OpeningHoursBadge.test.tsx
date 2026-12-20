import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { OpeningHoursBadge, type OpeningHoursBadgeProps } from './OpeningHoursBadge';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => i18n.t(key as never, options as never),
      i18n,
    }),
  };
});

interface TestElement {
  props: {
    children?: ReactNode;
  };
}

function isElementLike(node: unknown): node is TestElement {
  return typeof node === 'object' && node !== null && 'props' in node;
}

function textOf(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return (node as unknown[]).map((child) => textOf(child)).join('');
  }
  if (isElementLike(node)) {
    return textOf(node.props.children);
  }
  return '';
}

function renderBadgeText(props: OpeningHoursBadgeProps): string {
  const tree = OpeningHoursBadge(props);
  return tree === null ? '' : textOf(tree);
}

describe('OpeningHoursBadge', () => {
  afterEach(async () => {
    await i18n.changeLanguage('vi');
  });

  it('renders live mode normally without a schedule context', () => {
    expect(renderBadgeText({ openingHours: 'By appointment' })).toBe('By appointment');
    expect(renderBadgeText({ openingHours: '24/7' })).toContain('Mở cả ngày');
    expect(renderBadgeText({ openingHours: null })).toBe('');
  });

  it('shows the scheduled closing time when the plan is after closing', () => {
    const text = renderBadgeText({
      openingHours: '07:00 – 17:00',
      schedule: { startDate: '2026-12-20', dayNumber: 1, startTime: '17:30' },
    });
    expect(text).toBe('Đã đóng lúc 17:30');
  });

  it('warns when closing soon at the scheduled time', () => {
    const text = renderBadgeText({
      openingHours: '05:15 – 09:00',
      schedule: { startDate: '2026-12-20', dayNumber: 1, startTime: '08:30' },
    });
    expect(text).toBe('Sắp đóng lúc 09:00');
  });

  it('shows the closed weekday for a scheduled day-only plan', () => {
    const text = renderBadgeText({
      openingHours: 'Mo off; Tu-Su 08:00-17:00',
      schedule: { startDate: '2026-12-21', dayNumber: 1 },
    });
    expect(text).toBe('Nghỉ T2');
  });

  it('ignores weekdays when a start time is set without a trip start date', () => {
    const text = renderBadgeText({
      openingHours: 'Mo off; Tu-Su 08:00-17:00',
      schedule: { startDate: null, dayNumber: null, startTime: '10:00' },
    });
    expect(text).toBe('Mở cửa');
  });

  it('shows open for 24/7 schedules', () => {
    const scheduled = renderBadgeText({
      openingHours: '24/7',
      schedule: { startDate: '2026-12-20', dayNumber: 1, startTime: '09:00' },
    });
    expect(scheduled).toContain('24/7');
    const dayOnly = renderBadgeText({
      openingHours: '24/7',
      schedule: { startDate: '2026-12-20', dayNumber: 1 },
    });
    expect(dayOnly).toContain('24/7');
  });

  it('formats the scheduled closing time in 12-hour English', async () => {
    await i18n.changeLanguage('en');
    const text = renderBadgeText({
      openingHours: '07:00 – 17:00',
      schedule: { startDate: '2026-12-20', dayNumber: 1, startTime: '17:30' },
    });
    expect(text).toBe('Closed at 5:30 PM');
  });

  it('formats closing soon time in 12-hour English', async () => {
    await i18n.changeLanguage('en');
    const text = renderBadgeText({
      openingHours: '05:15 – 09:00',
      schedule: { startDate: '2026-12-20', dayNumber: 1, startTime: '08:30' },
    });
    expect(text).toBe('Closes at 9:00 AM');
  });

  it('formats opening hours display in scheduled_day mode for both locales', async () => {
    const schedule = { startDate: '2026-12-20', dayNumber: 1 };
    expect(renderBadgeText({ openingHours: '07:00 – 17:00', schedule })).toBe('07:00 – 17:00');
    await i18n.changeLanguage('en');
    expect(renderBadgeText({ openingHours: '07:00 – 17:00', schedule })).toBe(
      '7:00 AM – 5:00 PM',
    );
  });
});
