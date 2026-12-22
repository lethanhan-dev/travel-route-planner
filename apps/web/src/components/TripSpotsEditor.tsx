import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2, Lock, Plus, Search, Trash2 } from 'lucide-react';
import {
  MessageCode,
  SpotCategory,
  parseMapLink,
  type GeoPoint,
  type GeoSearchResult,
} from '@travel-planner/shared';
import type { ApiClient } from '../lib/api';
import { describeApiError } from '../lib/api';
import { mergeStagedSpots, parseBatchSpots } from '../lib/batchSpots';
import { SPOT_CATEGORY_OPTIONS } from '../lib/categories';
import { categoryColor } from '../lib/clusterColors';
import { createPlacesSessionToken, resolveSearchResult } from '../lib/placesSession';
import { translateMessage } from '../i18n';
import { Segmented, Spinner } from './common';
import { SearchDropdown } from './SearchDropdown';

/** A spot staged in the trip modal before the trip is submitted/saved. */
export interface StagedTripSpot {
  /** Stable key so rows keep their identity while the list changes. */
  key: string;
  /** Set for spots that already exist on the server (edit mode). */
  id?: string;
  name: string;
  lat: number;
  lng: number;
  category: SpotCategory;
  isCustomName?: boolean;
}

type LookupResult = GeoSearchResult & { isCustomName?: boolean };

const SEARCH_DEBOUNCE_MS = 450;
const MIN_SEARCH_LENGTH = 3;
const MAX_SPOTS = 100;

let stagedKeySeed = 0;

/** Produces a unique, stable key for a freshly staged spot. */
export function nextStagedSpotKey(): string {
  stagedKeySeed += 1;
  return `staged-${stagedKeySeed}`;
}

