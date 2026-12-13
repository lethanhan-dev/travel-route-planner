import { describe, expect, it, vi } from 'vitest';
import { parseBatchSpots } from './batchSpots';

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
    expect(result.unresolved).toHaveLength(0);
  });

  it('skips blank lines but keeps the original 1-based line numbers', async () => {
    const result = await parseBatchSpots('\n\nChợ Đà Lạt, 11.9428, 108.4374\n\n');

    expect(result.resolved).toEqual([
      { line: 3, name: 'Chợ Đà Lạt', lat: 11.9428, lng: 108.4374 },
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
      { line: 1, name: 'Spot 1', lat: 11.9, lng: 108.4 },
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
      { line: 1, name: 'Chợ Đà Lạt', lat: 11.9428, lng: 108.4374 },
    ]);
    expect(result.unresolved.map((entry) => entry.line)).toEqual([2, 3]);
  });
});
