import { describe, expect, it } from 'vitest';
import {
  applyManualOverrides,
  clusterByCorridor,
  clusterDbscan,
  clusterSpots,
  compassDirectionLabel,
  defaultClusterName,
  normalizeEpsKm,
  resolveClusterNames,
} from '../clustering.js';
import type { Spot } from '../types.js';

const BASE = { lat: 11.9404, lng: 108.4583 };

function spot(id: string, lat: number, lng: number, extra: Partial<Spot> = {}): Spot {
  return {
    id,
    tripId: 'trip-1',
    name: id,
    lat,
    lng,
    category: 'landmark',
    sortOrder: 0,
    ...extra,
  };
}

describe('clustering', () => {
  it('returns no clusters for an empty list', () => {
    expect(clusterDbscan([], 2.5)).toEqual([]);
    expect(clusterByCorridor([], BASE)).toEqual([]);
  });

  it('keeps a single spot in the outliers bucket', () => {
    const clusters = clusterDbscan([spot('a', 11.94, 108.44)], 2.5);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.key).toBe('outliers');
    expect(clusters[0]?.name).toBe('Điểm lẻ');
    expect(clusters[0]?.spotIds).toEqual(['a']);
  });

  it('groups dense points into cluster-1 and keeps far points as outliers', () => {
    const clusters = clusterDbscan(
      [
        spot('a', 11.9404, 108.4583),
        spot('b', 11.9414, 108.4593),
        spot('c', 11.9999, 108.62),
      ],
      2.5,
    );
    const dense = clusters.find((cluster) => cluster.key === 'cluster-1');
    expect(dense?.spotIds.sort()).toEqual(['a', 'b']);
    expect(clusters.find((cluster) => cluster.key === 'outliers')?.spotIds).toEqual(['c']);
  });

  it('never drops duplicate-coordinate spots', () => {
    const clusters = clusterDbscan(
      [spot('a', 11.94, 108.44), spot('b', 11.94, 108.44)],
      2.5,
    );
    const ids = clusters.flatMap((cluster) => cluster.spotIds).sort();
    expect(ids).toEqual(['a', 'b']);
  });

  it('clamps eps into the supported band', () => {
    expect(normalizeEpsKm(0.1)).toBe(0.5);
    expect(normalizeEpsKm(99)).toBe(10);
    expect(normalizeEpsKm(undefined)).toBe(2.5);
  });

  it('puts base-adjacent spots into the core corridor cluster', () => {
    const clusters = clusterByCorridor(
      [
        spot('core1', 11.9409, 108.459),
        spot('north', 12.0172, 108.4583),
        spot('south', 11.8636, 108.4583),
      ],
      BASE,
      30,
      1.5,
    );
    expect(clusters[0]?.key).toBe('core');
    expect(clusters[0]?.name).toBe('Gần điểm xuất phát');
    expect(clusters[0]?.spotIds).toEqual(['core1']);
    expect(clusters.length).toBeGreaterThanOrEqual(3);
  });

  it('names corridor buckets by compass direction', () => {
    const clusters = clusterByCorridor(
      [spot('north', 12.0172, 108.4583), spot('south', 11.8636, 108.4583)],
      BASE,
      30,
      1.5,
    );
    const names = clusters.map((cluster) => cluster.name);
    expect(names).toContain('Tuyến Bắc');
    expect(names).toContain('Tuyến Nam');
    expect(clusters.every((cluster) => /^cluster-\d+$/.test(cluster.key))).toBe(true);
  });

  it('maps bearings onto the 8 Vietnamese compass directions', () => {
    expect(compassDirectionLabel(0)).toBe('Bắc');
    expect(compassDirectionLabel(359)).toBe('Bắc');
    expect(compassDirectionLabel(45)).toBe('Đông Bắc');
    expect(compassDirectionLabel(90)).toBe('Đông');
    expect(compassDirectionLabel(135)).toBe('Đông Nam');
    expect(compassDirectionLabel(180)).toBe('Nam');
    expect(compassDirectionLabel(225)).toBe('Tây Nam');
    expect(compassDirectionLabel(270)).toBe('Tây');
    expect(compassDirectionLabel(315)).toBe('Tây Bắc');
  });

  it('respects manual cluster overrides on top of auto clusters', () => {
    const spots = [
      spot('a', 11.9404, 108.4583),
      spot('b', 11.9414, 108.4593),
      spot('c', 11.9999, 108.62, { manualClusterId: 'custom-sunrise' }),
    ];
    const auto = clusterDbscan(spots, 2.5);
    const merged = applyManualOverrides(spots, auto);
    const custom = merged.find((cluster) => cluster.key === 'custom-sunrise');
    expect(custom?.spotIds).toEqual(['c']);
    expect(merged.flatMap((cluster) => cluster.spotIds).sort()).toEqual(['a', 'b', 'c']);
  });

  it('resolves custom cluster names from ClusterMeta', () => {
    const clusters = clusterDbscan(
      [spot('a', 11.9404, 108.4583), spot('b', 11.9414, 108.4593)],
      2.5,
    );
    const named = resolveClusterNames(clusters, [
      { clusterKey: 'cluster-1', customName: 'Trung tâm' },
    ]);
    expect(named[0]?.name).toBe('Trung tâm');
  });

  it('runs the full pipeline deterministically', () => {
    const spots = [
      spot('a', 11.9404, 108.4583),
      spot('b', 11.9414, 108.4593),
      spot('c', 11.975, 108.5),
    ];
    const first = clusterSpots(spots, BASE, { epsKm: 2.5 });
    const second = clusterSpots(spots, BASE, { epsKm: 2.5 });
    expect(first).toEqual(second);
    expect(first.flatMap((cluster) => cluster.spotIds).sort()).toEqual(['a', 'b', 'c']);
  });

  it('produces deterministic fallback names', () => {
    expect(defaultClusterName('cluster-3')).toBe('Cụm 3');
    expect(defaultClusterName('outliers')).toBe('Điểm lẻ');
    expect(defaultClusterName('core')).toBe('Gần điểm xuất phát');
    expect(defaultClusterName('custom')).toBe('custom');
  });
});
