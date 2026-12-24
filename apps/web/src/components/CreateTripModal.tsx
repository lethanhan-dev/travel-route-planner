import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Crosshair, Loader2, Plus, Search, X } from 'lucide-react';
import {
  MessageCode,
  SpotCategory,
  type GeoPoint,
  type GeoSearchResult,
  type Trip,
} from '@travel-planner/shared';
import type { ApiClient, CreateTripPayload } from '../lib/api';
import { describeApiError } from '../lib/api';
import { mergeStagedSpots } from '../lib/batchSpots';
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
import type { PickedMapLocation } from '../PlannerApp';

export interface CreateTripModalProps {
  open: boolean;
  client: ApiClient;
  onClose: () => void;
  onCreate: (payload: CreateTripPayload) => Promise<Trip>;
  onCreated?: (trip: Trip) => void;
  layout?: 'desktop' | 'mobile';
  minimized?: boolean;
  pickedLocation?: PickedMapLocation | null;
  onPickBaseOnMap?: (query: string) => void;
  onPickSpotOnMap?: (query: string) => void;
}

export function CreateTripModal({
  open,
  client,
  onClose,
  onCreate,
  onCreated,
  layout = 'desktop',
  minimized = false,
  pickedLocation = null,
  onPickBaseOnMap,
  onPickSpotOnMap,
}: CreateTripModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState('');
  const [baseName, setBaseName] = useState('');
  const [basePoint, setBasePoint] = useState<GeoPoint | null>(null);
  const [spots, setSpots] = useState<StagedTripSpot[]>([]);
  const [locating, setLocating] = useState(false);
  const [baseQuery, setBaseQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastPickSeqRef = useRef(0);

  const reportError = useMemo(() => (message: string) => setError(message), []);

  const baseLookup = useGeoLookup(open, baseQuery, client, null, reportError);

  useEffect(() => {
    if (!open) {
      return;
    }
    setTitle('');
    setStartDate('');
    setBaseName('');
    setBasePoint(null);
    setSpots([]);
    setBaseQuery('');
    setError(null);
    setSubmitting(false);
  }, [open]);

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
    void baseLookup.resolveResult(result).then((resolved) => {
      if (!resolved) {
        return;
      }
      setBasePoint({ lat: resolved.lat, lng: resolved.lng });
      setBaseName(resolved.name);
      baseLookup.clearResults();
      setBaseQuery('');
    });
  };

  const clearBase = (): void => {
    setBasePoint(null);
    setBaseName('');
    setBaseQuery('');
    baseLookup.clearResults();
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
        ...(startDate ? { startDate } : {}),
        ...(basePoint ? { baseName: trimmedBase, base: basePoint } : {}),
        spots: spots.map((spot) => {
          const trimmedName = spot.name.trim();
          return {
            name: trimmedName.length > 0 ? trimmedName : t('mapPicker.defaultPickedName'),
            address: spot.address ?? null,
            lat: spot.lat,
            lng: spot.lng,
            category: spot.category,
            isCustomName: spot.isCustomName === true,
          };
        }),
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
            form="create-trip-form"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {t('createTrip.submit')}
          </button>
        </>
      }
    >
      <form id="create-trip-form" className="space-y-3" onSubmit={(event) => void submit(event)}>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-slate-700">
            {t('createTrip.titleLabel')}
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
              {t('createTrip.startDateLabel')}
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
            ariaLabel={t('createTrip.startDateLabel')}
          />
        </div>

        {/* -------------------------------------------------- starting point */}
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

        {/* --------------------------------------------------------- spots */}
        <TripSpotsEditor
          spots={spots}
          onChange={setSpots}
          client={client}
          basePoint={basePoint}
          onPickOnMap={onPickSpotOnMap}
        />

        {error ? (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">{error}</p>
        ) : null}
      </form>
    </Modal>
  );
}
