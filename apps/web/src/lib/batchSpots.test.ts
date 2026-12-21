import { describe, expect, it, vi } from 'vitest';
import { findDuplicateSpot, mergeStagedSpots, parseBatchSpots } from './batchSpots';

interface StagedSpot {
  id?: string;
  name: string;
  lat: number;
  lng: number;
  category?: string;
}

function spot(name: string, lat: number, lng: number, extra: Partial<StagedSpot> = {}): StagedSpot {
  return { name, lat, lng, ...extra };
}

describe('parseBatchSpots', () => {
  it('parses name + coordinates, bare coordinates and maps links in order', async () => {
    const result = await parseBatchSpots(
      [
        'Quán cà phê A, 11.9428, 108.4374',
        '11.95, 108.45',
        'https://www.google.com/maps/@11.94,108.44,15z',
      ].join('\n'),
    );

    expect(result.resolved.map((spot) => spot.name)).toEqual([
      'Quán cà phê A',
      'Spot 2',
      'Spot 3',
    ]);
    expect(result.resolved.map((spot) => spot.line)).toEqual([1, 2, 3]);
    expect(result.resolved[2]).toMatchObject({ lat: 11.94, lng: 108.44 });
    expect(result.resolved.map((spot) => spot.isCustomName)).toEqual([true, true, true]);
    expect(result.unresolved).toHaveLength(0);
  });

  it('skips blank lines but keeps the original 1-based line numbers', async () => {
    const result = await parseBatchSpots('\n\nChợ Đà Lạt, 11.9428, 108.4374\n\n');

    expect(result.resolved).toEqual([
      { line: 3, name: 'Chợ Đà Lạt', lat: 11.9428, lng: 108.4374, isCustomName: true },
    ]);
  });

  it('reports unusable lines with their reason', async () => {
    const result = await parseBatchSpots('không phải toạ độ\nVẫn sai, 999, 999');

    expect(result.resolved).toHaveLength(0);
    expect(result.unresolved.map((entry) => entry.line)).toEqual([1, 2]);
    expect(result.unresolved[0]?.reason).toBeTruthy();
  });

  it('resolves shortlinks and drops them when resolution fails', async () => {
    const resolveShortlink = vi.fn(async (url: string) =>
      url.includes('good') ? { lat: 11.9, lng: 108.4 } : null,
    );

    const result = await parseBatchSpots(
      ['https://maps.app.goo.gl/good', 'https://maps.app.goo.gl/bad'].join('\n'),
      { resolveShortlink },
    );

    expect(resolveShortlink).toHaveBeenCalledTimes(2);
    expect(result.resolved).toEqual([
      { line: 1, name: 'Spot 1', lat: 11.9, lng: 108.4, isCustomName: true },
    ]);
    expect(result.unresolved.map((entry) => entry.line)).toEqual([2]);
  });

  it('limits shortlink resolution concurrency', async () => {
    let active = 0;
    let peak = 0;
    const resolveShortlink = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return { lat: 11.9, lng: 108.4 };
    };

    const input = Array.from({ length: 9 }, () => 'https://maps.app.goo.gl/x').join('\n');
    const result = await parseBatchSpots(input, { resolveShortlink, concurrency: 3 });

    expect(peak).toBeLessThanOrEqual(3);
    expect(result.resolved).toHaveLength(9);
  });

  it('swallows a rejected resolver as an unresolved line', async () => {
    const result = await parseBatchSpots('https://maps.app.goo.gl/boom', {
      resolveShortlink: async () => {
        throw new Error('network');
      },
    });

    expect(result.resolved).toHaveLength(0);
    expect(result.unresolved).toHaveLength(1);
  });

  it('searches plain place names when searchPlace is provided and preserves non-URL unresolved lines', async () => {
    const searchPlace = vi.fn(async (query: string) =>
      query === 'Chợ Đà Lạt'
        ? { name: 'Chợ Đà Lạt', lat: 11.9428, lng: 108.4374 }
        : null,
    );

    const result = await parseBatchSpots(
      ['Chợ Đà Lạt', 'Địa điểm không tồn tại', 'https://example.com/not-maps'].join('\n'),
      { searchPlace, concurrency: 2 },
    );

    expect(searchPlace).toHaveBeenCalledTimes(2);
    expect(result.resolved).toEqual([
      { line: 1, name: 'Chợ Đà Lạt', lat: 11.9428, lng: 108.4374, isCustomName: false },
    ]);
    expect(result.unresolved.map((entry) => entry.line)).toEqual([2, 3]);
  });

  it('adopts the place name from a full Google Maps /maps/place/ URL', async () => {
    const result = await parseBatchSpots(
      'https://www.google.com/maps/place/Ch%E1%BB%A3+%C4%90%C3%A0+L%E1%BA%A1t/@11.9428,108.4374,15z',
    );

    expect(result.resolved).toEqual([
      { line: 1, name: 'Chợ Đà Lạt', lat: 11.9428, lng: 108.4374, isCustomName: false },
    ]);
    expect(result.unresolved).toHaveLength(0);
  });

  it('adopts the resolved name from a shortlink resolver', async () => {
    const resolveShortlink = vi.fn(async () => ({
      lat: 11.9,
      lng: 108.4,
      name: 'Hồ Tuyền Lâm',
    }));

    const result = await parseBatchSpots('https://maps.app.goo.gl/abc', { resolveShortlink });

    expect(result.resolved).toEqual([
      { line: 1, name: 'Hồ Tuyền Lâm', lat: 11.9, lng: 108.4, isCustomName: false },
    ]);
  });

  it('keeps the fallback name when the shortlink resolver returns no name', async () => {
    const resolveShortlink = vi.fn(async () => ({ lat: 11.9, lng: 108.4 }));

    const result = await parseBatchSpots('https://maps.app.goo.gl/abc', { resolveShortlink });

    expect(result.resolved).toEqual([
      { line: 1, name: 'Spot 1', lat: 11.9, lng: 108.4, isCustomName: true },
    ]);
  });
});

