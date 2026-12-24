import { describe, expect, it } from 'vitest';
import {
  CORE_CLUSTER_KEY,
  OUTLIER_CLUSTER_KEY,
  UNSCHEDULED_DAY_KEY,
  type Cluster,
} from '@travel-planner/shared';
import {
  BASE_COLOR,
  CLUSTER_PALETTE,
  CORE_COLOR,
  DAY_PALETTE,
  OUTLIER_COLOR,
  baseTone,
  categoryColor,
  clusterBadgeLabel,
  clusterIndexForKey,
  colorForKey,
  dayColorForNumber,
  dayToneForNumber,
  styleClusters,
  styleForClusterKey,
  toneForKey,
  withAlpha,
} from './clusterColors';

function cluster(key: string): Cluster {
  return { key, name: key, spotIds: ['a'], centroid: null };
}

describe('cluster palette', () => {
  it('exposes the deterministic palette in the documented order', () => {
    expect(CLUSTER_PALETTE).toEqual(['#0D9488', '#EA580C', '#4F46E5', '#0284C7', '#DB2777']);
    expect(OUTLIER_COLOR).toBe('#64748B');
    expect(BASE_COLOR).toBe('#7C3AED');
  });

  it('assigns colours by cluster key, not by position', () => {
    expect(colorForKey('cluster-1')).toBe('#0D9488');
    expect(colorForKey('cluster-2')).toBe('#EA580C');
    expect(colorForKey('cluster-3')).toBe('#4F46E5');
    expect(colorForKey('cluster-4')).toBe('#0284C7');
    expect(colorForKey('cluster-5')).toBe('#DB2777');
  });

  it('wraps the palette for large cluster indexes', () => {
    expect(colorForKey('cluster-6')).toBe('#0D9488');
    expect(colorForKey('cluster-7')).toBe('#EA580C');
  });

  it('gives outliers and unknown keys the neutral slate', () => {
    expect(colorForKey(OUTLIER_CLUSTER_KEY)).toBe(OUTLIER_COLOR);
    expect(colorForKey('custom-key')).toBe(OUTLIER_COLOR);
  });

  it('maps cluster keys to ordinal indexes', () => {
    expect(clusterIndexForKey(CORE_CLUSTER_KEY)).toBe(0);
    expect(clusterIndexForKey('cluster-9')).toBe(9);
    expect(clusterIndexForKey('cluster-abc')).toBeNull();
    expect(clusterIndexForKey(OUTLIER_CLUSTER_KEY)).toBeNull();
  });

  it('renders badge labels from the key and falls back to the position', () => {
    expect(clusterBadgeLabel('cluster-3', 1)).toBe('3');
    expect(clusterBadgeLabel(CORE_CLUSTER_KEY, 1)).toBe('★');
    expect(clusterBadgeLabel(OUTLIER_CLUSTER_KEY, 4)).toBe('?');
  });

  it('gives the corridor core cluster its own violet tone', () => {
    expect(CORE_COLOR).toBe('#6D28D9');
    expect(colorForKey(CORE_CLUSTER_KEY)).toBe(CORE_COLOR);
    expect(colorForKey(CORE_CLUSTER_KEY)).not.toBe(colorForKey('cluster-1'));
    expect(toneForKey(CORE_CLUSTER_KEY).color).toBe(CORE_COLOR);
  });

  it('produces rgba() strings for the soft tone', () => {
    expect(withAlpha('#0D9488', 0.12)).toBe('rgba(13, 148, 136, 0.12)');
    expect(withAlpha('#fff', 1)).toBe('rgba(255, 255, 255, 1)');
    expect(withAlpha('#0D9488', 4)).toBe('rgba(13, 148, 136, 1)');
  });

  it('keeps tone colours stable across calls', () => {
    const first = toneForKey('cluster-2');
    const second = toneForKey('cluster-2');
    expect(first).toEqual(second);
    expect(first.color).toBe('#EA580C');
    expect(first.soft).toBe('rgba(234, 88, 12, 0.12)');
  });

  it('reserves purple for the base tone', () => {
    expect(baseTone().color).toBe(BASE_COLOR);
  });

  it('styles a cluster list in order, keeping badges numeric', () => {
    const styles = styleClusters([cluster('cluster-1'), cluster('cluster-2'), cluster('outliers')]);
    expect(styles.map((style) => style.color)).toEqual([
      '#0D9488',
      '#EA580C',
      OUTLIER_COLOR,
    ]);
    expect(styles.map((style) => style.badge)).toEqual(['1', '2', '?']);
  });

  it('reproduces the same style regardless of list order', () => {
    const forward = styleClusters([cluster('cluster-2'), cluster('cluster-4')]);
    const reversed = styleClusters([cluster('cluster-4'), cluster('cluster-2')]);
    expect(forward.find((style) => style.key === 'cluster-2')?.color).toBe(
      reversed.find((style) => style.key === 'cluster-2')?.color,
    );
  });

  it('falls back to the outlier tone for missing cluster keys', () => {
    expect(styleForClusterKey(null, []).color).toBe(OUTLIER_COLOR);
    expect(styleForClusterKey('cluster-1', []).color).toBe('#0D9488');
  });

  it('exposes per-category dot colours', () => {
    expect(categoryColor('food')).toBe('#EA580C');
    expect(categoryColor('lodging')).toBe(BASE_COLOR);
    expect(categoryColor('nope')).toBe(OUTLIER_COLOR);
  });

  it('assigns stable palette colours for day cluster keys and slate for unscheduled', () => {
    expect(colorForKey('day-1')).toBe('#0D9488');
    expect(colorForKey('day-2')).toBe('#EA580C');
    expect(colorForKey('day-3')).toBe('#4F46E5');
    expect(colorForKey(UNSCHEDULED_DAY_KEY)).toBe(OUTLIER_COLOR);
    expect(clusterIndexForKey('day-2')).toBe(2);
    expect(clusterIndexForKey(UNSCHEDULED_DAY_KEY)).toBeNull();
    expect(styleForClusterKey(UNSCHEDULED_DAY_KEY, []).badge).toBe('?');
    const reversed = styleClusters([cluster('day-2'), cluster('day-1')]);
    expect(reversed.find((style) => style.key === 'day-1')?.color).toBe('#0D9488');
    expect(reversed.find((style) => style.key === 'day-2')?.color).toBe('#EA580C');
  });

  it('exposes ten distinct day colours and wraps after day 10', () => {
    expect(DAY_PALETTE).toHaveLength(10);
    const dayColors = Array.from({ length: 10 }, (_, index) => colorForKey(`day-${index + 1}`));
    expect(dayColors).toEqual(Array.from(DAY_PALETTE));
    expect(new Set(dayColors).size).toBe(10);
    expect(colorForKey('day-11')).toBe('#0D9488');
    expect(colorForKey('day-12')).toBe('#EA580C');
  });

  it('maps day numbers to colours and tones with safe fallbacks', () => {
    expect(dayColorForNumber(1)).toBe('#0D9488');
    expect(dayColorForNumber(10)).toBe('#0891B2');
    expect(dayColorForNumber(11)).toBe('#0D9488');
    expect(dayColorForNumber(0)).toBe('#0D9488');
    expect(dayColorForNumber(-3)).toBe('#0D9488');
    expect(dayColorForNumber(Number.NaN)).toBe('#0D9488');
    expect(dayColorForNumber(Number.POSITIVE_INFINITY)).toBe('#0D9488');

    expect(dayToneForNumber(3)).toEqual({
      color: '#4F46E5',
      soft: 'rgba(79, 70, 229, 0.12)',
      text: '#4F46E5',
    });
  });
});
