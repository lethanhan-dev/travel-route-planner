import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpotCategory, type Cluster, type Spot } from '@travel-planner/shared';
import { i18n } from '../i18n';
import {
  DaySpotPickerModal,
  selectAllUnscheduledSpotIds,
  seedSelectedSpotIds,
  toggleGroupSpotIds,
  runDaySpotPickerSave,
  type DaySpotPickerModalProps,
} from './DaySpotPickerModal';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => i18n.t(key as never, options as never),
    }),
  };
});

function makeSpot(id: string, name: string): Spot {
  return {
    id,
    tripId: 'trip-1',
    name,
    lat: 10.77,
    lng: 106.7,
    category: SpotCategory.LANDMARK,
    sortOrder: 0,
  };
}

const GROUP_ONE_SPOTS = [
  makeSpot('s1', 'Chợ Bến Thành'),
  makeSpot('s2', 'Bưu điện Trung tâm'),
  makeSpot('s3', 'Hồ Con Rùa'),
  makeSpot('s4', 'Dinh Độc Lập'),
  makeSpot('s5', 'Nhà thờ Đức Bà'),
];

const GROUP_TWO_SPOTS = [
  makeSpot('s6', 'Landmark 81'),
  makeSpot('s7', 'Thảo Cầm Viên'),
  makeSpot('s8', 'Bến Bạch Đằng'),
  makeSpot('s9', 'Bảo tàng Chứng tích Chiến tranh'),
  makeSpot('s10', 'Chùa Vĩnh Nghiêm'),
  makeSpot('s11', 'Phố đi bộ Nguyễn Huệ'),
];

const GEO_CLUSTERS: Cluster[] = [
  {
    key: 'cluster-1',
    name: 'Quận 1',
    spotIds: GROUP_ONE_SPOTS.map((spot) => spot.id),
    centroid: { lat: 10.77, lng: 106.7 },
  },
  {
    key: 'cluster-2',
    name: 'Quận 2',
    spotIds: GROUP_TWO_SPOTS.map((spot) => spot.id),
    centroid: { lat: 10.78, lng: 106.72 },
  },
];

const ALL_SPOTS = [...GROUP_ONE_SPOTS, ...GROUP_TWO_SPOTS];
const SPOT_BY_ID = new Map(ALL_SPOTS.map((spot) => [spot.id, spot]));
const EFFECTIVE_DAYS = new Map<string, number | null>([
  ['s1', 2],
  ['s2', 2],
  ['s3', null],
  ['s4', null],
  ['s5', 1],
  ['s6', 2],
  ['s7', 2],
  ['s8', 2],
  ['s9', null],
  ['s10', null],
  ['s11', null],
]);

function makeProps(overrides: Partial<DaySpotPickerModalProps> = {}): DaySpotPickerModalProps {
  return {
    open: true,
    dayNumber: 2,
    startDate: '2026-12-21',
    geoClusters: GEO_CLUSTERS,
    spotById: SPOT_BY_ID,
    effectiveSpotDays: EFFECTIVE_DAYS,
    variant: 'desktop',
    onSave: vi.fn(async () => true),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('DaySpotPickerModal', () => {
  it('renders geo groups with selected/total counters and other-day indicator', () => {
    const html = renderToStaticMarkup(<DaySpotPickerModal {...makeProps()} />);

    expect(html).toContain('Chọn điểm cho Ngày 2');
    expect(html).toContain('(2/5)');
    expect(html).toContain('(3/6)');
    expect(html).toContain('Đang ở N1');
    expect(html).toContain('Chợ Bến Thành');
    expect(html).toContain('Đã chọn 5');
    expect(html).toContain('Lưu');
    expect(html).not.toContain('Lưu Ngày 2 (5)');
  });

  it('selects all remaining unscheduled spots', () => {
    const selected = seedSelectedSpotIds(SPOT_BY_ID, EFFECTIVE_DAYS, 2);
    expect(Array.from(selected).sort()).toEqual(['s1', 's2', 's6', 's7', 's8']);

    const afterSelectAll = selectAllUnscheduledSpotIds(selected, ALL_SPOTS, EFFECTIVE_DAYS);
    expect(Array.from(afterSelectAll).sort()).toEqual([
      's1',
      's10',
      's11',
      's2',
      's3',
      's4',
      's6',
      's7',
      's8',
      's9',
    ]);
    expect(afterSelectAll.has('s5')).toBe(false);
  });

  it('toggles a whole group in one action', () => {
    const selected = new Set(['s1']);
    const groupIds = GROUP_ONE_SPOTS.map((spot) => spot.id);
    const filled = toggleGroupSpotIds(selected, groupIds);
    expect(groupIds.every((id) => filled.has(id))).toBe(true);
    const cleared = toggleGroupSpotIds(filled, groupIds);
    expect(groupIds.some((id) => cleared.has(id))).toBe(false);
  });

  it('saves the selected spots and stays open when onSave returns false', async () => {
    const onSave = vi.fn(async () => false);
    const onClose = vi.fn();
    const setSaving = vi.fn();
    const saved = await runDaySpotPickerSave(onSave, 2, ['s1', 's2'], {
      setSaving,
      onClose,
    });

    expect(onSave).toHaveBeenCalledWith(2, ['s1', 's2']);
    expect(saved).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(setSaving.mock.calls).toEqual([[true], [false]]);

    onSave.mockResolvedValueOnce(true);
    onClose.mockReset();
    setSaving.mockReset();
    const savedAgain = await runDaySpotPickerSave(onSave, 2, ['s1'], {
      setSaving,
      onClose,
    });
    expect(savedAgain).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(setSaving.mock.calls).toEqual([[true], [false]]);
  });
});
