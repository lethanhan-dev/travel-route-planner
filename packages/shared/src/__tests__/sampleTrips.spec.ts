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
