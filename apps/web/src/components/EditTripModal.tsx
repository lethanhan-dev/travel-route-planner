import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Crosshair, Loader2, MapPin, Search, X } from 'lucide-react';
import {
  MessageCode,
  SpotCategory,
  parseMapLink,
  type GeoPoint,
  type GeoSearchResult,
  type Trip,
} from '@travel-planner/shared';
import type { ApiClient, SpotPayload, UpdateTripPayload } from '../lib/api';
import { describeApiError } from '../lib/api';
import { SPOT_CATEGORY_OPTIONS } from '../lib/categories';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { translateMessage } from '../i18n';
import { Modal, Spinner } from './common';
import {
  TripSpotsEditor,
  nextStagedSpotKey,
  type StagedTripSpot,
} from './TripSpotsEditor';
import type { TripSpotsDiff } from '../hooks/useTripPlanner';

export interface EditTripModalProps {
  open: boolean;
  trip: Trip | null;
  client: ApiClient;
  onClose: () => void;
  onSave: (tripId: string, payload: UpdateTripPayload, spotDiff: TripSpotsDiff) => Promise<Trip>;
}

const SEARCH_DEBOUNCE_MS = 350;

function normalizeCategory(value: SpotCategory | string | null | undefined): SpotCategory {
  return (
    SPOT_CATEGORY_OPTIONS.find((option) => option.value === value)?.value ??
    SpotCategory.LANDMARK
  );
}

/** Edits trip title, description, starting point and the spot list. */
export function EditTripModal({
  open,
  trip,
  client,
  onClose,
  onSave,
}: EditTripModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [basePoint, setBasePoint] = useState<GeoPoint | null>(null);
  const [baseName, setBaseName] = useState('');
  const [baseQuery, setBaseQuery] = useState('');
  const [spots, setSpots] = useState<StagedTripSpot[]>([]);
  const [results, setResults] = useState<GeoSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !trip) {
      return;
    }
    setTitle(trip.title);
    setDescription(trip.description ?? '');
    setBaseName(trip.baseName ?? '');
    setBaseQuery('');
    setResults([]);
    setError(null);
    setSpots(
      [...trip.spots]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((spot) => ({
          key: nextStagedSpotKey(),
          id: spot.id,
          name: spot.name,
          lat: spot.lat,
          lng: spot.lng,
          category: normalizeCategory(spot.category),
        })),
    );
    setBasePoint(
      typeof trip.baseLat === 'number' && typeof trip.baseLng === 'number'
        ? { lat: trip.baseLat, lng: trip.baseLng }
        : null,
    );
  }, [open, trip]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const trimmed = baseQuery.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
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
      setSearching(false);
      return;
    }

    if (direct.kind === 'shortlink') {
      let cancelled = false;
      setSearching(true);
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
            setError(describeApiError(caught));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setSearching(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (/^https?:\/\//i.test(trimmed)) {
      setResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      client
        .searchGeo({
          q: trimmed,
          lat: basePoint?.lat,
          lng: basePoint?.lng,
          limit: 6,
        })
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
            setSearching(false);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, baseQuery, basePoint, client, t]);

  const useCurrentLocation = useCallback(async () => {
    setLocating(true);
    try {
      const point: GeoPoint = await requestCurrentLocation();
      setBasePoint(point);
      setBaseName(t('startingPoint.gpsName'));
    } catch (caught) {
      setError(
        caught instanceof GeolocationError
          ? translateMessage(caught.code)
          : translateMessage(MessageCode.GEO_LOCATION_UNAVAILABLE),
      );
    } finally {
      setLocating(false);
    }
  }, [t]);

  const pickBase = (result: GeoSearchResult): void => {
    setBasePoint({ lat: result.lat, lng: result.lng });
    setBaseName(result.name);
    setBaseQuery('');
    setResults([]);
  };

  const clearBase = (): void => {
    setBasePoint(null);
    setBaseName('');
    setBaseQuery('');
    setResults([]);
  };

  const computeSpotDiff = (): TripSpotsDiff => {
    const previousById = new Map(trip?.spots.map((spot) => [spot.id, spot]) ?? []);
    const currentIds = new Set<string>();
    const added: SpotPayload[] = [];
    const updatedCategories: Array<{ id: string; category: SpotCategory }> = [];

    for (const staged of spots) {
      if (staged.id) {
        currentIds.add(staged.id);
        const previous = previousById.get(staged.id);
        if (previous && previous.category !== staged.category) {
          updatedCategories.push({ id: staged.id, category: staged.category });
        }
      } else {
        added.push({
          name: staged.name,
          lat: staged.lat,
          lng: staged.lng,
          category: staged.category,
        });
      }
    }

    const removedIds = (trip?.spots ?? [])
      .filter((spot) => !currentIds.has(spot.id))
      .map((spot) => spot.id);

    return { added, removedIds, updatedCategories };
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!trip) {
      return;
    }
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setError(t('editTrip.titleRequired'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSave(
        trip.id,
        {
          title: trimmedTitle,
          description: description.trim(),
          baseName: basePoint ? (baseName.trim().length > 0 ? baseName.trim() : null) : null,
          base: basePoint,
        },
        computeSpotDiff(),
      );
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : describeApiError(caught));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t('editTrip.title')}
      description={t('editTrip.description')}
      widthClass="max-w-lg"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form="edit-trip-form"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {t('common.saveChanges')}
          </button>
        </>
      }
    >
      <form id="edit-trip-form" className="space-y-3" onSubmit={(event) => void submit(event)}>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-slate-700">
            {t('editTrip.titleLabel')}
          </span>
          <input
            type="text"
            required
            maxLength={120}
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            placeholder={t('createTrip.titlePlaceholder')}
            className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-slate-700">
            {t('editTrip.descriptionLabel')}
          </span>
          <textarea
            rows={2}
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
            placeholder={t('editTrip.descriptionPlaceholder')}
            className="w-full resize-none rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-sm font-medium leading-relaxed text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </label>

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
              <span className="text-[10.5px] font-normal text-slate-400">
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
              className="w-full rounded-xl border border-slate-300/90 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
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
                className="w-full rounded-lg border border-slate-300/90 bg-slate-50/70 py-1.5 pl-7 pr-7 text-[11.5px] font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
              {searching ? (
                <Spinner className="absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-brand-600" />
              ) : null}
            </label>
          </div>

          {results.length > 0 ? (
            <ul className="max-h-32 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 thin-scrollbar">
              {results.map((result, index) => (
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

        <TripSpotsEditor
          spots={spots}
          onChange={setSpots}
          client={client}
          basePoint={basePoint}
        />

        {error ? (
          <p className="rounded-xl bg-rose-50 px-3 py-2 text-[11.5px] font-medium text-rose-700 ring-1 ring-rose-200">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
