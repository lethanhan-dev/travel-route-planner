import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const hookState = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0 }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const useMockState = <T,>(
    initial: T | (() => T),
  ): [T, (next: T | ((prev: T) => T)) => void] => {
    const index = hookState.cursor++;
    if (!(index in hookState.states)) {
      hookState.states[index] =
        typeof initial === 'function' ? (initial as () => T)() : initial;
    }
    const setState = (next: T | ((prev: T) => T)): void => {
      const current = hookState.states[index] as T;
      hookState.states[index] =
        typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
    };
    return [hookState.states[index] as T, setState];
  };
  return {
    ...actual,
    useState: useMockState as typeof actual.useState,
    useEffect: (() => undefined) as typeof actual.useEffect,
  };
});

interface TestElement {
  type: unknown;
  props: {
    children?: ReactNode;
    onClick?: () => void;
    className?: string;
    title?: string;
    style?: Record<string, string | number | undefined>;
    disabled?: boolean;
    'aria-label'?: string;
    'aria-pressed'?: boolean;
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

function collectElements(node: unknown, type: string): TestElement[] {
  const elements: TestElement[] = [];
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
    if (current.type === type) {
      elements.push(current);
    }
    walk(current.props.children);
  };
  walk(node);
  return elements;
}

function collectButtons(node: unknown): TestElement[] {
  return collectElements(node, 'button');
}

function labelOf(button: TestElement): string {
  const { children } = button.props;
  if (Array.isArray(children)) {
    return textOf((children as unknown[])[0]);
  }
  return textOf(children);
}

function countOf(button: TestElement): string | null {
  const { children } = button.props;
  if (!Array.isArray(children)) {
    return null;
  }
  const badge = (children as unknown[]).find(
    (child) => isElementLike(child) && child.type === 'span',
  );
  return badge ? textOf(badge) : null;
}

function findButton(buttons: TestElement[], label: string): TestElement {
  const found = buttons.find((button) => labelOf(button) === label);
  if (!found) {
    throw new Error(`Missing button: ${label}`);
  }
  return found;
}

function renderBar(props: DayFilterBarProps): ReactElement | null {
  hookState.cursor = 0;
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
  beforeEach(() => {
    hookState.states = [];
    hookState.cursor = 0;
  });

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
    const buttons = collectButtons(tree);
    const labels = buttons.map((button) => labelOf(button));
    expect(labels).toEqual([
      'Tất cả',
      'Ngày 1 · T7 20/12',
      'Ngày 2 · CN 21/12',
      'Chưa xếp',
    ]);
    const counts = buttons.map((button) => countOf(button));
    expect(counts).toEqual([null, null, null, '1']);
    const dayOne = findButton(buttons, 'Ngày 1 · T7 20/12');
    const dayTwo = findButton(buttons, 'Ngày 2 · CN 21/12');
    expect(textOf(dayOne)).toBe('Ngày 1 · T7 20/12');
    expect(textOf(dayTwo)).toBe('Ngày 2 · CN 21/12');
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

  it('marks empty days with dashed styling, no count badge, and a tooltip', () => {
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
    expect(empty?.props.title).toBe('Ngày trống (chưa có điểm)');
    expect(countOf(empty as TestElement)).toBeNull();

    const filled = buttons.find((button) => labelOf(button) === 'Ngày 1 · T7 20/12');
    expect(filled).toBeDefined();
    expect(filled?.props.className).not.toContain('border-dashed');
    expect(filled?.props.title).toBeUndefined();
    expect(countOf(filled as TestElement)).toBeNull();

    const unscheduled = buttons.find((button) => labelOf(button) === 'Chưa xếp');
    expect(unscheduled).toBeDefined();
    expect(countOf(unscheduled as TestElement)).toBe('4');
  });

  it('styles the active day with its palette colour and inactive days with a coloured dot', () => {
    const tree = renderBar({
      tripDays: TRIP_DAYS,
      startDate: '2025-12-20',
      value: 1,
      onChange: vi.fn(),
    });
    const buttons = collectButtons(tree);
    const activeDay = findButton(buttons, 'Ngày 1 · T7 20/12');
    expect(activeDay.props.style).toEqual({
      backgroundColor: '#0D9488',
      borderColor: '#0D9488',
    });
    expect(activeDay.props.className).toContain('text-white');
    expect(
      collectElements(activeDay, 'span').some(
        (span) => span.props.style?.backgroundColor === '#0D9488',
      ),
    ).toBe(false);

    const inactiveDay = findButton(buttons, 'Ngày 2 · CN 21/12');
    expect(inactiveDay.props.style).toBeUndefined();
    expect(inactiveDay.props.className).toContain('bg-white');
    const dots = collectElements(inactiveDay, 'span').filter(
      (span) => span.props.style?.backgroundColor === '#EA580C',
    );
    expect(dots).toHaveLength(1);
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
    findButton(buttons, 'Tất cả').props.onClick?.();
    expect(onChange).toHaveBeenLastCalledWith('all');

    findButton(buttons, 'Ngày 1 · T7 20/12').props.onClick?.();
    expect(onChange).toHaveBeenLastCalledWith(1);

    findButton(buttons, 'Chưa xếp').props.onClick?.();
    expect(onChange).toHaveBeenLastCalledWith('unscheduled');
  });

  it('omits delete buttons when onDeleteDay is not provided', () => {
    const tree = renderBar({
      tripDays: TRIP_DAYS,
      startDate: '2025-12-20',
      value: 'all',
      onChange: vi.fn(),
    });
    const buttons = collectButtons(tree);
    const deleteOne = buttons.filter(
      (button) =>
        button.props['aria-label'] === i18n.t('itinerary.deleteDayAria', { day: 1 }),
    );
    const deleteTwo = buttons.filter(
      (button) =>
        button.props['aria-label'] === i18n.t('itinerary.deleteDayAria', { day: 2 }),
    );
    expect(deleteOne).toHaveLength(0);
    expect(deleteTwo).toHaveLength(0);
    expect(buttons).toHaveLength(4);
  });

  it('deletes an empty day immediately without confirmation', () => {
    const onDeleteDay = vi.fn();
    const tree = renderBar({
      tripDays: TRIP_DAYS_WITH_EMPTY,
      startDate: '2025-12-20',
      value: 'all',
      onChange: vi.fn(),
      onDeleteDay,
    });
    const deleteButton = collectButtons(tree).find(
      (button) =>
        button.props['aria-label'] === i18n.t('itinerary.deleteDayAria', { day: 2 }),
    );
    expect(deleteButton).toBeDefined();
    deleteButton?.props.onClick?.();
    expect(onDeleteDay).toHaveBeenCalledWith(2);
  });

  it('asks for confirmation before deleting a non-empty day', () => {
    const onDeleteDay = vi.fn();
    const props = {
      tripDays: TRIP_DAYS,
      startDate: '2025-12-20',
      value: 'all' as const,
      onChange: vi.fn(),
      onDeleteDay,
    };
    let tree = renderBar(props);
    const deleteButton = collectButtons(tree).find(
      (button) =>
        button.props['aria-label'] === i18n.t('itinerary.deleteDayAria', { day: 1 }),
    );
    expect(deleteButton).toBeDefined();
    deleteButton?.props.onClick?.();
    expect(onDeleteDay).not.toHaveBeenCalled();

    tree = renderBar(props);
    expect(textOf(tree)).toContain(i18n.t('itinerary.deleteDayConfirmTitle', { day: 1 }));
    expect(textOf(tree)).toContain(i18n.t('itinerary.deleteDayConfirmBody', { count: 2 }));
    const confirmButton = findButton(
      collectButtons(tree),
      i18n.t('itinerary.deleteDayConfirm'),
    );
    confirmButton.props.onClick?.();
    expect(onDeleteDay).toHaveBeenCalledWith(1);
  });

  it('scrolls the desktop pill row when more than five days exist', () => {
    const sixDays: TripDaysSummary = {
      days: [1, 2, 3, 4, 5, 6],
      hasUnscheduled: false,
      countsByDay: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 },
      unscheduledCount: 0,
    };
    const tree = renderBar({
      tripDays: sixDays,
      startDate: null,
      value: 'all',
      onChange: vi.fn(),
      variant: 'desktop',
    });
    const containers = collectElements(tree, 'div');
    expect(
      containers.some((container) => {
        const className = container.props.className ?? '';
        return (
          className.includes('max-h-[76px]') && className.includes('overflow-y-auto')
        );
      }),
    ).toBe(true);

    const fiveDays: TripDaysSummary = { ...sixDays, days: [1, 2, 3, 4, 5] };
    const fiveTree = renderBar({
      tripDays: fiveDays,
      startDate: null,
      value: 'all',
      onChange: vi.fn(),
      variant: 'desktop',
    });
    expect(
      collectElements(fiveTree, 'div').some((container) =>
        (container.props.className ?? '').includes('max-h-[76px]'),
      ),
    ).toBe(false);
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

  it('returns null without a valid date', () => {
    expect(formatDepartureDateLabel(null, t)).toBeNull();
    expect(formatDepartureDateLabel('', t)).toBeNull();
    expect(formatDepartureDateLabel('not-a-date', t)).toBeNull();
  });
});
