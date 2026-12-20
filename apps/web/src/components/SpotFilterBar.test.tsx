import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { SpotFilterBar, type SpotFilterBarProps } from './SpotFilterBar';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => i18n.t(key as never, options as never),
    }),
  };
});

interface TestElement {
  type: unknown;
  props: {
    children?: ReactNode;
    onClick?: () => void;
    className?: string;
    role?: string;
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

function collectButtons(node: unknown): TestElement[] {
  const buttons: TestElement[] = [];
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

function renderBar(props: SpotFilterBarProps): ReactElement | null {
  return SpotFilterBar(props);
}

function makeProps(overrides: Partial<SpotFilterBarProps> = {}): SpotFilterBarProps {
  return {
    totalSpots: 5,
    categoryFilter: 'all',
    visitedFilter: 'all',
    openNowOnly: false,
    hasActiveFilters: false,
    counts: {
      byCategory: { all: 5, checkin: 2, food: 1, cafe: 0, stay: 0, shopping: 0, other: 2 },
      pending: 3,
      visited: 2,
      openNow: 1,
    },
    onCategoryChange: vi.fn(),
    onVisitedChange: vi.fn(),
    onOpenNowChange: vi.fn(),
    onReset: vi.fn(),
    variant: 'desktop',
    ...overrides,
  };
}

function findButtonByText(buttons: TestElement[], needle: string): TestElement {
  const found = buttons.find((button) => textOf(button).includes(needle));
  if (!found) {
    throw new Error(`Missing button containing: ${needle}`);
  }
  return found;
}

describe('SpotFilterBar', () => {
  it('returns null when totalSpots is 0 and no filters are active', () => {
    const tree = renderBar(makeProps({ totalSpots: 0, hasActiveFilters: false }));
    expect(tree).toBeNull();
  });

  it('renders visible category pills and hides zero-count categories', () => {
    const tree = renderBar(makeProps());
    expect(tree).not.toBeNull();
    const labels = collectButtons(tree).map((button) => textOf(button));

    expect(labels.some((label) => label.includes('Tất cả'))).toBe(true);
    expect(labels.some((label) => label.includes('Check-in'))).toBe(true);
    expect(labels.some((label) => label.includes('Ăn uống'))).toBe(true);
    expect(labels.some((label) => label.includes('Khác'))).toBe(true);

    expect(labels.some((label) => label.includes('Cafe'))).toBe(false);
    expect(labels.some((label) => label.includes('Lưu trú'))).toBe(false);
    expect(labels.some((label) => label.includes('Mua sắm'))).toBe(false);
  });

  it('keeps the active category visible even when its count is zero', () => {
    const tree = renderBar(
      makeProps({
        categoryFilter: 'cafe',
        hasActiveFilters: true,
        counts: {
          byCategory: { all: 5, checkin: 2, food: 1, cafe: 0, stay: 0, shopping: 0, other: 2 },
          pending: 3,
          visited: 2,
          openNow: 1,
        },
      }),
    );
    const labels = collectButtons(tree).map((button) => textOf(button));
    expect(labels.some((label) => label.includes('Cafe'))).toBe(true);
  });

  it('clicking active pending or visited toggles back to all', () => {
    const onVisitedChange = vi.fn();

    const pendingTree = renderBar(
      makeProps({ visitedFilter: 'pending', hasActiveFilters: true, onVisitedChange }),
    );
    const pendingButton = findButtonByText(collectButtons(pendingTree), 'Chưa đi');
    pendingButton.props.onClick?.();
    expect(onVisitedChange).toHaveBeenCalledWith('all');

    const onVisitedChange2 = vi.fn();
    const visitedTree = renderBar(
      makeProps({ visitedFilter: 'visited', hasActiveFilters: true, onVisitedChange: onVisitedChange2 }),
    );
    const visitedButton = findButtonByText(collectButtons(visitedTree), 'Đã đi');
    visitedButton.props.onClick?.();
    expect(onVisitedChange2).toHaveBeenCalledWith('all');
  });

  it('clicking open now toggles boolean', () => {
    const onOpenNowChange = vi.fn();
    const tree = renderBar(makeProps({ openNowOnly: false, onOpenNowChange }));
    const openNowButton = findButtonByText(collectButtons(tree), 'Đang mở cửa');
    openNowButton.props.onClick?.();
    expect(onOpenNowChange).toHaveBeenCalledWith(true);

    const onOpenNowChange2 = vi.fn();
    const activeTree = renderBar(
      makeProps({ openNowOnly: true, hasActiveFilters: true, onOpenNowChange: onOpenNowChange2 }),
    );
    const activeOpenNow = findButtonByText(collectButtons(activeTree), 'Đang mở cửa');
    activeOpenNow.props.onClick?.();
    expect(onOpenNowChange2).toHaveBeenCalledWith(false);
  });

  it('shows clear filters only when hasActiveFilters is true and invokes onReset', () => {
    const onReset = vi.fn();
    const noFilterTree = renderBar(makeProps({ hasActiveFilters: false, onReset }));
    const noFilterLabels = collectButtons(noFilterTree).map((button) => textOf(button));
    expect(noFilterLabels.some((label) => label.includes('Xoá lọc'))).toBe(false);

    const activeTree = renderBar(makeProps({ hasActiveFilters: true, onReset }));
    const clearButton = findButtonByText(collectButtons(activeTree), 'Xoá lọc');
    clearButton.props.onClick?.();
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
