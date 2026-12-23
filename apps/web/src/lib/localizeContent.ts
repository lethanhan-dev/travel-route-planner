import {
  SAMPLE_TRIP_TEMPLATES,
  type Cluster,
  type ClusterMetaEntry,
  type SharedSpot,
  type SharedTrip,
  type Spot,
  type Trip,
} from '@travel-planner/shared';
import type { AppLocale } from '../i18n';

interface BidirectionalLookup {
  readonly viToEn: ReadonlyMap<string, string>;
  readonly enToVi: ReadonlyMap<string, string>;
}

interface ContentLookups {
  readonly titles: BidirectionalLookup;
  readonly descriptions: BidirectionalLookup;
  readonly baseNames: BidirectionalLookup;
  readonly clusterNames: BidirectionalLookup;
  readonly spotNames: BidirectionalLookup;
  readonly spotNotes: BidirectionalLookup;
}

type Pair = readonly [vi: string, en: string];

const DEFAULT_BASE_NAME_PAIRS: readonly Pair[] = [
  ['Vị trí hiện tại', 'Current location'],
];

const OUTLIER_NAME_VI = 'Điểm lẻ';
const OUTLIER_NAME_EN = 'Outliers';
const CORE_NAME_VI = 'Gần điểm xuất phát';
const CORE_NAME_EN = 'Near starting point';

const VI_TO_EN_DIRECTION = new Map<string, string>([
  ['Bắc', 'North'],
  ['Đông Bắc', 'Northeast'],
  ['Đông', 'East'],
  ['Đông Nam', 'Southeast'],
  ['Nam', 'South'],
  ['Tây Nam', 'Southwest'],
  ['Tây', 'West'],
  ['Tây Bắc', 'Northwest'],
]);

const EN_TO_VI_DIRECTION = new Map<string, string>(
  Array.from(VI_TO_EN_DIRECTION, ([vi, en]): [string, string] => [en, vi]),
);

const CORRIDOR_VI_PATTERN =
  /^Tuyến (Đông Bắc|Đông Nam|Tây Nam|Tây Bắc|Bắc|Đông|Nam|Tây)( \d+)?$/;
const CORRIDOR_EN_PATTERN =
  /^(Northeast|Northwest|Southeast|Southwest|North|South|East|West) corridor( \d+)?$/;

function buildLookup(pairs: readonly Pair[]): BidirectionalLookup {
  const viToEn = new Map<string, string>();
  const enToVi = new Map<string, string>();
  for (const [vi, en] of pairs) {
    if (vi.length === 0 || en.length === 0) {
      continue;
    }
    if (!viToEn.has(vi)) {
      viToEn.set(vi, en);
    }
    if (!enToVi.has(en)) {
      enToVi.set(en, vi);
    }
  }
  return { viToEn, enToVi };
}

function buildLookups(): ContentLookups {
  const titles: Pair[] = [];
  const descriptions: Pair[] = [];
  const baseNames: Pair[] = [...DEFAULT_BASE_NAME_PAIRS];
  const clusterNames: Pair[] = [];
  const spotNames: Pair[] = [];
  const spotNotes: Pair[] = [];

  for (const template of SAMPLE_TRIP_TEMPLATES) {
    titles.push([template.title, template.titleEn]);
    descriptions.push([template.description, template.descriptionEn]);
    baseNames.push([template.baseName, template.baseNameEn]);

    for (const cluster of template.clusters) {
      clusterNames.push([cluster.name, cluster.nameEn]);
    }
    for (const spot of template.spots) {
      spotNames.push([spot.name, spot.nameEn]);
      spotNotes.push([spot.notes, spot.notesEn]);
    }
  }

  return {
    titles: buildLookup(titles),
    descriptions: buildLookup(descriptions),
    baseNames: buildLookup(baseNames),
    clusterNames: buildLookup(clusterNames),
    spotNames: buildLookup(spotNames),
    spotNotes: buildLookup(spotNotes),
  };
}

let cachedLookups: ContentLookups | null = null;

function getLookups(): ContentLookups {
  if (cachedLookups === null) {
    cachedLookups = buildLookups();
  }
  return cachedLookups;
}

function lookupExact(
  text: string,
  lookup: BidirectionalLookup,
  locale: AppLocale,
): string | undefined {
  if (text.length === 0) {
    return undefined;
  }
  const map = locale === 'en' ? lookup.viToEn : lookup.enToVi;
  return map.get(text);
}

export function localizeTripTitle(title: string, locale: AppLocale): string {
  const lookup = getLookups().titles;
  const exact = lookupExact(title, lookup, locale);
  if (exact !== undefined) {
    return exact;
  }
  const match = /^(.*?)(\s*\(\d+\))$/.exec(title);
  if (match === null) {
    return title;
  }
  const base = match[1] ?? '';
  const suffix = match[2] ?? '';
  const translatedBase = lookupExact(base, lookup, locale);
  if (translatedBase === undefined) {
    return title;
  }
  return `${translatedBase}${suffix}`;
}

