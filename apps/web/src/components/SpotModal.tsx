import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  ChevronDown,
  Crosshair,
  Loader2,
  Lock,
  MapPin,
  Search,
  Trash2,
} from 'lucide-react';
import {
  MAX_TRIP_DAYS,
  MessageCode,
  SpotCategory,
  isValidDayNumber,
  parseMapLink,
  type GeoPoint,
  type GeoSearchResult,
  type Spot,
} from '@travel-planner/shared';
import type { ApiClient } from '../lib/api';
import { describeApiError } from '../lib/api';
import { findDuplicateSpot } from '../lib/batchSpots';
import { SPOT_CATEGORY_OPTIONS } from '../lib/categories';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { createPlacesSessionToken, resolveSearchResult } from '../lib/placesSession';
import { translateMessage } from '../i18n';
import { Modal, Spinner } from './common';
import { formatDayChipLabel } from './DayFilterBar';
import { OpeningHoursBadge } from './OpeningHoursBadge';
import { SearchDropdown } from './SearchDropdown';
import type { BaseDraft, ClusterPreview, SpotDraft } from '../hooks/useTripPlanner';
import type { PickedMapLocation } from '../PlannerApp';

export type SpotModalMode = 'create' | 'edit' | 'base';

export interface SpotModalProps {
  mode: SpotModalMode;
  open: boolean;
  client: ApiClient;
  spot?: Spot | null;
  baseName?: string | null;
  base?: { lat: number; lng: number } | null;
  /** Prefills a brand-new spot (map pin or omnibox pick). */
  initialPoint?: { lat: number; lng: number } | null;
  initialName?: string | null;
  /** Prefills full address for a brand-new spot (omnibox/search pick). */
  initialAddress?: string | null;
  /** Prefills opening hours for a brand-new spot (omnibox/POI pick). */
  initialOpeningHours?: string | null;
  initialIsCustomName?: boolean;
  onClose: () => void;
  onCreate: (draft: SpotDraft) => Promise<Spot | null>;
  onUpdate: (spotId: string, draft: SpotDraft) => Promise<Spot | null>;
  onSaveBase: (draft: BaseDraft) => Promise<void>;
  onDelete?: (spotId: string) => Promise<void>;
  layout?: 'desktop' | 'mobile';
  previewCluster?: (draft: {
    id?: string;
    lat: number;
    lng: number;
    category?: SpotCategory;
    manualClusterId?: string | null;
  }) => ClusterPreview | null;
  minimized?: boolean;
  pickedLocation?: PickedMapLocation | null;
  onPickOnMap?: (query: string) => void;
  existingSpots?: readonly Spot[] | null;
  onFocusExistingSpot?: (spotId: string) => void;
  days?: readonly number[];
  startDate?: string | null;
  initialDayNumber?: number | null;
  onAddDay?: () => number;
}

const SEARCH_DEBOUNCE_MS = 450;

interface FormState {
  name: string;
  address: string;
  lat: string;
  lng: string;
  category: SpotCategory;
  notes: string;
  openingHours: string;
  isCustomName: boolean;
  dayNumber: number | null;
}

type LookupResult = GeoSearchResult & { isCustomName?: boolean; hasRealAddress?: boolean };

function toForm(spot: Spot | null | undefined): FormState {
  return {
    name: spot?.name ?? '',
    address: spot?.address ?? '',
    lat: spot ? String(spot.lat) : '',
    lng: spot ? String(spot.lng) : '',
    category: normalizeCategory(spot?.category),
    notes: spot?.notes ?? '',
    openingHours: spot?.openingHours ?? '',
    isCustomName: spot ? spot.isCustomName === true : true,
    dayNumber: isValidDayNumber(spot?.dayNumber) ? spot.dayNumber : null,
  };
}

