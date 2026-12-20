import { describe, expect, it } from 'vitest';
import { resolveLandingCtaMode } from './LandingPage';
import {
  LANDING_PREVIEW_CITY_IDS,
  getLandingPreviewTemplates,
  toggleSelectedCluster,
} from './LandingCityPreview';

describe('resolveLandingCtaMode', () => {
  it('returns app for an authenticated user regardless of guest trips', () => {
    expect(resolveLandingCtaMode('authenticated', 0)).toBe('app');
    expect(resolveLandingCtaMode('authenticated', 5)).toBe('app');
  });

  it('returns continue when there are dirty guest trips', () => {
    expect(resolveLandingCtaMode('guest', 1)).toBe('continue');
    expect(resolveLandingCtaMode('guest', 3)).toBe('continue');
  });

  it('returns guest when there are no dirty guest trips', () => {
    expect(resolveLandingCtaMode('guest', 0)).toBe('guest');
    expect(resolveLandingCtaMode('loading', 0)).toBe('guest');
    expect(resolveLandingCtaMode('anonymous', 0)).toBe('guest');
  });
});

describe('getLandingPreviewTemplates', () => {
  it('returns dalat, saigon and phuquoc in order', () => {
    const templates = getLandingPreviewTemplates();
    expect(templates.map((template) => template.id)).toEqual([...LANDING_PREVIEW_CITY_IDS]);
  });

  it('returns templates with non-empty clusters and spots', () => {
    for (const template of getLandingPreviewTemplates()) {
      expect(template.clusters.length).toBeGreaterThan(0);
      expect(template.spots.length).toBeGreaterThan(0);
    }
  });
});

describe('toggleSelectedCluster', () => {
  it('selects a cluster when none is selected', () => {
    expect(toggleSelectedCluster(null, 'cluster-1')).toBe('cluster-1');
  });

  it('clears the selection when toggling the same cluster', () => {
    expect(toggleSelectedCluster('cluster-1', 'cluster-1')).toBeNull();
  });

  it('switches to another cluster when toggling a different one', () => {
    expect(toggleSelectedCluster('cluster-1', 'cluster-2')).toBe('cluster-2');
  });
});
