import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Crosshair, Loader2, Search, X } from 'lucide-react';
import {
  MessageCode,
  SpotCategory,
  type GeoPoint,
  type GeoSearchResult,
  type Trip,
} from '@travel-planner/shared';
import type { ApiClient, SpotPayload, UpdateTripPayload } from '../lib/api';
import { describeApiError } from '../lib/api';
import { mergeStagedSpots } from '../lib/batchSpots';
import { SPOT_CATEGORY_OPTIONS } from '../lib/categories';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { translateMessage } from '../i18n';
import { Modal, Spinner } from './common';
import { DepartureDatePicker } from './DepartureDatePicker';
import { SearchDropdown } from './SearchDropdown';
import {
  TripSpotsEditor,
  nextStagedSpotKey,
  useGeoLookup,
  type StagedTripSpot,
} from './TripSpotsEditor';
import type { TripSpotsDiff } from '../hooks/useTripPlanner';
import type { PickedMapLocation } from '../PlannerApp';

export interface EditTripModalProps {
  open: boolean;
  trip: Trip | null;
  client: ApiClient;
  onClose: () => void;
  onSave: (tripId: string, payload: UpdateTripPayload, spotDiff: TripSpotsDiff) => Promise<Trip>;
  minimized?: boolean;
  pickedLocation?: PickedMapLocation | null;
  onPickBaseOnMap?: (query: string) => void;
  onPickSpotOnMap?: (query: string) => void;
}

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
  minimized = false,
  pickedLocation = null,
  onPickBaseOnMap,
  onPickSpotOnMap,
}: EditTripModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [basePoint, setBasePoint] = useState<GeoPoint | null>(null);
  const [baseName, setBaseName] = useState('');
  const [baseQuery, setBaseQuery] = useState('');
  const [spots, setSpots] = useState<StagedTripSpot[]>([]);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastPickSeqRef = useRef(0);

  const reportError = useMemo(() => (message: string) => setError(message), []);

  const baseLookup = useGeoLookup(open, baseQuery, client, basePoint, reportError);

  useEffect(() => {
    if (!open || !trip) {
      return;
    }
    setTitle(trip.title);
    setDescription(trip.description ?? '');
    setStartDate(trip.startDate ?? '');
    setBaseName(trip.baseName ?? '');
    setBaseQuery('');
    setError(null);
    setSpots(
      [...trip.spots]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((spot) => ({
          key: nextStagedSpotKey(),
          id: spot.id,
          name: spot.name,
          address: spot.address ?? null,
          lat: spot.lat,
          lng: spot.lng,
          category: normalizeCategory(spot.category),
          isCustomName: spot.isCustomName === true,
        })),
    );
    setBasePoint(
      typeof trip.baseLat === 'number' && typeof trip.baseLng === 'number'
        ? { lat: trip.baseLat, lng: trip.baseLng }
        : null,
    );
  }, [open, trip]);

  useEffect(() => {
    if (!open || !pickedLocation) {
      return;
    }
    if (pickedLocation.seq === lastPickSeqRef.current) {
      return;
    }
    lastPickSeqRef.current = pickedLocation.seq;
    if (pickedLocation.target.endsWith('Base')) {
      setBasePoint(pickedLocation.point);
      setBaseName(
        (current) =>
          current.trim() || pickedLocation.initialName || t('mapPicker.defaultPickedName'),
      );
      setBaseQuery('');
      baseLookup.clearResults();
    } else {
      const staged: StagedTripSpot = {
        key: nextStagedSpotKey(),
        name: pickedLocation.initialName || t('mapPicker.defaultPickedName'),
        lat: pickedLocation.point.lat,
        lng: pickedLocation.point.lng,
        category: SpotCategory.LANDMARK,
        isCustomName: true,
      };
      setSpots((current) => mergeStagedSpots(current, [staged]).spots);
    }
  }, [open, pickedLocation, baseLookup, t]);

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
    void baseLookup.resolveResult(result).then((resolved) => {
      if (!resolved) {
        return;
      }
      setBasePoint({ lat: resolved.lat, lng: resolved.lng });
      setBaseName(resolved.name);
      setBaseQuery('');
      baseLookup.clearResults();
    });
  };

  const clearBase = (): void => {
    setBasePoint(null);
    setBaseName('');
    setBaseQuery('');
    baseLookup.clearResults();
  };

  const computeSpotDiff = (): TripSpotsDiff => {
    const previousById = new Map(trip?.spots.map((spot) => [spot.id, spot]) ?? []);
    const currentIds = new Set<string>();
    const added: SpotPayload[] = [];
    const updatedCategories: Array<{ id: string; category: SpotCategory }> = [];
    const updatedNames: Array<{ id: string; name: string }> = [];

    for (const staged of spots) {
      if (staged.id) {
        currentIds.add(staged.id);
        const previous = previousById.get(staged.id);
        if (previous && previous.category !== staged.category) {
          updatedCategories.push({ id: staged.id, category: staged.category });
        }
        const trimmedName = staged.name.trim();
        if (
          staged.isCustomName === true &&
          trimmedName.length > 0 &&
          previous &&
          trimmedName !== previous.name
        ) {
          updatedNames.push({ id: staged.id, name: trimmedName });
        }
      } else {
        const trimmedName = staged.name.trim();
        added.push({
          name: trimmedName.length > 0 ? trimmedName : t('mapPicker.defaultPickedName'),
          address: staged.address ?? null,
          lat: staged.lat,
          lng: staged.lng,
          category: staged.category,
          isCustomName: staged.isCustomName === true,
        });
      }
    }

    const removedIds = (trip?.spots ?? [])
      .filter((spot) => !currentIds.has(spot.id))
      .map((spot) => spot.id);

    return { added, removedIds, updatedCategories, updatedNames };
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
          startDate: startDate || null,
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
      minimized={minimized}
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

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              {t('editTrip.startDateLabel')}
            </span>
            {startDate ? (
              <button
                type="button"
                onClick={() => setStartDate('')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 transition hover:underline"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                {t('itinerary.clearDate')}
              </button>
            ) : null}
          </div>
          <DepartureDatePicker
            value={startDate || null}
            onChange={(next) => setStartDate(next ?? '')}
            variant="field"
            ariaLabel={t('editTrip.startDateLabel')}
          />
        </div>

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
            <p className="text-xs font-semibold text-brand-700">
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
              {baseLookup.busy ? (
                <Spinner className="absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-brand-600" />
              ) : null}
            </label>
          </div>

          <SearchDropdown
            inline
            results={baseLookup.results}
            query={baseQuery}
            settled={!baseLookup.busy && baseLookup.settledQuery === baseQuery.trim()}
            base={basePoint}
            onSelect={pickBase}
            onPickOnMap={onPickBaseOnMap}
            onPasteQuery={(text) => setBaseQuery(text)}
            onClipboardError={setError}
          />
        </div>

        <TripSpotsEditor
          spots={spots}
          onChange={setSpots}
          client={client}
          basePoint={basePoint}
          onPickOnMap={onPickSpotOnMap}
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
