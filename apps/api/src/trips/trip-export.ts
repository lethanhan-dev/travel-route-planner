import type { Spot } from '@travel-planner/shared';

export const CSV_COLUMNS = [
  'spotId',
  'name',
  'category',
  'lat',
  'lng',
  'manualClusterId',
  'visited',
  'sortOrder',
  'notes',
  'openingHours',
  'dayNumber',
  'address',
] as const;

export const UTF8_BOM = '\uFEFF';

export function escapeCsvValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Serializes spots to RFC 4180 CSV prefixed with a UTF-8 BOM (Excel friendly). */
export function spotsToCsv(spots: readonly Spot[]): string {
  const header = CSV_COLUMNS.join(',');
  const rows = spots.map((spot) =>
    [
      spot.id,
      spot.name,
      spot.category,
      spot.lat,
      spot.lng,
      spot.manualClusterId ?? '',
      spot.visited ? 'true' : 'false',
      spot.sortOrder,
      spot.notes ?? '',
      spot.openingHours ?? '',
      spot.dayNumber ?? '',
      spot.address ?? '',
    ]
      .map(escapeCsvValue)
      .join(','),
  );
  return `${UTF8_BOM}${[header, ...rows].join('\r\n')}\r\n`;
}