function toDraftForm(
  point: { lat: number; lng: number } | null | undefined,
  name: string | null | undefined,
  fallback: FormState,
  initialOpeningHours: string | null = null,
  initialIsCustomName = true,
  initialAddress: string | null = null,
): FormState {
  const openingHours = initialOpeningHours ?? fallback.openingHours;
  const address = initialAddress ?? fallback.address;
  if (!point) {
    return {
      ...fallback,
      name: name ?? fallback.name,
      address,
      openingHours,
      isCustomName: initialIsCustomName,
    };
  }
  return {
    ...fallback,
    name: name ?? fallback.name,
    address,
    lat: String(point.lat),
    lng: String(point.lng),
    openingHours,
    isCustomName: initialIsCustomName,
  };
}

function toBaseForm(baseName: string | null | undefined, base: { lat: number; lng: number } | null | undefined): FormState {
  return {
    name: baseName ?? '',
    address: '',
    lat: base ? String(base.lat) : '',
    lng: base ? String(base.lng) : '',
    category: SpotCategory.LODGING,
    notes: '',
    openingHours: '',
    isCustomName: true,
    dayNumber: null,
  };
}

function normalizeCategory(value: SpotCategory | string | null | undefined): SpotCategory {
  const options = SPOT_CATEGORY_OPTIONS.map((option) => option.value);
  return options.find((candidate) => candidate === value) ?? SpotCategory.LANDMARK;
}