export function localizeTripDescription(description: string, locale: AppLocale): string;
export function localizeTripDescription(description: null, locale: AppLocale): null;
export function localizeTripDescription(description: undefined, locale: AppLocale): undefined;
export function localizeTripDescription(
  description: string | null | undefined,
  locale: AppLocale,
): string | null | undefined;
export function localizeTripDescription(
  description: string | null | undefined,
  locale: AppLocale,
): string | null | undefined {
  if (description === null || description === undefined) {
    return description;
  }
  return lookupExact(description, getLookups().descriptions, locale) ?? description;
}

export function localizeBaseName(baseName: string, locale: AppLocale): string;
export function localizeBaseName(baseName: null, locale: AppLocale): null;
export function localizeBaseName(baseName: undefined, locale: AppLocale): undefined;
export function localizeBaseName(
  baseName: string | null | undefined,
  locale: AppLocale,
): string | null | undefined;
export function localizeBaseName(
  baseName: string | null | undefined,
  locale: AppLocale,
): string | null | undefined {
  if (baseName === null || baseName === undefined) {
    return baseName;
  }
  return lookupExact(baseName, getLookups().baseNames, locale) ?? baseName;
}

export function localizeClusterName(name: string, locale: AppLocale): string {
  const sample = lookupExact(name, getLookups().clusterNames, locale);
  if (sample !== undefined) {
    return sample;
  }

  if (locale === 'en') {
    if (name === OUTLIER_NAME_VI) {
      return OUTLIER_NAME_EN;
    }
    if (name === CORE_NAME_VI) {
      return CORE_NAME_EN;
    }
    const clusterMatch = /^Cụm (\d+)$/.exec(name);
    if (clusterMatch !== null) {
      return `Cluster ${clusterMatch[1]}`;
    }
    const corridorMatch = CORRIDOR_VI_PATTERN.exec(name);
    if (corridorMatch !== null) {
      const direction = VI_TO_EN_DIRECTION.get(corridorMatch[1] ?? '');
      if (direction !== undefined) {
        return `${direction} corridor${corridorMatch[2] ?? ''}`;
      }
    }
    return name;
  }

  if (name === OUTLIER_NAME_EN) {
    return OUTLIER_NAME_VI;
  }
  if (name === CORE_NAME_EN) {
    return CORE_NAME_VI;
  }
  const clusterMatch = /^Cluster (\d+)$/.exec(name);
  if (clusterMatch !== null) {
    return `Cụm ${clusterMatch[1]}`;
  }
  const corridorMatch = CORRIDOR_EN_PATTERN.exec(name);
  if (corridorMatch !== null) {
    const direction = EN_TO_VI_DIRECTION.get(corridorMatch[1] ?? '');
    if (direction !== undefined) {
      return `Tuyến ${direction}${corridorMatch[2] ?? ''}`;
    }
  }
  return name;
}

export function localizeSpotName(name: string, locale: AppLocale): string {
  return lookupExact(name, getLookups().spotNames, locale) ?? name;
}

export function localizeSpotNotes(notes: string, locale: AppLocale): string;
export function localizeSpotNotes(notes: null, locale: AppLocale): null;
export function localizeSpotNotes(notes: undefined, locale: AppLocale): undefined;
export function localizeSpotNotes(
  notes: string | null | undefined,
  locale: AppLocale,
): string | null | undefined;
export function localizeSpotNotes(
  notes: string | null | undefined,
  locale: AppLocale,
): string | null | undefined {
  if (notes === null || notes === undefined) {
    return notes;
  }
  return lookupExact(notes, getLookups().spotNotes, locale) ?? notes;
}

export function localizeSpot(spot: Spot, locale: AppLocale): Spot {
  return {
    ...spot,
    name: localizeSpotName(spot.name, locale),
    notes: localizeSpotNotes(spot.notes, locale),
  };
}

export function localizeCluster(cluster: Cluster, locale: AppLocale): Cluster {
  return {
    ...cluster,
    name: localizeClusterName(cluster.name, locale),
    spotIds: [...cluster.spotIds],
  };
}

function localizeClusterMeta(entry: ClusterMetaEntry, locale: AppLocale): ClusterMetaEntry {
  return {
    ...entry,
    customName: localizeClusterName(entry.customName, locale),
  };
}

export function localizeTrip(trip: Trip, locale: AppLocale): Trip {
  return {
    ...trip,
    title: localizeTripTitle(trip.title, locale),
    description: localizeTripDescription(trip.description, locale),
    baseName: localizeBaseName(trip.baseName, locale),
    spots: trip.spots.map((spot) => localizeSpot(spot, locale)),
    clusterMeta: trip.clusterMeta.map((entry) => localizeClusterMeta(entry, locale)),
  };
}

function localizeSharedSpot(spot: SharedSpot, locale: AppLocale): SharedSpot {
  return {
    ...spot,
    name: localizeSpotName(spot.name, locale),
    notes: localizeSpotNotes(spot.notes, locale),
  };
}

export function localizeSharedTrip(trip: SharedTrip, locale: AppLocale): SharedTrip {
  return {
    ...trip,
    title: localizeTripTitle(trip.title, locale),
    description: localizeTripDescription(trip.description, locale),
    baseName: localizeBaseName(trip.baseName, locale),
    spots: trip.spots.map((spot) => localizeSharedSpot(spot, locale)),
    clusterMeta: trip.clusterMeta.map((entry) => localizeClusterMeta(entry, locale)),
  };
}
