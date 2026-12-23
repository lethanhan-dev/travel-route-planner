import { describe, expect, it } from 'vitest';
import {
  ClusteringAlgorithm,
  SAMPLE_TRIP_TEMPLATES,
  type Cluster,
  type SharedTrip,
  type Spot,
  type Trip,
} from '@travel-planner/shared';
import {
  localizeBaseName,
  localizeCluster,
  localizeClusterName,
  localizeSharedTrip,
  localizeSpot,
  localizeSpotName,
  localizeSpotNotes,
  localizeTrip,
  localizeTripDescription,
  localizeTripTitle,
} from './localizeContent';

function templateOf(id: string) {
  const template = SAMPLE_TRIP_TEMPLATES.find((item) => item.id === id);
  if (!template) {
    throw new Error(`missing template ${id}`);
  }
  return template;
}

function firstSpotOf(id: string) {
  const spot = templateOf(id).spots[0];
  if (!spot) {
    throw new Error(`missing first spot for ${id}`);
  }
  return spot;
}

describe('localizeTripTitle', () => {
  const saigon = templateOf('saigon');

  it('translates exact sample titles bidirectionally', () => {
    expect(localizeTripTitle(saigon.title, 'en')).toBe(saigon.titleEn);
    expect(localizeTripTitle(saigon.titleEn, 'vi')).toBe(saigon.title);
  });

  it('translates numbered duplicate titles with the parenthesized suffix intact', () => {
    expect(localizeTripTitle(`${saigon.title} (2)`, 'en')).toBe(`${saigon.titleEn} (2)`);
    expect(localizeTripTitle(`${saigon.titleEn} (2)`, 'vi')).toBe(`${saigon.title} (2)`);
    expect(localizeTripTitle(`${saigon.title} (12)`, 'en')).toBe(`${saigon.titleEn} (12)`);
  });

  it('leaves custom titles untouched in both locales', () => {
    expect(localizeTripTitle('My custom trip', 'en')).toBe('My custom trip');
    expect(localizeTripTitle('My custom trip', 'vi')).toBe('My custom trip');
    expect(localizeTripTitle('Chuyến đi tự tạo (2)', 'en')).toBe('Chuyến đi tự tạo (2)');
    expect(localizeTripTitle('Chuyến đi tự tạo (2)', 'vi')).toBe('Chuyến đi tự tạo (2)');
  });
});

describe('localizeTripDescription', () => {
  const dalat = templateOf('dalat');

  it('translates sample descriptions bidirectionally', () => {
    expect(localizeTripDescription(dalat.description, 'en')).toBe(dalat.descriptionEn);
    expect(localizeTripDescription(dalat.descriptionEn, 'vi')).toBe(dalat.description);
  });

  it('preserves null, undefined, and custom descriptions', () => {
    expect(localizeTripDescription(null, 'en')).toBeNull();
    expect(localizeTripDescription(undefined, 'vi')).toBeUndefined();
    expect(localizeTripDescription('Custom description', 'en')).toBe('Custom description');
    expect(localizeTripDescription('Mô tả riêng', 'vi')).toBe('Mô tả riêng');
  });
});

describe('localizeBaseName', () => {
  const hanoi = templateOf('hanoi');

  it('translates sample base names and the default GPS label bidirectionally', () => {
    expect(localizeBaseName(hanoi.baseName, 'en')).toBe(hanoi.baseNameEn);
    expect(localizeBaseName(hanoi.baseNameEn, 'vi')).toBe(hanoi.baseName);
    expect(localizeBaseName('Vị trí hiện tại', 'en')).toBe('Current location');
    expect(localizeBaseName('Current location', 'vi')).toBe('Vị trí hiện tại');
  });

  it('preserves null, undefined, and custom base names', () => {
    expect(localizeBaseName(null, 'en')).toBeNull();
    expect(localizeBaseName(undefined, 'vi')).toBeUndefined();
    expect(localizeBaseName('My hotel', 'en')).toBe('My hotel');
    expect(localizeBaseName('Khách sạn của tôi', 'vi')).toBe('Khách sạn của tôi');
  });
});