export function SpotModal({
  mode,
  open,
  client,
  spot,
  baseName,
  base,
  initialPoint = null,
  initialName = null,
  initialAddress = null,
  initialOpeningHours = null,
  initialIsCustomName = true,
  onClose,
  onCreate,
  onUpdate,
  onSaveBase,
  onDelete,
  layout = 'desktop',
  previewCluster,
  minimized = false,
  pickedLocation = null,
  onPickOnMap,
  existingSpots = null,
  onFocusExistingSpot,
  days = [],
  startDate = null,
  initialDayNumber = null,
  onAddDay,
}: SpotModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [form, setForm] = useState<FormState>(() => toForm(spot));
  const [extraDays, setExtraDays] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LookupResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [settledQuery, setSettledQuery] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [locating, setLocating] = useState(false);
  const lastPickSeqRef = useRef(0);
  const sessionTokenRef = useRef<string>(createPlacesSessionToken());

  const pickedFromMap = mode === 'create' && initialPoint !== null;

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setQuery('');
    setResults([]);
    setSettledQuery('');
    setShowManual(false);
    setExtraDays([]);
    if (mode === 'base') {
      setForm(toBaseForm(baseName, base));
      return;
    }
    if (mode === 'create') {
      setForm(
        toDraftForm(
          initialPoint,
          initialName,
          toForm(null),
          initialOpeningHours,
          initialIsCustomName,
          initialAddress,
        ),
      );
      return;
    }
    const resolvedDay = initialDayNumber ?? spot?.dayNumber ?? null;
    setForm({
      ...toForm(spot),
      dayNumber: isValidDayNumber(resolvedDay) ? resolvedDay : null,
    });
  }, [
    open,
    mode,
    spot,
    baseName,
    base,
    initialPoint,
    initialName,
    initialAddress,
    initialOpeningHours,
    initialIsCustomName,
    initialDayNumber,
  ]);

  useEffect(() => {
    if (!open || !pickedLocation) {
      return;
    }
    if (pickedLocation.seq === lastPickSeqRef.current) {
      return;
    }
    lastPickSeqRef.current = pickedLocation.seq;
    setForm((current) => ({
      ...current,
      lat: String(pickedLocation.point.lat),
      lng: String(pickedLocation.point.lng),
      name: current.name.trim().length > 0 ? current.name : pickedLocation.initialName || '',
      address: '',
      isCustomName: true,
    }));
    setQuery('');
    setResults([]);
  }, [open, pickedLocation]);

  const useCurrentLocation = async (): Promise<void> => {
    setLocating(true);
    setError(null);
    try {
      const point: GeoPoint = await requestCurrentLocation();
      setForm((current) => ({
        ...current,
        lat: String(point.lat),
        lng: String(point.lng),
        name: mode === 'base' ? t('startingPoint.gpsName') : current.name,
      }));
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

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([]);
      setSearching(false);
      setResolving(false);
      setSettledQuery('');
      return undefined;
    }
    const trimmed = query.trim();
    const direct = parseMapLink(trimmed);
    let cancelled = false;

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
      setSettledQuery(trimmed);
    }

    if (direct.kind === 'shortlink') {
      setResolving(true);
      setSettledQuery('');
      client
        .resolveLink(direct.url)
        .then((resolved) => {
          if (!cancelled) {
            setResults([
              {
                name: resolved.name ?? `${resolved.lat.toFixed(5)}, ${resolved.lng.toFixed(5)}`,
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
            setError(describeApiError(caught));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setResolving(false);
            setSettledQuery(trimmed);
          }
        });

      return () => {
        cancelled = true;
        setResolving(false);
      };
    }

    if (direct.kind === 'unsupported' && !/^https?:\/\//i.test(trimmed)) {
      if (trimmed.length < 3) {
        setResults([]);
        setSearching(false);
        setSettledQuery('');
        return undefined;
      }
      const controller = new AbortController();
      setSearching(true);
      setSettledQuery('');
      const timer = window.setTimeout(() => {
        client
          .searchGeo(
            {
              q: trimmed,
              lat: base?.lat,
              lng: base?.lng,
              limit: 6,
              sessionToken: sessionTokenRef.current,
            },
            controller.signal,
          )
          .then((found) => {
            if (!cancelled) {
              setResults(
                found.map((entry) => ({ ...entry, isCustomName: false, hasRealAddress: true })),
              );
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
              setSettledQuery(trimmed);
            }
          });
      }, SEARCH_DEBOUNCE_MS);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
        controller.abort();
        setSearching(false);
      };
    }

    setSettledQuery(trimmed);
    return undefined;
  }, [query, open, client, base, t]);

  const parsed = useMemo(() => parseMapLink(`${form.lat},${form.lng}`), [form.lat, form.lng]);

  const dayOptions = useMemo(() => {
    const set = new Set<number>();
    for (const day of days) {
      if (isValidDayNumber(day)) {
        set.add(day);
      }
    }
    for (const day of extraDays) {
      if (isValidDayNumber(day)) {
        set.add(day);
      }
    }
    if (isValidDayNumber(form.dayNumber)) {
      set.add(form.dayNumber);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [days, extraDays, form.dayNumber]);
  const maxVisitDay = dayOptions.reduce((max, day) => Math.max(max, day), 0);
  const canAddVisitDay = maxVisitDay < MAX_TRIP_DAYS;

  const addVisitDay = (): void => {
    if (!canAddVisitDay) {
      return;
    }
    const next = onAddDay
      ? onAddDay()
      : Math.min(MAX_TRIP_DAYS, Math.max(1, maxVisitDay) + 1);
    if (!isValidDayNumber(next)) {
      return;
    }
    setExtraDays((current) => (current.includes(next) ? current : [...current, next]));
    setForm((current) => ({ ...current, dayNumber: next }));
  };

  const validCoordinates = parsed.kind === 'coordinates';
  const predicted =
    mode !== 'base' && parsed.kind === 'coordinates' && previewCluster
      ? previewCluster({
          id: mode === 'edit' ? spot?.id : undefined,
          lat: parsed.lat,
          lng: parsed.lng,
          category: form.category,
          manualClusterId: mode === 'edit' ? (spot?.manualClusterId ?? null) : null,
        })
      : null;
  const title =
    mode === 'base'
      ? t('spotModal.titleBase')
      : mode === 'create'
        ? t('spotModal.titleCreate')
        : t('spotModal.titleEdit');
  const submitLabel =
    mode === 'base'
      ? t('spotModal.submitBase')
      : mode === 'create'
        ? t('spotModal.submitCreate')
        : t('spotModal.submitEdit');

  const duplicateSpot =
    mode === 'create' &&
    parsed.kind === 'coordinates' &&
    existingSpots &&
    existingSpots.length > 0
      ? findDuplicateSpot(existingSpots, { name: form.name, lat: parsed.lat, lng: parsed.lng })
      : null;
  const nameLocked = mode !== 'base' && !form.isCustomName;

  const applyResult = (result: LookupResult): void => {
    const activeToken = sessionTokenRef.current;
    sessionTokenRef.current = createPlacesSessionToken();

    const commit = (resolved: LookupResult): void => {
      const isRawCoordName = parseMapLink(resolved.name).kind === 'coordinates';
      const resultIsCustom = resolved.isCustomName === true || isRawCoordName;
      const nextAddress =
        !resultIsCustom && resolved.hasRealAddress && resolved.displayName.trim().length > 0
          ? resolved.displayName.trim()
          : '';
      setForm((current) => ({
        ...current,
        // Adopt the searched name unless the user only picked raw pasted
        // coordinates / a coordinate-only shortlink and had already typed a name.
        name:
          !isRawCoordName || mode === 'base' || current.name.trim().length === 0
            ? resolved.name
            : current.name,
        address: nextAddress,
        lat: String(resolved.lat),
        lng: String(resolved.lng),
        openingHours: !isRawCoordName
          ? (resolved.openingHours?.trim() || '')
          : current.openingHours,
        isCustomName: mode === 'base' ? true : resultIsCustom,
      }));
      if (mode !== 'base' && !resultIsCustom) {
        setShowManual(false);
      }
      setResults([]);
      setQuery('');
    };

    if (!result.pendingDetails || !result.placeId) {
      commit(result);
      return;
    }

    setResolving(true);
    setError(null);
    void resolveSearchResult(client, result, activeToken)
      .then((resolved) => {
        commit(resolved);
      })
      .catch((caught: unknown) => {
        setError(describeApiError(caught));
      })
      .finally(() => {
        setResolving(false);
      });
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (parsed.kind !== 'coordinates') {
      setError(t('spotModal.errors.invalidCoords'));
      return;
    }
    if (form.name.trim().length === 0) {
      setError(
        mode === 'base'
          ? t('spotModal.errors.hotelNameRequired')
          : t('spotModal.errors.spotNameRequired'),
      );
      return;
    }
    const lat = parsed.lat;
    const lng = parsed.lng;
    setSaving(true);
    setError(null);
    try {
      if (mode === 'base') {
        await onSaveBase({ name: form.name.trim(), lat, lng });
      } else if (mode === 'create') {
        const created = await onCreate({
          name: form.name.trim(),
          address: form.address.trim() || null,
          lat,
          lng,
          category: form.category,
          notes: form.notes,
          openingHours: form.openingHours.trim() || null,
          isCustomName: form.isCustomName,
          dayNumber: form.dayNumber,
        });
        if (!created) {
          setError(t('spotModal.errors.saveSpotFailed'));
          return;
        }
      } else if (spot) {
        const updated = await onUpdate(spot.id, {
          name: form.name.trim(),
          address: form.address.trim() || null,
          lat,
          lng,
          category: form.category,
          notes: form.notes,
          openingHours: form.openingHours.trim() || null,
          isCustomName: form.isCustomName,
          dayNumber: form.dayNumber,
        });
        if (!updated) {
          setError(t('spotModal.errors.saveChangesFailed'));
          return;
        }
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const onRemove = async (): Promise<void> => {
    if (!spot || !onDelete) {
      return;
    }
    setSaving(true);
    try {
      await onDelete(spot.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const sheet = layout === 'mobile';

  return (
    <Modal
      open={open}
      title={title}
      description={
        mode === 'base'
          ? t('spotModal.descBase')
          : t('spotModal.descSpot')
      }
      onClose={onClose}
      widthClass={sheet ? 'max-w-lg' : 'max-w-lg'}
      minimized={minimized}
      footer={
        <>
          {mode === 'edit' && onDelete && spot ? (
            <button
              type="button"
              onClick={() => void onRemove()}
              disabled={saving}
              className="mr-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('common.delete')}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form="spot-modal-form"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {submitLabel}
          </button>
        </>
      }
    >
      <form id="spot-modal-form" className="space-y-3" onSubmit={(event) => void onSubmit(event)}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder={t('omnibox.placeholder')}
            className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 py-2 pl-9 pr-9 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
          {searching || resolving ? (
            <Spinner className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-600" />
          ) : null}
        </div>

        <SearchDropdown
          inline
          results={results}
          query={query}
          settled={!searching && !resolving && settledQuery === query.trim()}
          base={base}
          onSelect={applyResult}
          onPickOnMap={onPickOnMap}
          onPasteQuery={(text) => setQuery(text)}
          onClipboardError={setError}
        />

        <div className="block">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              {mode === 'base' ? t('spotModal.hotelNameLabel') : t('spotModal.spotNameLabel')}
            </span>
            {nameLocked ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Lock className="h-3 w-3" aria-hidden="true" />
                {t('spotModal.fromMapReadOnly')}
              </span>
            ) : mode !== 'base' ? (
              <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10.5px] font-semibold text-brand-700">
                {t('spotModal.customNameBadge')}
              </span>
            ) : null}
          </div>
          {nameLocked ? (
            <div
              role="textbox"
              aria-readonly="true"
              aria-label={t('spotModal.spotNameLabel')}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-100/80 px-3 py-2 text-sm font-medium text-slate-700"
            >
              <span className="min-w-0 flex-1 truncate">{form.name}</span>
              <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            </div>
          ) : (
            <input
              type="text"
              required
              maxLength={160}
              value={form.name}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setForm((current) => ({ ...current, name: value }));
              }}
              placeholder={mode === 'base' ? t('spotModal.hotelNamePlaceholder') : t('spotModal.spotNamePlaceholder')}
              className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            />
          )}
        </div>

        {mode === 'base' ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void useCurrentLocation()}
              disabled={locating}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11.5px] font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
            >
              {locating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Crosshair className="h-3.5 w-3.5" />}
              {t('startingPoint.useGps')}
            </button>
            <button
              type="button"
              onClick={() => setShowManual((current) => !current)}
              aria-expanded={showManual}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11.5px] font-semibold text-slate-600 transition hover:bg-slate-50"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition ${showManual ? 'rotate-180' : ''}`} />
              {t('spotModal.manualCoordsToggle')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={nameLocked}
            onClick={() => setShowManual((current) => !current)}
            aria-expanded={showManual && !nameLocked}
            title={nameLocked ? t('spotModal.fromMapReadOnly') : undefined}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11.5px] font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400"
          >
            {nameLocked ? (
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className={`h-3.5 w-3.5 transition ${showManual ? 'rotate-180' : ''}`} />
            )}
            {t('spotModal.manualCoordsToggle')}
          </button>
        )}

        {showManual && !nameLocked ? (
          <div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-700">{t('spotModal.latLabel')}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={form.lat}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setForm((current) => ({
                      ...current,
                      lat: value,
                      ...(mode !== 'base' ? { isCustomName: true } : {}),
                    }));
                  }}
                  placeholder="11.9404"
                  className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-sm font-medium tabular-nums text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-700">{t('spotModal.lngLabel')}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={form.lng}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setForm((current) => ({
                      ...current,
                      lng: value,
                      ...(mode !== 'base' ? { isCustomName: true } : {}),
                    }));
                  }}
                  placeholder="108.4419"
                  className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-sm font-medium tabular-nums text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </label>
            </div>
            {mode !== 'base' && validCoordinates && predicted ? (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-emerald-800">
                <span className="shrink-0">{t('spotModal.predictedCluster')}</span>
                <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-slate-800 ring-1 ring-emerald-200/80">
                  <span
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                    style={{ background: predicted.color }}
                  >
                    {predicted.badge}
                  </span>
                  <span className="truncate">{predicted.name}</span>
                </span>
              </div>
            ) : null}
          </div>
        ) : (
          <div
            className={`rounded-xl px-3 py-2 ring-1 ${
              validCoordinates
                ? 'bg-emerald-50 ring-emerald-100'
                : 'bg-slate-50 ring-slate-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {validCoordinates ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              ) : (
                <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
              <p
                className={`min-w-0 flex-1 truncate text-[11.5px] font-semibold ${
                  validCoordinates ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {validCoordinates
                  ? t(pickedFromMap ? 'spotModal.pickedFromMap' : 'spotModal.coordsReady')
                  : mode === 'base'
                    ? t('spotModal.noCoordsYet')
                    : t('spotModal.noCoordsYetSpot')}
              </p>
              {!nameLocked ? (
                <button
                  type="button"
                  onClick={() => setShowManual(true)}
                  className={`shrink-0 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold underline underline-offset-2 transition ${
                    validCoordinates
                      ? 'text-emerald-700 decoration-emerald-300 hover:text-emerald-800'
                      : 'text-slate-600 decoration-slate-300 hover:text-slate-800'
                  }`}
                >
                  {t('common.edit')}
                </button>
              ) : null}
            </div>
            {validCoordinates && predicted ? (
              <div className="mt-1.5 flex items-center gap-1.5 border-t border-emerald-200/70 pt-1.5 text-[11.5px] text-emerald-800">
                <span className="shrink-0">{t('spotModal.predictedCluster')}</span>
                <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-slate-800 ring-1 ring-emerald-200/80">
                  <span
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                    style={{ background: predicted.color }}
                  >
                    {predicted.badge}
                  </span>
                  <span className="truncate">{predicted.name}</span>
                </span>
              </div>
            ) : null}
          </div>
        )}

        {duplicateSpot ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <span className="min-w-0 flex-1">
              {t('searchFallback.duplicateWarning', { name: duplicateSpot.name })}
            </span>
            {onFocusExistingSpot ? (
              <button
                type="button"
                onClick={() => onFocusExistingSpot(duplicateSpot.id)}
                className="shrink-0 rounded-lg border border-amber-200 bg-white px-2 py-1 text-[11px] font-semibold text-amber-800 transition hover:bg-amber-100"
              >
                {t('searchFallback.viewExistingSpot')}
              </button>
            ) : null}
          </div>
        ) : null}

        {mode !== 'base' ? (
          <div>
            <span className="mb-1 block text-xs font-semibold text-slate-700">{t('spotModal.categoryLabel')}</span>
            <div className="flex flex-wrap gap-1.5">
              {SPOT_CATEGORY_OPTIONS.map((option) => {
                const active = option.value === form.category;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setForm((current) => ({ ...current, category: option.value }))}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >
                    {t(option.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {mode !== 'base' ? (
          <div>
            <span className="mb-1 block text-xs font-semibold text-slate-700">
              {t('itinerary.visitDayLabel')}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setForm((current) => ({ ...current, dayNumber: null }))}
                aria-pressed={form.dayNumber === null}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  form.dayNumber === null
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t('itinerary.unscheduled')}
              </button>
              {dayOptions.map((day) => {
                const active = form.dayNumber === day;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setForm((current) => ({ ...current, dayNumber: day }))}
                    aria-pressed={active}
                    title={formatDayChipLabel(day, startDate, 'mobile', t)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t('itinerary.dayShortBadge', { day })}
                  </button>
                );
              })}
              {canAddVisitDay ? (
                <button
                  type="button"
                  onClick={addVisitDay}
                  className="rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
                >
                  {t('itinerary.addDayShort')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {mode !== 'base' && form.openingHours.trim().length > 0 ? (
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">{t('hours.label')}</span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Lock className="h-3 w-3" aria-hidden="true" />
                {t('hours.readOnly')}
              </span>
            </div>
            <div className="rounded-xl border border-slate-200/90 bg-slate-50 px-3 py-2.5 select-text">
              <OpeningHoursBadge openingHours={form.openingHours} size="sm" />
            </div>
          </div>
        ) : null}

        {mode !== 'base' ? (
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-700">{t('spotModal.notesLabel')}</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={form.notes}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setForm((current) => ({ ...current, notes: value }));
              }}
              placeholder={t('spotModal.notesPlaceholder')}
              className="w-full resize-none rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            />
          </label>
        ) : null}

        {error ? (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">{error}</p>
        ) : null}
      </form>
    </Modal>
  );
}
