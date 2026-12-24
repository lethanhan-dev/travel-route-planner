import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GeoSearchResult } from '@travel-planner/shared';
import { i18n } from '../i18n';
import { buildGoogleMapsFallbackUrl, SearchDropdown } from './SearchDropdown';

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

const SHORTLINK = 'https://maps.app.goo.gl/s9yjXFeFJKfHXgda9';

const SAMPLE_RESULT: GeoSearchResult = {
  name: 'Chợ Đà Lạt',
  displayName: 'Chợ Đà Lạt, Lâm Đồng',
  lat: 11.9435,
  lng: 108.4372,
  source: 'vietmap',
};

function renderDropdown(query: string, results: readonly GeoSearchResult[], settled = true): string {
  return renderToStaticMarkup(
    <SearchDropdown
      results={results}
      query={query}
      settled={settled}
      onSelect={() => undefined}
    />,
  );
}

describe('buildGoogleMapsFallbackUrl', () => {
  it('accepts a Google Maps shortlink as a direct link', () => {
    expect(buildGoogleMapsFallbackUrl(SHORTLINK)).toEqual({
      url: SHORTLINK,
      isDirectLink: true,
    });
  });

  it('upgrades an http Google Maps shortlink to https', () => {
    expect(buildGoogleMapsFallbackUrl('http://maps.app.goo.gl/abc')).toEqual({
      url: 'https://maps.app.goo.gl/abc',
      isDirectLink: true,
    });
  });

  it('accepts goo.gl/maps links but rejects other goo.gl paths', () => {
    expect(buildGoogleMapsFallbackUrl('https://goo.gl/maps/xyz')).toEqual({
      url: 'https://goo.gl/maps/xyz',
      isDirectLink: true,
    });
    const rejected = buildGoogleMapsFallbackUrl('https://goo.gl/notmaps');
    expect(rejected.isDirectLink).toBe(false);
    expect(rejected.url).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('https://goo.gl/notmaps')}`,
    );
  });

  it('accepts Google Maps place URLs across google domains', () => {
    expect(
      buildGoogleMapsFallbackUrl('https://www.google.com/maps/place/Da+Lat/@11.94,108.44,12z'),
    ).toEqual({
      url: 'https://www.google.com/maps/place/Da+Lat/@11.94,108.44,12z',
      isDirectLink: true,
    });
    expect(
      buildGoogleMapsFallbackUrl('https://www.google.com.vn/maps/place/Da+Lat'),
    ).toEqual({
      url: 'https://www.google.com.vn/maps/place/Da+Lat',
      isDirectLink: true,
    });
    expect(buildGoogleMapsFallbackUrl('https://maps.google.com/?q=11.94,108.44')).toEqual({
      url: 'https://maps.google.com/?q=11.94,108.44',
      isDirectLink: true,
    });
  });

  it('falls back to a Google Maps search URL for plain text and bare coordinates', () => {
    const plain = buildGoogleMapsFallbackUrl('Chợ Đà Lạt');
    expect(plain.isDirectLink).toBe(false);
    expect(plain.url).toBe(
      'https://www.google.com/maps/search/?api=1&query=Ch%E1%BB%A3%20%C4%90%C3%A0%20L%E1%BA%A1t',
    );

    const coords = buildGoogleMapsFallbackUrl('11.90099, 108.43390');
    expect(coords.isDirectLink).toBe(false);
    expect(coords.url).toBe(
      'https://www.google.com/maps/search/?api=1&query=11.90099%2C%20108.43390',
    );
  });

  it('rejects non-http schemes and non-Google hosts', () => {
    for (const query of [
      'javascript:alert(1)',
      'https://evil.com/maps',
      'https://google.evil.com/maps',
      'https://www.google.com/search?q=test',
    ]) {
      const result = buildGoogleMapsFallbackUrl(query);
      expect(result.isDirectLink, query).toBe(false);
      expect(result.url, query).toBe(
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
      );
    }
  });
});

describe('SearchDropdown Google Maps fallback', () => {
  afterEach(async () => {
    await i18n.changeLanguage('vi');
  });

  it('uses the direct shortlink when there are results', () => {
    const html = renderDropdown(SHORTLINK, [SAMPLE_RESULT]);
    expect(html).toContain(`href="${SHORTLINK}"`);
    expect(html).not.toContain('/maps/search/?api=1&query=');
  });

  it('uses the direct shortlink with plain label in the zero-results state', () => {
    const html = renderDropdown(SHORTLINK, []);
    expect(html).toContain(`href="${SHORTLINK}"`);
    expect(html).toContain('Mở Google Maps');
    expect(html).not.toContain('Mở Google Maps tìm “https://');
  });

  it('uses the encoded search URL with the query label for plain text in the zero-results state', () => {
    const html = renderDropdown('Chợ Đà Lạt', []);
    expect(html).toContain(
      'href="https://www.google.com/maps/search/?api=1&amp;query=Ch%E1%BB%A3%20%C4%90%C3%A0%20L%E1%BA%A1t"',
    );
    expect(html).toContain('Mở Google Maps tìm “Chợ Đà Lạt”');
  });
});
