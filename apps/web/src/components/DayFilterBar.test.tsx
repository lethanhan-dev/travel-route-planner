import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { TripDaysSummary } from '@travel-planner/shared';
import { i18n } from '../i18n';
import {
  DayFilterBar,
  formatDayChipLabel,
  formatDepartureDateLabel,
  type DayFilterBarProps,
} from './DayFilterBar';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => i18n.t(key as never, options as never),
    }),
  };
});

interface TestButtonElement {
  type: unknown;
  props: {
    children?: ReactNode;
    onClick?: () => void;
    className?: string;
    title?: string;
  };
}

function isElementLike(node: unknown): node is TestButtonElement {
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

function collectButtons(node: unknown): TestButtonElement[] {
  const buttons: TestButtonElement[] = [];
  const walk = (current: unknown): void => {
    if (current === null || current === undefined || typeof current === 'boolean') {
      return;
    }
    if (typeof current === 'string' || typeof current === 'number') {
      return;
    }
    if (Array.isArray(current)) {
      for (const child of current as unknown[]) {
        walk(child);
      }
      return;
    }
    if (!isElementLike(current)) {
      return;
    }
    if (current.type === 'button') {
      buttons.push(current);
    }
    walk(current.props.children);
  };
  walk(node);
  return buttons;
}

function labelOf(button: TestButtonElement): string {
  const { children } = button.props;
  if (Array.isArray(children)) {
    return textOf((children as unknown[])[0]);
  }
  return textOf(children);
}

function countOf(button: TestButtonElement): string | null {
  const { children } = button.props;
  if (!Array.isArray(children)) {
    return null;
  }
  const badge = (children as unknown[]).find(
    (child) => isElementLike(child) && child.type === 'span',
  );
  return badge ? textOf(badge) : null;
}

function renderBar(props: DayFilterBarProps): ReactElement | null {
  return DayFilterBar(props);
}

const TRIP_DAYS: TripDaysSummary = {
  days: [1, 2],
  hasUnscheduled: true,
  countsByDay: { 1: 2, 2: 1 },
  unscheduledCount: 1,
};

const TRIP_DAYS_WITH_EMPTY: TripDaysSummary = {
  days: [1, 2, 3],
  hasUnscheduled: true,
  countsByDay: { 1: 2, 2: 0, 3: 1 },
  unscheduledCount: 4,
};

describe('DayFilterBar', () => {
  it('renders nothing while no cluster is scheduled', () => {
    const emptyDays: TripDaysSummary = {
      days: [],
      hasUnscheduled: false,
      countsByDay: {},
      unscheduledCount: 0,
    };
    const tree = renderBar({
      tripDays: emptyDays,
      startDate: '2025-12-20',
      value: 'all',
      onChange: vi.fn(),
    });
    expect(tree).toBeNull();
  });

  it('renders all-day, dated day pills, and unscheduled on desktop', () => {
    const tree = renderBar({
      tripDays: TRIP_DAYS,
      startDate: '2025-12-20',
      value: 'all',
      onChange: vi.fn(),
      variant: 'desktop',
    });
    expect(tree).not.toBeNull();
    const labels = collectButtons(tree).map((button) => labelOf(button));
    expect(labels).toEqual([
      'Tất cả',
      'Ngày 1 · T7 20/12',
      'Ngày 2 · CN 21/12',
      'Chưa xếp',
    ]);
    const counts = collectButtons(tree).map((button) => countOf(button));
    expect(counts).toEqual([null, '2', '1', '1']);
  });

  it('omits the date on mobile pills', () => {
    const tree = renderBar({
      tripDays: TRIP_DAYS,
      startDate: '2025-12-20',
      value: 'all',
      onChange: vi.fn(),
      variant: 'mobile',
    });
    const labels = collectButtons(tree).map((button) => labelOf(button));
    expect(labels).toEqual(['Tất cả', 'Ngày 1 · T7', 'Ngày 2 · CN', 'Chưa xếp']);
  });

  it('falls back to plain day labels without a start date', () => {
    const tree = renderBar({
      tripDays: TRIP_DAYS,
      startDate: null,
      value: 'all',
      onChange: vi.fn(),
    });
    const labels = collectButtons(tree).map((button) => labelOf(button));
    expect(labels).toEqual(['Tất cả', 'Ngày 1', 'Ngày 2', 'Chưa xếp']);
  });

  it('hides the unscheduled pill when every cluster has a day', () => {
    const tree = renderBar({
      tripDays: { ...TRIP_DAYS, hasUnscheduled: false },
      startDate: '2025-12-20',
      value: 'all',
      onChange: vi.fn(),
    });
    const labels = collectButtons(tree).map((button) => labelOf(button));
    expect(labels).toEqual(['Tất cả', 'Ngày 1 · T7 20/12', 'Ngày 2 · CN 21/12']);
  });

  it('marks empty days with dashed styling, a zero badge, and a tooltip', () => {
    const tree = renderBar({
      tripDays: TRIP_DAYS_WITH_EMPTY,
      startDate: '2025-12-20',
      value: 'all',
      onChange: vi.fn(),
    });
    const buttons = collectButtons(tree);
    const empty = buttons.find((button) => labelOf(button) === 'Ngày 2 · CN 21/12');
    expect(empty).toBeDefined();
    expect(empty?.props.className).toContain('border-dashed');
    expect(empty?.props.title).toBe('Ngày trống (chưa có nhóm)');
    expect(countOf(empty as TestButtonElement)).toBe('0');

    const filled = buttons.find((button) => labelOf(button) === 'Ngày 1 · T7 20/12');
    expect(filled?.props.className).not.toContain('border-dashed');
    expect(filled?.props.title).toBeUndefined();
    expect(countOf(filled as TestButtonElement)).toBe('2');

    const unscheduled = buttons.find((button) => labelOf(button) === 'Chưa xếp');
    expect(countOf(unscheduled as TestButtonElement)).toBe('4');
  });

  it('fires onChange with all, numeric day, and unscheduled', () => {
    const onChange = vi.fn();
    const tree = renderBar({
      tripDays: TRIP_DAYS,
      startDate: '2025-12-20',
      value: 'all',
      onChange,
    });
    const buttons = collectButtons(tree);
    const findButton = (label: string): TestButtonElement => {
      const found = buttons.find((button) => labelOf(button) === label);
      if (!found) {
        throw new Error(`Missing button: ${label}`);
      }
      return found;
    };

    findButton('Tất cả').props.onClick?.();
    expect(onChange).toHaveBeenLastCalledWith('all');

    findButton('Ngày 1 · T7 20/12').props.onClick?.();
    expect(onChange).toHaveBeenLastCalledWith(1);

    findButton('Chưa xếp').props.onClick?.();
    expect(onChange).toHaveBeenLastCalledWith('unscheduled');
  });
});

describe('formatDayChipLabel', () => {
  const t = ((key: string, options?: Record<string, unknown>) =>
    i18n.t(key as never, options as never)) as unknown as Parameters<typeof formatDayChipLabel>[3];

  it('formats full and mobile variants with weekday', () => {
    expect(formatDayChipLabel(1, '2025-12-20', 'full', t)).toBe('Ngày 1 · T7 20/12');
    expect(formatDayChipLabel(1, '2025-12-20', 'mobile', t)).toBe('Ngày 1 · T7');
    expect(formatDayChipLabel(2, '2025-12-20', 'desktop', t)).toBe('Ngày 2 · CN 21/12');
  });

  it('falls back to the plain day label for missing or invalid dates', () => {
    expect(formatDayChipLabel(3, null, 'desktop', t)).toBe('Ngày 3');
    expect(formatDayChipLabel(3, '2026-02-30', 'desktop', t)).toBe('Ngày 3');
  });
});

describe('formatDepartureDateLabel', () => {
  const t = ((key: string, options?: Record<string, unknown>) =>
    i18n.t(key as never, options as never)) as unknown as Parameters<
    typeof formatDepartureDateLabel
  >[1];

  it('formats the departure date from day 1', () => {
    expect(formatDepartureDateLabel('2025-12-20', t)).toBe('Khởi hành: T7, 20/12');
  });

  it('returns null without a valid start date', () => {
    expect(formatDepartureDateLabel(null, t)).toBeNull();
    expect(formatDepartureDateLabel('', t)).toBeNull();
    expect(formatDepartureDateLabel('not-a-date', t)).toBeNull();
  });
});