describe('localizeClusterName', () => {
  it('translates all sample clusters bidirectionally', () => {
    for (const template of SAMPLE_TRIP_TEMPLATES) {
      for (const cluster of template.clusters) {
        expect(localizeClusterName(cluster.name, 'en')).toBe(cluster.nameEn);
        expect(localizeClusterName(cluster.nameEn, 'vi')).toBe(cluster.name);
      }
    }
    expect(localizeClusterName('Trung tâm', 'en')).toBe('Downtown');
  });

  it('translates DBSCAN auto-generated names bidirectionally', () => {
    expect(localizeClusterName('Cụm 1', 'en')).toBe('Cluster 1');
    expect(localizeClusterName('Cụm 12', 'en')).toBe('Cluster 12');
    expect(localizeClusterName('Cluster 1', 'vi')).toBe('Cụm 1');
    expect(localizeClusterName('Cluster 12', 'vi')).toBe('Cụm 12');
    expect(localizeClusterName('Điểm lẻ', 'en')).toBe('Outliers');
    expect(localizeClusterName('Outliers', 'vi')).toBe('Điểm lẻ');
  });

  it('translates corridor auto-generated names bidirectionally for all directions', () => {
    const directions = [
      ['Bắc', 'North'],
      ['Đông Bắc', 'Northeast'],
      ['Đông', 'East'],
      ['Đông Nam', 'Southeast'],
      ['Nam', 'South'],
      ['Tây Nam', 'Southwest'],
      ['Tây', 'West'],
      ['Tây Bắc', 'Northwest'],
    ] as const;

    expect(localizeClusterName('Gần điểm xuất phát', 'en')).toBe('Near starting point');
    expect(localizeClusterName('Near starting point', 'vi')).toBe('Gần điểm xuất phát');

    for (const [vi, en] of directions) {
      expect(localizeClusterName(`Tuyến ${vi}`, 'en')).toBe(`${en} corridor`);
      expect(localizeClusterName(`Tuyến ${vi} 2`, 'en')).toBe(`${en} corridor 2`);
      expect(localizeClusterName(`${en} corridor`, 'vi')).toBe(`Tuyến ${vi}`);
      expect(localizeClusterName(`${en} corridor 2`, 'vi')).toBe(`Tuyến ${vi} 2`);
    }
  });

  it('leaves custom cluster names untouched in both locales', () => {
    expect(localizeClusterName('My Zone', 'en')).toBe('My Zone');
    expect(localizeClusterName('My Zone', 'vi')).toBe('My Zone');
    expect(localizeClusterName('Khu vực tự đặt', 'en')).toBe('Khu vực tự đặt');
    expect(localizeClusterName('Khu vực tự đặt', 'vi')).toBe('Khu vực tự đặt');
  });
});

describe('localizeSpotName and localizeSpotNotes', () => {
  it('translates all sample spots and notes bidirectionally', () => {
    for (const template of SAMPLE_TRIP_TEMPLATES) {
      for (const spot of template.spots) {
        expect(localizeSpotName(spot.name, 'en')).toBe(spot.nameEn);
        expect(localizeSpotName(spot.nameEn, 'vi')).toBe(spot.name);
        expect(localizeSpotNotes(spot.notes, 'en')).toBe(spot.notesEn);
        expect(localizeSpotNotes(spot.notesEn, 'vi')).toBe(spot.notes);
      }
    }
  });

  it('leaves custom spot text untouched and preserves nullish notes', () => {
    expect(localizeSpotName('My cafe', 'en')).toBe('My cafe');
    expect(localizeSpotName('Quán của tôi', 'vi')).toBe('Quán của tôi');
    expect(localizeSpotNotes('Bring water', 'en')).toBe('Bring water');
    expect(localizeSpotNotes('Mang theo nước', 'vi')).toBe('Mang theo nước');
    expect(localizeSpotNotes(null, 'en')).toBeNull();
    expect(localizeSpotNotes(undefined, 'vi')).toBeUndefined();
  });
});

describe('localizeSpot and localizeCluster', () => {
  it('returns localized copies without mutating input', () => {
    const saigon = templateOf('saigon');
    const sampleSpot = firstSpotOf('saigon');
    const spot: Spot = {
      id: 'spot-1',
      tripId: 'trip-1',
      name: sampleSpot.name,
      lat: sampleSpot.lat,
      lng: sampleSpot.lng,
      category: sampleSpot.category,
      notes: sampleSpot.notes,
      openingHours: sampleSpot.openingHours,
      sortOrder: 0,
    };
    const spotSnapshot = { ...spot };
    const localizedSpot = localizeSpot(spot, 'en');
    expect(localizedSpot).not.toBe(spot);
    expect(localizedSpot.name).toBe(sampleSpot.nameEn);
    expect(localizedSpot.notes).toBe(sampleSpot.notesEn);
    expect(spot).toEqual(spotSnapshot);

    const cluster: Cluster = {
      key: 'cluster-1',
      name: saigon.clusters[0]?.name ?? '',
      spotIds: ['spot-1'],
      centroid: { lat: 10.77, lng: 106.69 },
    };
    const clusterSnapshot = structuredClone(cluster);
    const localizedCluster = localizeCluster(cluster, 'en');
    expect(localizedCluster).not.toBe(cluster);
    expect(localizedCluster.name).toBe(saigon.clusters[0]?.nameEn);
    expect(cluster).toEqual(clusterSnapshot);
  });
});

