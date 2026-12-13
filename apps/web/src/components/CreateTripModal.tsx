import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Crosshair, Loader2, MapPin, Plus, Search, X } from 'lucide-react';
import {
  MessageCode,
  type GeoPoint,
  type GeoSearchResult,
  type Trip,
} from '@travel-planner/shared';
import type { ApiClient, CreateTripPayload } from '../lib/api';
import { describeApiError } from '../lib/api';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { translateMessage } from '../i18n';
import { Modal, Spinner } from './common';
import { TripSpotsEditor, useGeoLookup, type StagedTripSpot } from './TripSpotsEditor';

export interface CreateTripModalProps {
  open: boolean;
  client: ApiClient;
  onClose: () => void;
  onCreate: (payload: CreateTripPayload) => Promise<Trip>;
  onCreated?: (trip: Trip) => void;
  layout?: 'desktop' | 'mobile';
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
  const [spots, setSpots] = useState<StagedTripSpot[]>([]);
  const [locating, setLocating] = useState(false);
  const [baseQuery, setBaseQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reportError = useMemo(() => (message: string) => setError(message), []);

  const baseLookup = useGeoLookup(open, baseQuery, client, null, reportError);

  useEffect(() => {
    if (!open) {
      return;
    }
    setTitle('');
    setBaseName('');
    setBasePoint(null);
    setSpots([]);
    setBaseQuery('');
    setError(null);
    setSubmitting(false);
  }, [open]);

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
        <TripSpotsEditor
          spots={spots}
          onChange={setSpots}
          client={client}
          basePoint={basePoint}
        />

        {error ? (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">{error}</p>
        ) : null}
      </form>
    </Modal>
  );
}
