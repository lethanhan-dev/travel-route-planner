import { describe, expect, it } from 'vitest';
import { SpotCategory, type Spot } from '@travel-planner/shared';
import { filterMasterSpots, normalizeVietnameseText } from './spotList';

function makeSpot(overrides: Partial<Spot> & { id: string }): Spot {
  return {
    tripId: 'trip-1',
    name: 'Địa điểm',
    lat: 11.94,
    lng: 108.44,
    category: SpotCategory.LANDMARK,
    sortOrder: 0,
    ...overrides,
  };
}

describe('normalizeVietnameseText', () => {
  it('lowercases and strips Vietnamese diacritics including đ', () => {
    expect(normalizeVietnameseText('Chợ Đà Lạt')).toBe('cho da lat');
  });

  it('collapses whitespace and trims', () => {
    expect(normalizeVietnameseText('  Hồ   Tuyền   Lâm  ')).toBe('ho tuyen lam');
  });

  it('leaves plain ASCII text unchanged apart from casing and whitespace', () => {
    expect(normalizeVietnameseText('  Cafe Tung  ')).toBe('cafe tung');
  });
});

describe('filterMasterSpots', () => {
  const spots: readonly Spot[] = [
    makeSpot({ id: 'market', name: 'Chợ Đà Lạt', visited: false, sortOrder: 2 }),
    makeSpot({ id: 'lake', name: 'Hồ Xuân Hương', visited: true, sortOrder: 1 }),
    makeSpot({ id: 'church', name: 'Nhà thờ Con Gà', notes: 'Cà phê ngon', visited: false, sortOrder: 3 }),
    makeSpot({ id: 'unset', name: 'Thác Prenn', sortOrder: 4 }),
  ];

  it('keeps every spot for the "all" status', () => {
    const result = filterMasterSpots(spots, { query: '', status: 'all' });
    expect(result.map((spot) => spot.id)).toEqual(['market', 'lake', 'church', 'unset']);
  });

  it('keeps only unvisited spots for the "pending" status', () => {
    const result = filterMasterSpots(spots, { query: '', status: 'pending' });
    expect(result.map((spot) => spot.id)).toEqual(['market', 'church', 'unset']);
  });

  it('keeps only visited spots for the "visited" status', () => {
    const result = filterMasterSpots(spots, { query: '', status: 'visited' });
    expect(result.map((spot) => spot.id)).toEqual(['lake']);
  });

  it('matches names without accents and without case sensitivity', () => {
    const result = filterMasterSpots(spots, { query: 'da lat', status: 'all' });
    expect(result.map((spot) => spot.id)).toEqual(['market']);
  });

  it('matches notes without accents and without case sensitivity', () => {
    const result = filterMasterSpots(spots, { query: 'ca phe', status: 'all' });
    expect(result.map((spot) => spot.id)).toEqual(['church']);
  });

  it('combines query and status filtering', () => {
    const result = filterMasterSpots(spots, { query: 'xuan', status: 'visited' });
    expect(result.map((spot) => spot.id)).toEqual(['lake']);
  });

  it('treats a blank query as no search filter', () => {
    const result = filterMasterSpots(spots, { query: '   ', status: 'visited' });
    expect(result.map((spot) => spot.id)).toEqual(['lake']);
  });

  it('returns an empty list when nothing matches', () => {
    const result = filterMasterSpots(spots, { query: 'không tồn tại', status: 'all' });
    expect(result).toEqual([]);
  });
});