describe('localizeTrip and localizeSharedTrip', () => {
  const saigon = templateOf('saigon');
  const sampleSpot = firstSpotOf('saigon');

  function buildTrip(): Trip {
    return {
      id: 'trip-1',
      userId: 'user-1',
      title: `${saigon.title} (2)`,
      description: saigon.description,
      baseName: saigon.baseName,
      baseLat: 10.7725,
      baseLng: 106.698,
      epsKm: saigon.epsKm,
      sectorDeg: 30,
      coreRadiusKm: 1.5,
      algorithm: ClusteringAlgorithm.DBSCAN,
      spots: [
        {
          id: 'spot-1',
          tripId: 'trip-1',
          name: sampleSpot.name,
          lat: sampleSpot.lat,
          lng: sampleSpot.lng,
          category: sampleSpot.category,
          notes: sampleSpot.notes,
          openingHours: sampleSpot.openingHours,
          sortOrder: 0,
        },
        {
          id: 'spot-2',
          tripId: 'trip-1',
          name: 'My hidden cafe',
          lat: 10.78,
          lng: 106.7,
          category: 'cafe',
          notes: 'My own note',
          sortOrder: 1,
        },
      ],
      clusterMeta: [
        { clusterKey: 'cluster-1', customName: saigon.clusters[0]?.name ?? '' },
        { clusterKey: 'cluster-2', customName: 'My Zone' },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
  }

  it('localizes trip fields without mutating input and roundtrips', () => {
    const trip = buildTrip();
    const snapshot = structuredClone(trip);
    const localized = localizeTrip(trip, 'en');

    expect(localized).not.toBe(trip);
    expect(trip).toEqual(snapshot);
    expect(localized.title).toBe(`${saigon.titleEn} (2)`);
    expect(localized.description).toBe(saigon.descriptionEn);
    expect(localized.baseName).toBe(saigon.baseNameEn);
    expect(localized.spots[0]?.name).toBe(sampleSpot.nameEn);
    expect(localized.spots[0]?.notes).toBe(sampleSpot.notesEn);
    expect(localized.spots[0]).not.toBe(trip.spots[0]);
    expect(localized.spots[1]?.name).toBe('My hidden cafe');
    expect(localized.spots[1]?.notes).toBe('My own note');
    expect(localized.clusterMeta[0]?.customName).toBe(saigon.clusters[0]?.nameEn);
    expect(localized.clusterMeta[1]?.customName).toBe('My Zone');
    expect(localized.clusterMeta[0]).not.toBe(trip.clusterMeta[0]);

    const roundtrip = localizeTrip(localized, 'vi');
    expect(roundtrip.title).toBe(trip.title);
    expect(roundtrip.description).toBe(trip.description);
    expect(roundtrip.baseName).toBe(trip.baseName);
    expect(roundtrip.spots[0]?.name).toBe(sampleSpot.name);
    expect(roundtrip.spots[0]?.notes).toBe(sampleSpot.notes);
  });

  it('localizes shared trip fields without mutating input', () => {
    const trip = buildTrip();
    const sharedTrip: SharedTrip = {
      shareToken: 'abc12345',
      sharedAt: '2026-01-01T00:00:00.000Z',
      ownerDisplayName: 'Owner',
      title: trip.title,
      description: trip.description ?? null,
      baseName: trip.baseName ?? null,
      baseLat: trip.baseLat ?? null,
      baseLng: trip.baseLng ?? null,
      startDate: null,
      epsKm: trip.epsKm,
      sectorDeg: trip.sectorDeg,
      coreRadiusKm: trip.coreRadiusKm,
      algorithm: trip.algorithm,
      spots: trip.spots.map((spot, index) => ({
        id: spot.id,
        tripId: spot.tripId,
        name: spot.name,
        lat: spot.lat,
        lng: spot.lng,
        category: spot.category,
        notes: spot.notes ?? null,
        openingHours: spot.openingHours ?? null,
        sortOrder: spot.sortOrder ?? index,
      })),
      clusterMeta: trip.clusterMeta,
      updatedAt: trip.updatedAt,
    };
    const snapshot = structuredClone(sharedTrip);
    const localized = localizeSharedTrip(sharedTrip, 'en');

    expect(localized).not.toBe(sharedTrip);
    expect(sharedTrip).toEqual(snapshot);
    expect(localized.title).toBe(`${saigon.titleEn} (2)`);
    expect(localized.description).toBe(saigon.descriptionEn);
    expect(localized.baseName).toBe(saigon.baseNameEn);
    expect(localized.spots[0]?.name).toBe(sampleSpot.nameEn);
    expect(localized.spots[0]?.notes).toBe(sampleSpot.notesEn);
    expect(localized.spots[0]).not.toBe(sharedTrip.spots[0]);
    expect(localized.spots[1]?.name).toBe('My hidden cafe');
    expect(localized.spots[1]?.notes).toBe('My own note');
    expect(localized.clusterMeta[0]?.customName).toBe(saigon.clusters[0]?.nameEn);
    expect(localized.clusterMeta[1]?.customName).toBe('My Zone');
    expect(localized.clusterMeta[0]).not.toBe(sharedTrip.clusterMeta[0]);
  });
});
