import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  Crosshair,
  Loader2,
  MapPin,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  MessageCode,
  SpotCategory,
  parseMapLink,
  type GeoPoint,
  type GeoSearchResult,
  type Trip,
} from '@travel-planner/shared';
import type { ApiClient, CreateTripPayload } from '../lib/api';
import { describeApiError } from '../lib/api';
import { parseBatchSpots, type BatchSpotResult } from '../lib/batchSpots';
import { SPOT_CATEGORY_OPTIONS } from '../lib/categories';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { translateMessage } from '../i18n';
import { Modal, Spinner } from './common';

export interface CreateTripModalProps {
  open: boolean;
  client: ApiClient;
  onClose: () => void;
  onCreate: (payload: CreateTripPayload) => Promise<Trip>;
  onCreated?: (trip: Trip) => void;
  layout?: 'desktop' | 'mobile';
}

/** A spot staged in the modal before the trip is submitted. */
interface StagedSpot {
  /** Stable key so rows keep their identity while the list changes. */
  key: string;
  name: string;
  lat: number;
  lng: number;
  category: SpotCategory;
}

const SEARCH_DEBOUNCE_MS = 350;
const MAX_SPOTS = 100;

let stagedKeySeed = 0;

function nextKey(): string {
  stagedKeySeed += 1;
  return `staged-${stagedKeySeed}`;
}

function toStaged(spot: BatchSpotResult): StagedSpot {
  return {
    key: nextKey(),
    name: spot.name,
    lat: spot.lat,
    lng: spot.lng,
    category: SpotCategory.LANDMARK,
  };
}