describe('mergeStagedSpots', () => {
  it('dedupes by normalized name ignoring case and whitespace', () => {
    const existing = [spot('  Chợ Đà   Lạt ', 11.94, 108.43)];
    const incoming = [spot('chợ đà lạt', 11.95, 108.44)];

    const result = mergeStagedSpots(existing, incoming);

    expect(result.spots).toHaveLength(1);
    expect(result.spots[0]).toBe(existing[0]);
    expect(result.addedCount).toBe(0);
    expect(result.mergedCount).toBe(1);
  });

  it('dedupes by haversine distance within the threshold (<= 30m)', () => {
    const existing = [spot('Điểm A', 11.9404, 108.4419)];
    // ~22 m away, well inside the 0.03 km threshold.
    const incoming = [spot('Điểm B', 11.9404 + 0.0002, 108.4419)];

    const result = mergeStagedSpots(existing, incoming);

    expect(result.spots).toHaveLength(1);
    expect(result.spots[0]).toBe(existing[0]);
    expect(result.mergedCount).toBe(1);
  });

  it('keeps two coordinates apart that are beyond the threshold', () => {
    const existing = [spot('Điểm A', 11.9404, 108.4419)];
    // ~1.1 km away, outside the 0.03 km threshold.
    const incoming = [spot('Điểm B', 11.9504, 108.4419)];

    const result = mergeStagedSpots(existing, incoming);

    expect(result.spots).toHaveLength(2);
    expect(result.addedCount).toBe(1);
    expect(result.mergedCount).toBe(0);
  });

  it('dedupes within the incoming batch itself', () => {
    const incoming = [
      spot('Quán X', 11.0, 108.0),
      spot('quán  x', 11.1, 108.1),
    ];

    const result = mergeStagedSpots([], incoming);

    expect(result.spots).toHaveLength(1);
    expect(result.addedCount).toBe(1);
    expect(result.mergedCount).toBe(1);
  });

  it('keeps distinct spots and reports added counts', () => {
    const existing = [spot('A', 11.0, 108.0)];
    const incoming = [spot('B', 12.0, 108.0), spot('C', 13.0, 109.0)];

    const result = mergeStagedSpots(existing, incoming);

    expect(result.spots.map((entry) => entry.name)).toEqual(['A', 'B', 'C']);
    expect(result.addedCount).toBe(2);
    expect(result.mergedCount).toBe(0);
  });

  it('preserves the first occurrence with its id and category', () => {
    const existing = [spot('Chợ Đà Lạt', 11.9428, 108.4374, { id: 'abc', category: 'food' })];
    const incoming = [spot('Chợ Đà Lạt', 11.9428, 108.4374, { id: 'xyz', category: 'cafe' })];

    const result = mergeStagedSpots(existing, incoming);

    expect(result.spots).toHaveLength(1);
    expect(result.spots[0]).toEqual(existing[0]);
  });

  it('caps the total at maxSpots', () => {
    const incoming = Array.from({ length: 150 }, (_, index) =>
      spot(`Spot ${index}`, 10 + index * 0.01, 108),
    );

    const result = mergeStagedSpots([], incoming, 100);

    expect(result.spots).toHaveLength(100);
    expect(result.addedCount).toBe(100);
  });

  it('keeps an existing list that already exceeds maxSpots capped', () => {
    const existing = Array.from({ length: 120 }, (_, index) => spot(`E ${index}`, 10 + index, 108));

    const result = mergeStagedSpots(existing, [], 100);

    expect(result.spots).toHaveLength(100);
  });
});

describe('findDuplicateSpot', () => {
  it('matches by normalized name ignoring case and extra spaces', () => {
    const existing = [spot('  Chợ Đà   Lạt ', 11.94, 108.43)];

    const result = findDuplicateSpot(existing, { name: 'chợ đà lạt', lat: 12.0, lng: 109.0 });

    expect(result).toBe(existing[0]);
  });

  it('matches by <= 30m proximity even with a different name', () => {
    const existing = [spot('Điểm A', 11.9404, 108.4419)];

    const result = findDuplicateSpot(existing, { name: 'Điểm B', lat: 11.9406, lng: 108.4419 });

    expect(result).toBe(existing[0]);
  });

  it('ignores an empty candidate name when coordinates are far apart', () => {
    const existing = [spot('Điểm A', 11.9404, 108.4419)];

    const result = findDuplicateSpot(existing, { name: '   ', lat: 12.9, lng: 109.9 });

    expect(result).toBeNull();
  });

  it('returns null when name and coordinates are distinct', () => {
    const existing = [spot('Điểm A', 11.9404, 108.4419)];

    const result = findDuplicateSpot(existing, { name: 'Điểm B', lat: 12.9, lng: 109.9 });

    expect(result).toBeNull();
  });
});
