import { describe, expect, it } from 'vitest';
import {
  computeDragShift,
  computeRailY,
  reorderArray,
  type ReorderItemMetric,
} from './usePointerReorder';

describe('reorderArray', () => {
  const items = ['a', 'b', 'c', 'd'];

  it('moves an item up', () => {
    expect(reorderArray(items, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('moves an item down', () => {
    expect(reorderArray(items, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('returns the same order for the same index', () => {
    expect(reorderArray(items, 1, 1)).toEqual(items);
  });

  it('handles out-of-bounds indices without throwing', () => {
    expect(reorderArray(items, -1, 2)).toEqual(items);
    expect(reorderArray(items, 0, 99)).toEqual(items);
    expect(reorderArray(items, 99, 0)).toEqual(items);
  });

  it('does not mutate the source array', () => {
    const source = ['a', 'b', 'c'];
    reorderArray(source, 0, 2);
    expect(source).toEqual(['a', 'b', 'c']);
  });

  it('handles single and empty arrays', () => {
    expect(reorderArray(['only'], 0, 0)).toEqual(['only']);
    expect(reorderArray([], 0, 0)).toEqual([]);
  });
});

describe('computeDragShift', () => {
  it('shifts items below the dragged row up when dragging down', () => {
    expect(computeDragShift(2, 1, 3, 40)).toBe(-40);
    expect(computeDragShift(3, 1, 3, 40)).toBe(-40);
  });

  it('leaves items above the dragged row untouched when dragging down', () => {
    expect(computeDragShift(0, 1, 3, 40)).toBe(0);
  });

  it('shifts items above the dragged row down when dragging up', () => {
    expect(computeDragShift(1, 3, 1, 40)).toBe(40);
    expect(computeDragShift(2, 3, 1, 40)).toBe(40);
  });

  it('leaves items below the dragged row untouched when dragging up', () => {
    expect(computeDragShift(4, 3, 1, 40)).toBe(0);
  });

  it('never shifts the dragged item itself', () => {
    expect(computeDragShift(1, 1, 3, 40)).toBe(0);
    expect(computeDragShift(3, 3, 1, 40)).toBe(0);
  });

  it('leaves out-of-range items untouched', () => {
    expect(computeDragShift(5, 1, 3, 40)).toBe(0);
    expect(computeDragShift(99, 1, 3, 40)).toBe(0);
    expect(computeDragShift(-1, 1, 3, 40)).toBe(0);
  });

  it('returns 0 when dragging/over indices are null or equal', () => {
    expect(computeDragShift(2, null, 3, 40)).toBe(0);
    expect(computeDragShift(2, 1, null, 40)).toBe(0);
    expect(computeDragShift(2, 3, 3, 40)).toBe(0);
  });

  it('returns 0 when shiftPx is not positive', () => {
    expect(computeDragShift(2, 1, 3, 0)).toBe(0);
    expect(computeDragShift(2, 1, 3, -40)).toBe(0);
  });
});

describe('computeRailY', () => {
  const metrics: ReorderItemMetric[] = [
    { top: 0, height: 50 },
    { top: 60, height: 50 },
    { top: 120, height: 50 },
    { top: 180, height: 50 },
  ];

  it('returns the top of the target when dragging up to the first item', () => {
    expect(computeRailY(metrics, 2, 0)).toBe(0);
  });

  it('centers between neighbours when dragging up to the middle', () => {
    expect(computeRailY(metrics, 3, 1)).toBe(55);
  });

  it('centers between neighbours when dragging down to the middle', () => {
    expect(computeRailY(metrics, 0, 2)).toBe(175);
  });

  it('returns the bottom of the target when dragging down to the last item', () => {
    expect(computeRailY(metrics, 0, 3)).toBe(230);
  });

  it('returns null for equal dragging/over indices', () => {
    expect(computeRailY(metrics, 1, 1)).toBeNull();
  });

  it('returns null for null dragging or over indices', () => {
    expect(computeRailY(metrics, null, 2)).toBeNull();
    expect(computeRailY(metrics, 1, null)).toBeNull();
    expect(computeRailY(metrics, null, null)).toBeNull();
  });

  it('returns null for empty metrics', () => {
    expect(computeRailY([], 1, 2)).toBeNull();
  });

  it('returns null when the target index is out of range', () => {
    expect(computeRailY(metrics, 0, 99)).toBeNull();
  });
});
