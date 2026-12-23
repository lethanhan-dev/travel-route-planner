import { describe, expect, it } from 'vitest';
import { clusterDbscan } from '../clustering.js';
import { evaluateOpeningHours } from '../openingHours.js';
import {
  getSampleTripTemplate,
  recommendSampleTrip,
  SAMPLE_TRIP_TEMPLATE_IDS,
  SAMPLE_TRIP_TEMPLATES,
} from '../sampleTrips.js';
import { OUTLIER_CLUSTER_KEY, type Spot } from '../types.js';

describe('SAMPLE_TRIP_TEMPLATES', () => {
  it('defines 8 unique Vietnam destination templates with valid spots and opening hours', () => {
    expect(SAMPLE_TRIP_TEMPLATES).toHaveLength(8);
    expect(new Set(SAMPLE_TRIP_TEMPLATE_IDS).size).toBe(8);

    for (const template of SAMPLE_TRIP_TEMPLATES) {
      expect(getSampleTripTemplate(template.id)).toBe(template);
      expect(template.spots.length).toBeGreaterThanOrEqual(7);
      for (const spot of template.spots) {
        expect(spot.lat).toBeGreaterThan(8);
        expect(spot.lat).toBeLessThan(24);
        expect(spot.lng).toBeGreaterThan(102);
        expect(spot.lng).toBeLessThan(110);
        const evaluated = evaluateOpeningHours(spot.openingHours);
        expect(evaluated.display.length).toBeGreaterThan(0);
        expect(evaluated.status).not.toBe('unknown');
      }
    }
  });

  it('clusters all 8 templates deterministically via DBSCAN matching declared cluster keys with zero outliers', () => {
    for (const template of SAMPLE_TRIP_TEMPLATES) {
      const spots: Spot[] = template.spots.map((spot, index) => ({
        id: `${template.id}-${index + 1}`,
        tripId: `trip-${template.id}`,
        name: spot.name,
        lat: spot.lat,
        lng: spot.lng,
        category: spot.category,
        notes: spot.notes,
        openingHours: spot.openingHours,
        sortOrder: index,
      }));

      const clusters = clusterDbscan(spots, template.epsKm);
      const keys = clusters.map((cluster) => cluster.key);
      const expectedKeys = template.clusters.map((cluster) => cluster.key);

      expect(keys, `${template.id} cluster keys`).toEqual(expectedKeys);
      expect(keys, `${template.id} should have no outliers`).not.toContain(OUTLIER_CLUSTER_KEY);
      for (const cluster of clusters) {
        expect(cluster.spotIds.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('provides complete, ASCII-friendly English translations with no mapping collisions', () => {
    const vietnameseDiacritics = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

    for (const template of SAMPLE_TRIP_TEMPLATES) {
      expect(template.baseNameEn.trim().length, `${template.id} baseNameEn`).toBeGreaterThan(0);
      for (const field of [
        template.titleEn,
        template.cityEn,
        template.provinceEn,
        template.descriptionEn,
        template.baseNameEn,
      ]) {
        expect(field, `${template.id} EN field`).not.toMatch(vietnameseDiacritics);
      }
      for (const cluster of template.clusters) {
        expect(cluster.nameEn.trim().length, `${template.id} ${cluster.key} nameEn`).toBeGreaterThan(0);
        expect(cluster.nameEn, `${template.id} ${cluster.key} nameEn`).not.toMatch(vietnameseDiacritics);
      }
      for (const spot of template.spots) {
        expect(spot.nameEn.trim().length, `${template.id} ${spot.name} nameEn`).toBeGreaterThan(0);
        expect(spot.notesEn.trim().length, `${template.id} ${spot.name} notesEn`).toBeGreaterThan(0);
        expect(spot.nameEn, `${template.id} ${spot.name} nameEn`).not.toMatch(vietnameseDiacritics);
        expect(spot.notesEn, `${template.id} ${spot.name} notesEn`).not.toMatch(vietnameseDiacritics);
      }
    }

    const maps: Record<string, Map<string, string>> = {
      titles: new Map(),
      descriptions: new Map(),
      baseNames: new Map(),
      clusterNames: new Map(),
      spotNames: new Map(),
      spotNotes: new Map(),
    };
    const check = (category: keyof typeof maps, vi: string, en: string): void => {
      const map = maps[category];
      const existing = map.get(vi);
      if (existing !== undefined) {
        expect(existing, `${category} collision for "${vi}"`).toBe(en);
      } else {
        map.set(vi, en);
      }
    };
    for (const template of SAMPLE_TRIP_TEMPLATES) {
      check('titles', template.title, template.titleEn);
      check('descriptions', template.description, template.descriptionEn);
      check('baseNames', template.baseName, template.baseNameEn);
      for (const cluster of template.clusters) {
        check('clusterNames', cluster.name, cluster.nameEn);
      }
      for (const spot of template.spots) {
        check('spotNames', spot.name, spot.nameEn);
        check('spotNotes', spot.notes, spot.notesEn);
      }
    }
  });

  it('recommends the nearest destination template and flags local matches within 80 km', () => {
    const hcmc = recommendSampleTrip({ lat: 10.8411, lng: 106.8342 }); // Vinhomes Grand Park, Thu Duc
    expect(hcmc.template.id).toBe('saigon');
    expect(hcmc.isLocal).toBe(true);

    const hanoi = recommendSampleTrip({ lat: 21.0245, lng: 105.8412 });
    expect(hanoi.template.id).toBe('hanoi');
    expect(hanoi.isLocal).toBe(true);

    const farAway = recommendSampleTrip({ lat: 10.0452, lng: 105.7469 }); // Can Tho (~130 km from HCMC)
    expect(farAway.template.id).toBe('saigon');
    expect(farAway.isLocal).toBe(false);
    expect(farAway.distanceKm).toBeGreaterThan(80);
  });
});