/** Shared search / coordinate / Google Maps shortlink resolver used by both inputs. */
function useGeoLookup(
  enabled: boolean,
  query: string,
  client: ApiClient,
  bias: GeoPoint | null,
  onError: (message: string) => void,
): {
  results: GeoSearchResult[];
  busy: boolean;
  clearResults: () => void;
} {
  const { t } = useTranslation();
  const [results, setResults] = useState<GeoSearchResult[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!enabled || trimmed.length < 2) {
      setResults([]);
      setBusy(false);
      return;
    }

    const direct = parseMapLink(trimmed);
    if (direct.kind === 'coordinates') {
      setResults([
        {
          name: `${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)}`,
          displayName: t('omnibox.pastedCoords'),
          lat: direct.lat,
          lng: direct.lng,
          source: 'photon',
        },
      ]);
      setBusy(false);
      return;
    }

    if (direct.kind === 'shortlink') {
      let cancelled = false;
      setBusy(true);
      setResults([]);
      client
        .resolveLink(direct.url)
        .then((resolved) => {
          if (!cancelled) {
            setResults([
              {
                name: t('omnibox.resolvedLinkName'),
                displayName: t('spotModal.resolvedCoords'),
                lat: resolved.lat,
                lng: resolved.lng,
                source: 'photon',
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
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (/^https?:\/\//i.test(trimmed)) {
      setResults([]);
      setBusy(false);
      return;
    }

    let cancelled = false;
    setBusy(true);
    const timer = window.setTimeout(() => {
      client
        .searchGeo({ q: trimmed, lat: bias?.lat, lng: bias?.lng, limit: 5 })
        .then((found) => {
          if (!cancelled) {
            setResults(found);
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
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, query, client, bias, onError, t]);

  return {
    results,
    busy,
    clearResults: () => setResults([]),
  };
}

export function CreateTripModal({
  open,
  client,
  onClose,
  onCreate,
  onCreated,
  layout = 'desktop',
}: CreateTripModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [baseName, setBaseName] = useState('');
  const [basePoint, setBasePoint] = useState<GeoPoint | null>(null);
  const [spots, setSpots] = useState<StagedSpot[]>([]);
  const [spotQuery, setSpotQuery] = useState('');
  const [batchText, setBatchText] = useState('');
  const [unresolved, setUnresolved] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [addingSingle, setAddingSingle] = useState(false);
  const [baseQuery, setBaseQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reportError = useMemo(() => (message: string) => setError(message), []);

  const baseLookup = useGeoLookup(open, baseQuery, client, null, reportError);
  const spotLookup = useGeoLookup(open, spotQuery, client, basePoint, reportError);

  useEffect(() => {
    if (!open) {
      return;
    }
    setTitle('');
    setBaseName('');
    setBasePoint(null);
    setSpots([]);
    setSpotQuery('');
    setBatchText('');
    setUnresolved([]);
    setBaseQuery('');
    setError(null);
    setSubmitting(false);
  }, [open]);

  const resolveShortlink = useMemo(
    () => (url: string) =>
      client.resolveLink(url).then((resolved) => ({ lat: resolved.lat, lng: resolved.lng })),
    [client],
  );

  const searchPlace = useMemo(
    () => (q: string) =>
      client
        .searchGeo({ q, lat: basePoint?.lat, lng: basePoint?.lng, limit: 1 })
        .then((hits) => {
          const first = hits[0];
          return first ? { name: first.name, lat: first.lat, lng: first.lng } : null;
        }),
    [client, basePoint],
  );

  const appendStagedSpot = (spot: { name: string; lat: number; lng: number }): void => {
    setSpots((current) => {
      if (current.length >= MAX_SPOTS) {
        return current;
      }
      return [
        ...current,
        {
          key: nextKey(),
          name: spot.name,
          lat: spot.lat,
          lng: spot.lng,
          category: SpotCategory.LANDMARK,
        },
      ];
    });
  };

  const pickSingleSpot = (result: GeoSearchResult): void => {
    appendStagedSpot({ name: result.name, lat: result.lat, lng: result.lng });
    setSpotQuery('');
    spotLookup.clearResults();
    setError(null);
  };

  const addSingleFromInput = async (): Promise<void> => {
    const first = spotLookup.results[0];
    if (first) {
      pickSingleSpot(first);
      return;
    }
    const trimmed = spotQuery.trim();
    if (trimmed.length === 0) {
      return;
    }
    setAddingSingle(true);
    setError(null);
    try {
      const parsed = await parseBatchSpots(trimmed, {
        resolveShortlink,
        searchPlace,
        fallbackName: () => t('createTrip.fallbackSpotName', { index: spots.length + 1 }),
      });
      const added = parsed.resolved[0];
      if (added) {
        appendStagedSpot(added);
        setSpotQuery('');
        spotLookup.clearResults();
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
      setSpots((current) =>
        [...current, ...result.resolved.map(toStaged)].slice(0, MAX_SPOTS),
      );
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

  const useCurrentLocation = async (): Promise<void> => {
    setLocating(true);
    setError(null);
    try {
      const point = await requestCurrentLocation();
      setBasePoint(point);
      setBaseName(t('startingPoint.gpsName'));
      setBaseQuery('');
      baseLookup.clearResults();
    } catch (caught) {
      setError(
        caught instanceof GeolocationError
          ? translateMessage(caught.code)
          : translateMessage(MessageCode.GEO_LOCATION_UNAVAILABLE),
      );
    } finally {
      setLocating(false);
    }
  };

  const pickBase = (result: GeoSearchResult): void => {
    setBasePoint({ lat: result.lat, lng: result.lng });
    setBaseName(result.name);
    baseLookup.clearResults();
    setBaseQuery('');
  };

  const clearBase = (): void => {
    setBasePoint(null);
    setBaseName('');
    setBaseQuery('');
    baseLookup.clearResults();
  };

  const updateSpotCategory = (key: string, category: SpotCategory): void => {
    setSpots((current) =>
      current.map((spot) => (spot.key === key ? { ...spot, category } : spot)),
    );
  };

  const removeSpot = (key: string): void => {
    setSpots((current) => current.filter((spot) => spot.key !== key));
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setError(t('createTrip.titleRequired'));
      return;
    }
    const trimmedBase = baseName.trim();
    if (basePoint && trimmedBase.length === 0) {
      setError(t('createTrip.baseNameRequired'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const payload: CreateTripPayload = {
        title: trimmedTitle,
        ...(basePoint ? { baseName: trimmedBase, base: basePoint } : {}),
        spots: spots.map((spot) => ({
          name: spot.name,
          lat: spot.lat,
          lng: spot.lng,
          category: spot.category,
        })),
      };
      const created = await onCreate(payload);
      onCreated?.(created);
      onClose();
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setSubmitting(false);
    }
  };

  const sheet = layout === 'mobile';

  return (
    <Modal
      open={open}
      title={t('createTrip.title')}
      description={t('createTrip.description')}
      onClose={onClose}
      widthClass={sheet ? 'max-w-lg' : 'max-w-xl'}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-100"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form="create-trip-form"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {t('createTrip.submit')}
          </button>
        </>
      }
    >
      <form id="create-trip-form" className="space-y-3" onSubmit={(event) => void submit(event)}>
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            {t('createTrip.titleLabel')}
          </span>
          <input
            type="text"
            required
            maxLength={120}
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            placeholder={t('createTrip.titlePlaceholder')}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
          />
        </label>

        {/* -------------------------------------------------- starting point */}
        <div className="space-y-2 rounded-xl border border-brand-100 bg-brand-50/60 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-600">
              {t('startingPoint.label')}
            </p>
            {basePoint ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 ring-1 ring-emerald-100">
                <Check className="h-3 w-3" />
                {t('createTrip.locationReady')}
                <button
                  type="button"
                  onClick={clearBase}
                  aria-label={t('createTrip.clearBase')}
                  className="ml-0.5 rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ) : (
              <span className="text-[10.5px] font-medium text-slate-400">
                {t('createTrip.baseOptional')}
              </span>
            )}
          </div>

          {basePoint ? (
            <input
              type="text"
              maxLength={160}
              value={baseName}
              onChange={(event) => setBaseName(event.currentTarget.value)}
              placeholder={t('createTrip.baseNamePlaceholder')}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
            />
          ) : null}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void useCurrentLocation()}
              disabled={locating}
              className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-semibold text-brand-700 shadow-sm ring-1 ring-brand-100 transition hover:bg-brand-100 disabled:opacity-60"
            >
              {locating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Crosshair className="h-3 w-3" />}
              {t('startingPoint.useGps')}
            </button>
            <label className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={baseQuery}
                onChange={(event) => setBaseQuery(event.currentTarget.value)}
                placeholder={t('createTrip.baseSearchPlaceholder')}
                className="w-full rounded-lg border border-transparent bg-white py-1.5 pl-7 pr-7 text-[11.5px] text-slate-700 shadow-sm ring-1 ring-brand-100 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none"
              />
              {baseLookup.busy ? (
                <Spinner className="absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-brand-600" />
              ) : null}
            </label>
          </div>

          {baseLookup.results.length > 0 ? (
            <ul className="max-h-32 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 thin-scrollbar">
              {baseLookup.results.map((result, index) => (
                <li key={`${result.lat}-${result.lng}-${index}`}>
                  <button
                    type="button"
                    onClick={() => pickBase(result)}
                    className="flex w-full items-start gap-1.5 rounded-lg px-2 py-1 text-left transition hover:bg-slate-50"
                  >
                    <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-brand-600" />
                    <span className="min-w-0">
                      <span className="block truncate text-[11.5px] font-semibold text-slate-800">
                        {result.name}
                      </span>
                      <span className="block truncate text-[10.5px] text-slate-400">
                        {result.displayName}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {/* --------------------------------------------------------- spots */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              {t('createTrip.spotsLabel')}
            </p>
            <p className="text-[10.5px] font-medium tabular-nums text-slate-400">
              {t('format.spotCount', { count: spots.length })}
            </p>
          </div>

          <div className="relative">
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={spotQuery}
                  onChange={(event) => setSpotQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void addSingleFromInput();
                    }
                  }}
                  placeholder={t('createTrip.spotSearchPlaceholder')}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/15"
                />
                {spotLookup.busy ? (
                  <Spinner className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-brand-600" />
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void addSingleFromInput()}
                disabled={addingSingle || spotQuery.trim().length === 0 || spots.length >= MAX_SPOTS}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-50"
              >
                {addingSingle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                {t('createTrip.addSingleSpot')}
              </button>
            </div>

            {spotLookup.results.length > 0 ? (
              <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm thin-scrollbar">
                {spotLookup.results.map((result, index) => (
                  <li key={`${result.lat}-${result.lng}-${index}`}>
                    <button
                      type="button"
                      onClick={() => pickSingleSpot(result)}
                      className="flex w-full items-start gap-1.5 rounded-lg px-2 py-1 text-left transition hover:bg-slate-50"
                    >
                      <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-brand-600" />
                      <span className="min-w-0">
                        <span className="block truncate text-[11.5px] font-semibold text-slate-800">
                          {result.name}
                        </span>
                        <span className="block truncate text-[10.5px] text-slate-400">
                          {result.displayName}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <textarea
            rows={3}
            value={batchText}
            onChange={(event) => setBatchText(event.currentTarget.value)}
            placeholder={t('createTrip.batchPlaceholder')}
            className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-slate-800 placeholder:font-sans placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void addBatchText()}
              disabled={parsing || batchText.trim().length === 0 || spots.length >= MAX_SPOTS}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-200 disabled:opacity-50"
            >
              {parsing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
              {t('createTrip.addPasted')}
            </button>
            <p className="min-w-0 flex-1 text-[10.5px] leading-snug text-slate-400">
              {t('createTrip.batchHint')}
            </p>
          </div>

          {spots.length > 0 ? (
            <ul className="max-h-40 divide-y divide-slate-50 overflow-y-auto rounded-xl border border-slate-200 thin-scrollbar">
              {spots.map((spot, index) => (
                <li key={spot.key} className="flex items-center gap-1.5 px-2.5 py-1.5">
                  <span className="inline-flex w-4 shrink-0 justify-center text-[10px] font-semibold tabular-nums text-slate-400">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-700">
                    {spot.name}
                  </span>
                  <select
                    aria-label={t('createTrip.categoryAria', { name: spot.name })}
                    value={spot.category}
                    onChange={(event) =>
                      updateSpotCategory(spot.key, event.currentTarget.value as SpotCategory)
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
        </div>

        {error ? (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">{error}</p>
        ) : null}
      </form>
    </Modal>
  );
}

/** Staged spot shape, exported for tests that build the list directly. */
export type { StagedSpot as CreateTripStagedSpot };
