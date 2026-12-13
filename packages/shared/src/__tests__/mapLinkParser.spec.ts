import { describe, expect, it } from 'vitest';
import { detectShortlink, parseMapLink } from '../mapLinkParser.js';
import { MessageCode } from '../messages.js';

describe('mapLinkParser', () => {
  it('prefers the exact pin coordinates', () => {
    const result = parseMapLink(
      'https://www.google.com/maps/place/Da+Lat/@11.94,108.44,12z/data=!3d11.9404!4d108.4583',
    );
    expect(result).toEqual({
      kind: 'coordinates',
      lat: 11.9404,
      lng: 108.4583,
      strategy: 'pin',
    });
  });

  it('falls back to the viewport coordinates', () => {
    const result = parseMapLink('https://www.google.com/maps/@11.9404,108.4583,15z');
    expect(result).toEqual({
      kind: 'coordinates',
      lat: 11.9404,
      lng: 108.4583,
      strategy: 'viewport',
    });
  });

  it('reads query-parameter coordinates', () => {
    const result = parseMapLink('https://maps.google.com/?q=11.9404,108.4583');
    expect(result).toMatchObject({ kind: 'coordinates', strategy: 'query', lat: 11.9404 });
  });

  it('accepts a bare coordinate pair', () => {
    const result = parseMapLink(' 11.9404 , 108.4583 ');
    expect(result).toMatchObject({ kind: 'coordinates', strategy: 'raw' });
  });

  it('rejects out-of-range coordinates', () => {
    const result = parseMapLink('11.9404, 208.4583');
    expect(result.kind).toBe('unsupported');
  });

  it('detects maps.app.goo.gl shortlinks', () => {
    const result = parseMapLink('https://maps.app.goo.gl/abc123');
    expect(result).toEqual({ kind: 'shortlink', url: 'https://maps.app.goo.gl/abc123' });
  });

  it('detects legacy goo.gl/maps shortlinks', () => {
    expect(detectShortlink('https://goo.gl/maps/xyz')).toBe('https://goo.gl/maps/xyz');
    expect(detectShortlink('https://goo.gl/notmaps')).toBeNull();
  });

  it('reports an empty input as unsupported', () => {
    expect(parseMapLink('   ')).toMatchObject({
      kind: 'unsupported',
      reason: MessageCode.GEO_INVALID_URL,
    });
    expect(parseMapLink('https://example.com/nowhere')).toMatchObject({
      kind: 'unsupported',
      reason: MessageCode.GEO_COORDS_NOT_FOUND,
    });
  });
});
