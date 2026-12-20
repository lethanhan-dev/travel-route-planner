import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ClusteringAlgorithm,
  type Cluster,
  type RoutePlan,
  type SharedTrip,
  type Spot,
} from '@travel-planner/shared';
import { i18n, setAppLocale } from '../i18n';
import { SharedClusterCard, SharedTripPage, sharedTripToSpots } from './SharedTripPage';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => i18n.t(key as never, options as never),
      i18n,
    }),
  };
});

vi.mock('./SharedTripMap', () => ({
  SharedTripMap: () => null,
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    status: 'anonymous',
    client: {
      getSharedTrip: vi.fn(),
      cloneSharedTrip: vi.fn(),
      route: vi.fn(),
    },
  }),
}));

function installWindow(pathname: string): void {
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { pathname },
      matchMedia: (query: string) => ({
        matches: true,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  setAppLocale('vi');
});

const READ_ONLY_FORBIDDEN = [
  'lucide-pencil',
  'lucide-trash',
  'lucide-grip-vertical',
  'lucide-check',
  'type="checkbox"',
  'draggable="true"',
  'contenteditable',
];

function expectNoEditingControls(html: string): void {
  for (const token of READ_ONLY_FORBIDDEN) {
    expect(html).not.toContain(token);
  }
  expect(html).not.toContain(i18n.t('common.edit'));
  expect(html).not.toContain(i18n.t('common.delete'));
  expect(html).not.toContain(i18n.t('cluster.renameAria'));
  expect(html).not.toContain(i18n.t('cluster.toggleVisitedAria'));
  expect(html).not.toContain(i18n.t('cluster.dragHandleAria', { name: '' }));
}

describe('sharedTripToSpots', () => {
  it('maps shared spots into local memory-only spots and never carries visited', () => {
    const leakedSpot = {
      id: 's1',
      tripId: 'owner-trip',
      name: 'Chợ Bến Thành',
      lat: 10.7725,
      lng: 106.698,
      category: 'food',
      notes: 'Đi sáng sớm',
      openingHours: '24/7',
      sortOrder: 2,
      manualClusterId: null,
      visited: true,
    } as unknown as SharedTrip['spots'][number];

    const sharedTrip: SharedTrip = {
      shareToken: 'abc12345',
      sharedAt: '2026-12-20T00:00:00.000Z',
      ownerDisplayName: 'Owner',
      title: 'Sài Gòn 1 ngày',
      description: null,
      baseName: null,
      baseLat: null,
      baseLng: null,
      startDate: null,
      epsKm: 2.5,
      sectorDeg: 30,
      coreRadiusKm: 1.5,
      algorithm: ClusteringAlgorithm.DBSCAN,
      spots: [leakedSpot],
      clusterMeta: [],
      updatedAt: '2026-12-20T00:00:00.000Z',
    };

    const mapped = sharedTripToSpots(sharedTrip);
    expect(mapped).toHaveLength(1);
    expect(mapped[0]).not.toBe(leakedSpot);
    expect(mapped[0]?.tripId).toBe('shared');
    expect(mapped[0]?.visited).toBe(false);
    expect(mapped[0]?.name).toBe('Chợ Bến Thành');
    expect(mapped[0]?.sortOrder).toBe(2);
    expect((leakedSpot as unknown as { visited: boolean }).visited).toBe(true);
  });

  it('fills optional fields and defaults missing sortOrder', () => {
    const spot = {
      id: 's2',
      tripId: 'owner-trip',
      name: 'Hồ Con Rùa',
      lat: 10.7826,
      lng: 106.6958,
      category: 'other',
      sortOrder: undefined,
    } as unknown as SharedTrip['spots'][number];
    const sharedTrip = {
      shareToken: 'abc12345',
      sharedAt: '2026-12-20T00:00:00.000Z',
      ownerDisplayName: null,
      title: 'Trip',
      epsKm: 2.5,
      sectorDeg: 30,
      coreRadiusKm: 1.5,
      algorithm: ClusteringAlgorithm.DBSCAN,
      spots: [spot],
      clusterMeta: [],
      updatedAt: '2026-12-20T00:00:00.000Z',
    } as SharedTrip;

    const mapped = sharedTripToSpots(sharedTrip);
    expect(mapped[0]?.notes).toBeNull();
    expect(mapped[0]?.openingHours).toBeNull();
    expect(mapped[0]?.manualClusterId).toBeNull();
    expect(mapped[0]?.sortOrder).toBe(0);
  });
});

describe('SharedClusterCard (read-only)', () => {
  it('renders spots, hours, notes and a Google Maps link with zero editing controls', () => {
    const cluster: Cluster = {
      key: 'cluster-1',
      name: 'Quận 1',
      spotIds: ['s1', 's2'],
      centroid: { lat: 10.77, lng: 106.7 },
    };
    const spots: Spot[] = [
      {
        id: 's1',
        tripId: 'shared',
        name: 'Chợ Bến Thành',
        lat: 10.7725,
        lng: 106.698,
        category: 'food',
        notes: 'Nên đi buổi sáng',
        openingHours: '24/7',
        visited: true,
        sortOrder: 0,
      },
      {
        id: 's2',
        tripId: 'shared',
        name: 'Hồ Con Rùa',
        lat: 10.7826,
        lng: 106.6958,
        category: 'other',
        notes: null,
        openingHours: null,
        visited: true,
        sortOrder: 1,
      },
    ];
    const route: RoutePlan = {
      profile: 'driving',
      source: 'haversine',
      totalDistanceKm: 3.2,
      totalDurationMin: 8,
      geometry: [],
      steps: [],
    };

    const html = renderToStaticMarkup(
      <SharedClusterCard
        cluster={cluster}
        allClusters={[cluster]}
        ordered={spots}
        route={route}
        base={{ lat: 10.77, lng: 106.7 }}
        startDate="2026-12-20"
        schedule={{ startDate: '2026-12-20', dayNumber: 1, startTime: '08:30' }}
        meta={{
          clusterKey: 'cluster-1',
          customName: '',
          customOrder: [],
          dayNumber: 1,
          startTime: '08:30',
        }}
        variant="desktop"
      />,
    );

    expect(html).toContain('Quận 1');
    expect(html).toContain('Chợ Bến Thành');
    expect(html).toContain('Hồ Con Rùa');
    expect(html).toContain('Nên đi buổi sáng');
    expect(html).toContain('24/7');
    expect(html).toContain(i18n.t('share.openGoogleMaps'));
    expect(html).toContain('https://www.google.com/maps/dir/');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('08:30');
    expect(html).not.toContain('line-through');
    expectNoEditingControls(html);
  });
});

describe('SharedTripPage screens', () => {
  it('shows the not-found card for an invalid share token', () => {
    installWindow('/s/bad');
    const html = renderToStaticMarkup(<SharedTripPage />);

    expect(html).toContain(i18n.t('share.notFoundTitle'));
    expect(html).toContain(i18n.t('share.notFoundBody'));
    expect(html).toContain(i18n.t('share.openAppButton'));
    expect(html).toContain('lucide-link-2-off');
    expectNoEditingControls(html);
  });

  it('shows the loading state for a valid share token without edit controls', () => {
    installWindow('/s/abc12345');
    const html = renderToStaticMarkup(<SharedTripPage />);

    expect(html).toContain(i18n.t('share.loadingLabel'));
    expect(html).toContain('animate-spin');
    expectNoEditingControls(html);
  });
});