/** Shared search / coordinate / Google Maps shortlink resolver. */
export function useGeoLookup(
  enabled: boolean,
  query: string,
  client: ApiClient,
  bias: GeoPoint | null,
  onError: (message: string) => void,
): {
  results: LookupResult[];
  busy: boolean;
  settledQuery: string;
  clearResults: () => void;
  resolveResult: (result: LookupResult) => Promise<LookupResult | null>;
} {
  const { t } = useTranslation();
  const [results, setResults] = useState<LookupResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [settledQuery, setSettledQuery] = useState('');
  const sessionTokenRef = useRef<string>(createPlacesSessionToken());

  useEffect(() => {
    const trimmed = query.trim();
    if (!enabled || trimmed.length < 2) {
      setResults([]);
      setBusy(false);
      setSettledQuery('');
      return;
    }

    const direct = parseMapLink(trimmed);
    if (direct.kind === 'coordinates') {
      setResults([
        {
          name: direct.name ?? `${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)}`,
          displayName: t('omnibox.pastedCoords'),
          lat: direct.lat,
          lng: direct.lng,
          source: 'photon',
          isCustomName: !direct.name,
        },
      ]);
      setBusy(false);
      setSettledQuery(trimmed);
      return;
    }

    if (direct.kind === 'shortlink') {
      let cancelled = false;
      setBusy(true);
      setResults([]);
      setSettledQuery('');
      client
        .resolveLink(direct.url)
        .then((resolved) => {
          if (!cancelled) {
            setResults([
              {
                name: resolved.name ?? t('omnibox.resolvedLinkName'),
                displayName: t('spotModal.resolvedCoords'),
                lat: resolved.lat,
                lng: resolved.lng,
                source: 'photon',
                isCustomName: !resolved.name,
              },
            ]);
          }
        })
        .catch((caught: unknown) => {
          if (!cancelled) {
            onError(describeApiError(caught));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setBusy(false);
            setSettledQuery(trimmed);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (/^https?:\/\//i.test(trimmed)) {
      setResults([]);
      setBusy(false);
      setSettledQuery(trimmed);
      return;
    }

    if (trimmed.length < MIN_SEARCH_LENGTH) {
      setResults([]);
      setBusy(false);
      setSettledQuery('');
      return;
    }

    let cancelled = false;
    setBusy(true);
    setSettledQuery('');
    const timer = window.setTimeout(() => {
      client
        .searchGeo({
          q: trimmed,
          lat: bias?.lat,
          lng: bias?.lng,
          limit: 5,
          sessionToken: sessionTokenRef.current,
        })
        .then((found) => {
          if (!cancelled) {
            setResults(found.map((entry) => ({ ...entry, isCustomName: false })));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResults([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setBusy(false);
            setSettledQuery(trimmed);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, query, client, bias, onError, t]);

  const resolveResult = useCallback(
    async (result: LookupResult): Promise<LookupResult | null> => {
      const activeToken = sessionTokenRef.current;
      sessionTokenRef.current = createPlacesSessionToken();
      if (!result.pendingDetails || !result.placeId) {
        return result;
      }
      setBusy(true);
      try {
        return await resolveSearchResult(client, result, activeToken);
      } catch (caught: unknown) {
        onError(describeApiError(caught));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [client, onError],
  );

  return {
    results,
    busy,
    settledQuery,
    clearResults: () => setResults([]),
    resolveResult,
  };
}

export interface TripSpotsEditorProps {
  spots: readonly StagedTripSpot[];
  onChange: (spots: StagedTripSpot[]) => void;
  client: ApiClient;
  basePoint: GeoPoint | null;
  /** Invoked when the user asks to pick a spot directly on the map. */
  onPickOnMap?: (query: string) => void;
}

/**
 * Stage-and-edit control for a trip's spot list. Offers a single-spot search
 * mode and a bulk-paste mode, deduping every addition via `mergeStagedSpots`.
 */
export function TripSpotsEditor({
  spots,
  onChange,
  client,
  basePoint,
  onPickOnMap,
}: TripSpotsEditorProps): React.JSX.Element {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [query, setQuery] = useState('');
  const [batchText, setBatchText] = useState('');
  const [unresolved, setUnresolved] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [addingSingle, setAddingSingle] = useState(false);
  const [mergedBanner, setMergedBanner] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reportLookupError = useCallback((message: string) => setError(message), []);

  const lookup = useGeoLookup(mode === 'single', query, client, basePoint, reportLookupError);

  const spotsRef = useRef(spots);
  spotsRef.current = spots;

  const resolveShortlink = useMemo(
    () => (url: string) =>
      client
        .resolveLink(url)
        .then((resolved) => ({ lat: resolved.lat, lng: resolved.lng, name: resolved.name ?? null })),
    [client],
  );

  const searchPlace = useMemo(
    () => async (q: string) => {
      const token = createPlacesSessionToken();
      const hits = await client.searchGeo({
        q,
        lat: basePoint?.lat,
        lng: basePoint?.lng,
        limit: 1,
        sessionToken: token,
      });
      const first = hits[0];
      if (!first) {
        return null;
      }
      const resolved = await resolveSearchResult(client, first, token);
      return { name: resolved.name, lat: resolved.lat, lng: resolved.lng };
    },
    [client, basePoint],
  );

  const toStaged = (spot: { name: string; lat: number; lng: number; isCustomName?: boolean }): StagedTripSpot => ({
    key: nextStagedSpotKey(),
    name: spot.name,
    lat: spot.lat,
    lng: spot.lng,
    category: SpotCategory.LANDMARK,
    isCustomName: spot.isCustomName,
  });

  const addStaged = useCallback(
    (incoming: readonly StagedTripSpot[]): void => {
      const merged = mergeStagedSpots(spotsRef.current, incoming, MAX_SPOTS);
      onChange(merged.spots);
      setMergedBanner(merged.mergedCount > 0 ? merged.mergedCount : null);
    },
    [onChange],
  );

  const pickSingleSpot = (result: LookupResult): void => {
    void lookup.resolveResult(result).then((resolved) => {
      if (!resolved) {
        return;
      }
      addStaged([
        toStaged({
          name: resolved.name,
          lat: resolved.lat,
          lng: resolved.lng,
          isCustomName: resolved.isCustomName === true,
        }),
      ]);
      setQuery('');
      lookup.clearResults();
      setError(null);
    });
  };

  const addSingleFromInput = async (): Promise<void> => {
    const first = lookup.results[0];
    if (first) {
      pickSingleSpot(first);
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return;
    }
    setAddingSingle(true);
    setError(null);
    try {
      const parsed = await parseBatchSpots(trimmed, {
        resolveShortlink,
        searchPlace,
        fallbackName: (index) => t('createTrip.fallbackSpotName', { index }),
      });
      const added = parsed.resolved[0];
      if (added) {
        addStaged([toStaged(added)]);
        setQuery('');
        lookup.clearResults();
        return;
      }
      const failure = parsed.unresolved[0];
      setError(
        failure
          ? translateMessage(failure.reason)
          : translateMessage(MessageCode.GEO_COORDS_NOT_FOUND),
      );
    } finally {
      setAddingSingle(false);
    }
  };

  const addBatchText = async (): Promise<void> => {
    const text = batchText.trim();
    if (text.length === 0) {
      return;
    }
    setParsing(true);
    setError(null);
    try {
      const result = await parseBatchSpots(text, {
        resolveShortlink,
        searchPlace,
        fallbackName: (index) => t('createTrip.fallbackSpotName', { index }),
      });
      addStaged(result.resolved.map(toStaged));
      setUnresolved((current) => [
        ...current,
        ...result.unresolved.map((failure) =>
          t('createTrip.unresolvedLine', {
            line: failure.line,
            reason: translateMessage(failure.reason),
          }),
        ),
      ]);
      setBatchText('');
    } catch {
      setError(t('createTrip.parseFailed'));
    } finally {
      setParsing(false);
    }
  };

  const updateCategory = (key: string, category: SpotCategory): void => {
    onChange(spots.map((spot) => (spot.key === key ? { ...spot, category } : spot)));
  };

  const updateName = (key: string, name: string): void => {
    onChange(spots.map((spot) => (spot.key === key ? { ...spot, name } : spot)));
  };

  const removeSpot = (key: string): void => {
    onChange(spots.filter((spot) => spot.key !== key));
  };

  const addDisabled =
    addingSingle || query.trim().length === 0 || spots.length >= MAX_SPOTS;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold text-slate-700">{t('createTrip.spotsLabel')}</p>
          <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
            {t('format.spotCount', { count: spots.length })}
          </span>
        </div>
        <div className="w-60 shrink-0 sm:w-64">
          <Segmented<'single' | 'batch'>
            size="sm"
            value={mode}
            onChange={setMode}
            ariaLabel={t('createTrip.spotsModeAria')}
            options={[
              { value: 'single', label: t('createTrip.modeSingle') },
              { value: 'batch', label: t('createTrip.modeBatch') },
            ]}
          />
        </div>
      </div>

      {mode === 'single' ? (
        <div className="relative">
          <div className="flex items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void addSingleFromInput();
                  }
                }}
                placeholder={t('createTrip.spotSearchPlaceholder')}
                className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 py-1.5 pl-8 pr-7 text-xs font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
              {lookup.busy ? (
                <Spinner className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-brand-600" />
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => void addSingleFromInput()}
              disabled={addDisabled}
              className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                addDisabled
                  ? 'cursor-not-allowed bg-slate-100 text-slate-400'
                  : 'bg-brand-600 text-white hover:bg-brand-700'
              }`}
            >
              {addingSingle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              {t('createTrip.addSingleSpot')}
            </button>
          </div>

          <SearchDropdown
            inline
            results={lookup.results}
            query={query}
            settled={!lookup.busy && lookup.settledQuery === query.trim()}
            base={basePoint}
            onSelect={pickSingleSpot}
            onPickOnMap={
              onPickOnMap
                ? (q) => {
                    setQuery('');
                    lookup.clearResults();
                    onPickOnMap(q);
                  }
                : undefined
            }
            onPasteQuery={(text) => setQuery(text)}
            onClipboardError={setError}
          />
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            rows={4}
            value={batchText}
            onChange={(event) => setBatchText(event.currentTarget.value)}
            placeholder={t('createTrip.batchPlaceholder')}
            className="w-full resize-none rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 font-mono text-[11.5px] font-medium leading-relaxed text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void addBatchText()}
              disabled={parsing || batchText.trim().length === 0 || spots.length >= MAX_SPOTS}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
            >
              {parsing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
              {t('createTrip.addPasted')}
            </button>
            <p className="min-w-0 flex-1 text-[10.5px] leading-snug text-slate-400">
              {t('createTrip.batchHint')}
            </p>
          </div>
        </div>
      )}

      {mergedBanner !== null && mergedBanner > 0 ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-[11.5px] font-medium text-amber-800 ring-1 ring-amber-200">
          {t('createTrip.mergedDuplicates', { count: mergedBanner })}
        </p>
      ) : null}

      {error ? (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">{error}</p>
      ) : null}

      {unresolved.length > 0 ? (
        <ul className="space-y-0.5 rounded-xl bg-amber-50 px-2.5 py-2 ring-1 ring-amber-200">
          {unresolved.map((message, index) => (
            <li
              key={`${message}-${index}`}
              className="flex items-start gap-1 text-[10.5px] leading-snug text-amber-800"
            >
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span className="min-w-0 flex-1">{message}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {spots.length > 0 ? (
        <ul className="max-h-48 divide-y divide-slate-50 overflow-y-auto rounded-xl border border-slate-200 thin-scrollbar">
          {spots.map((spot, index) => (
            <li key={spot.key} className="flex items-center gap-1.5 px-2.5 py-1.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: categoryColor(spot.category) }}
              />
              <span className="inline-flex w-4 shrink-0 justify-center text-[10px] font-semibold tabular-nums text-slate-400">
                {index + 1}
              </span>
              {spot.isCustomName === true ? (
                <input
                  type="text"
                  maxLength={160}
                  value={spot.name}
                  aria-label={t('createTrip.spotNameAria', { index: index + 1 })}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    updateName(spot.key, value);
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1 text-[12px] font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-900">
                    {spot.name}
                  </span>
                  <span title={t('spotModal.fromMapReadOnly')} className="shrink-0 text-slate-300">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                  </span>
                </>
              )}
              <select
                aria-label={t('createTrip.categoryAria', { name: spot.name })}
                value={spot.category}
                onChange={(event) =>
                  updateCategory(spot.key, event.currentTarget.value as SpotCategory)
                }
                className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 focus:border-brand-500 focus:outline-none"
              >
                {SPOT_CATEGORY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => removeSpot(spot.key)}
                aria-label={t('createTrip.removeSpot', { name: spot.name })}
                className="shrink-0 rounded-md p-1 text-slate-300 transition hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
