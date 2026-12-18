import { describe, expect, it } from 'vitest';
import { detectShortlink, extractGoogleMapsPlaceName, parseMapLink } from '../mapLinkParser.js';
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
      name: 'Da Lat',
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

  it('returns the place name on a full Google Maps /maps/place/ URL', () => {
    const result = parseMapLink(
      'https://www.google.com/maps/place/Da+Lat/@11.9404,108.4419,15z/data=!3d11.9404!4d108.4419',
    );
    expect(result).toEqual({
      kind: 'coordinates',
      lat: 11.9404,
      lng: 108.4419,
      strategy: 'pin',
      name: 'Da Lat',
    });
  });

  it('omits the name on a bare lat,lng pair', () => {
    const result = parseMapLink('11.9404,108.4419');
    expect(result).toMatchObject({ kind: 'coordinates', strategy: 'raw' });
    expect('name' in result).toBe(false);
  });
});

describe('extractGoogleMapsPlaceName', () => {
  it('decodes +-encoded place names', () => {
    expect(
      extractGoogleMapsPlaceName('https://www.google.com/maps/place/S2.03+vinhomes/'),
    ).toBe('S2.03 vinhomes');
  });

  it('decodes UTF-8 percent-encoded Vietnamese names', () => {
    expect(
      extractGoogleMapsPlaceName(
        'https://www.google.com/maps/place/Ch%E1%BB%A3+%C4%90%C3%A0+L%E1%BA%A1t/',
      ),
    ).toBe('Chợ Đà Lạt');
  });

  it('rejects DMS coordinate strings', () => {
    expect(
      extractGoogleMapsPlaceName(
        "https://www.google.com/maps/place/11%C2%B056'25.4%22N+108%C2%B026'30.8%22E/",
      ),
    ).toBeNull();
    expect(
      extractGoogleMapsPlaceName("https://www.google.com/maps/place/11°56'25.4\"N+108°26'30.8\"E/"),
    ).toBeNull();
  });

  it('rejects raw decimal coordinate pairs', () => {
    expect(
      extractGoogleMapsPlaceName('https://www.google.com/maps/place/11.9404,108.4419/'),
    ).toBeNull();
  });

  it('returns null for URLs without a place segment', () => {
    expect(extractGoogleMapsPlaceName('https://www.google.com/maps/@11.94,108.44,12z')).toBeNull();
  });
});
