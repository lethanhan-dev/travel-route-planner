import { describe, expect, it } from 'vitest';
import type { Cluster, GeoPoint, Spot } from '@travel-planner/shared';
import { clusterFocusPoints, computeClusterFocusPadding } from './mapFocus';

function spot(id: string, lat: number, lng: number): Spot {
  return { id, tripId: 'trip', name: id, lat, lng, category: 'other', sortOrder: 0 };
}

function cluster(key: string, centroid: GeoPoint | null): Cluster {
  return { key, name: key, spotIds: [], centroid };
}

describe('computeClusterFocusPadding (desktop)', () => {
  it('uses the desired top/bottom padding at a standard height', () => {
    expect(computeClusterFocusPadding(800, false, false)).toEqual({
      paddingTopLeft: [40, 96],
      paddingBottomRight: [40, 48],
    });
  });

  it('clamps padding to a fraction of a short height', () => {
    expect(computeClusterFocusPadding(200, false, false)).toEqual({
      paddingTopLeft: [40, 50],
      paddingBottomRight: [40, 40],
    });
  });

  it('falls back to zero vertical padding for a zero height', () => {
    expect(computeClusterFocusPadding(0, false, false)).toEqual({
      paddingTopLeft: [40, 0],
      paddingBottomRight: [40, 0],
    });
  });
});

describe('computeClusterFocusPadding (mobile)', () => {
  it('reserves the taller bottom inset while the sheet is open', () => {
    expect(computeClusterFocusPadding(740, true, true)).toEqual({
      paddingTopLeft: [24, 96],
      paddingBottomRight: [24, 290],
    });
  });

  it('clamps both insets for a mid-size map while the sheet is open', () => {
    expect(computeClusterFocusPadding(500, true, true)).toEqual({
      paddingTopLeft: [24, 96],
      paddingBottomRight: [24, 240],
    });
  });

  it('clamps the top inset on very short maps while the sheet is open', () => {
    expect(computeClusterFocusPadding(240, true, true)).toEqual({
      paddingTopLeft: [24, 52],
      paddingBottomRight: [24, 115],
    });
  });

  it('uses the smaller bottom inset while the sheet is closed', () => {
    expect(computeClusterFocusPadding(740, true, false)).toEqual({
      paddingTopLeft: [24, 96],
      paddingBottomRight: [24, 176],
    });
  });

  it('reserves the extra day bar inset while the sheet is closed', () => {
    expect(computeClusterFocusPadding(740, true, false, true)).toEqual({
      paddingTopLeft: [24, 96],
      paddingBottomRight: [24, 224],
    });
  });

  it('reserves the extra day bar inset while the sheet is open', () => {
    expect(computeClusterFocusPadding(740, true, true, true)).toEqual({
      paddingTopLeft: [24, 96],
      paddingBottomRight: [24, 310],
    });
  });

  it('falls back to zero vertical padding for a zero height', () => {
    expect(computeClusterFocusPadding(0, true, true)).toEqual({
      paddingTopLeft: [24, 0],
      paddingBottomRight: [24, 0],
    });
  });

  it('keeps the total vertical padding below the map height for positive heights', () => {
    for (const mapHeight of [740, 500, 240, 200, 320]) {
      for (const sheetOpen of [true, false]) {
        for (const hasDayBar of [true, false]) {
          const padding = computeClusterFocusPadding(mapHeight, true, sheetOpen, hasDayBar);
          expect(padding.paddingTopLeft[1] + padding.paddingBottomRight[1]).toBeLessThan(mapHeight);
        }
      }
    }
  });
});

describe('clusterFocusPoints', () => {
  it('returns ordered spot coordinates when spots exist', () => {
    const points = clusterFocusPoints(cluster('c1', null), [
      spot('a', 10, 20),
      spot('b', 12, 24),
      spot('c', 14, 28),
    ]);
    expect(points).toEqual([
      [10, 20],
      [12, 24],
      [14, 28],
    ]);
  });

  it('returns a single spot coordinate', () => {
    expect(clusterFocusPoints(cluster('c1', null), [spot('a', 10, 20)])).toEqual([[10, 20]]);
  });

  it('falls back to the cluster centroid when there are no ordered spots', () => {
    expect(
      clusterFocusPoints(cluster('c1', { lat: 15, lng: 30 }), []),
    ).toEqual([[15, 30]]);
  });

  it('returns an empty list without spots or a centroid', () => {
    expect(clusterFocusPoints(cluster('c1', null), [])).toEqual([]);
  });
});
