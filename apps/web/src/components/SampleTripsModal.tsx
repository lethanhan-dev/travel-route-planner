import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LocateFixed, Sparkles } from 'lucide-react';
import {
  MessageCode,
  recommendSampleTrip,
  SAMPLE_TRIP_TEMPLATES,
  type SampleTripRecommendation,
  type SampleTripRegion,
  type SampleTripTemplateId,
} from '@travel-planner/shared';
import type { ToastKind } from '../hooks/useTripPlanner';
import { formatKm } from '../lib/format';
import { GeolocationError, requestCurrentLocation, type UserLocation } from '../lib/geolocation';
import { translateMessage } from '../i18n';
import { Modal, Spinner } from './common';

export interface SampleTripsModalProps {
  open: boolean;
  layout?: 'desktop' | 'mobile';
  userLocation: UserLocation | null;
  onUserLocationChange: (location: UserLocation) => void;
  busy?: boolean;
  onSelectTemplate: (templateId: SampleTripTemplateId) => void | Promise<void>;
  onNotify: (message: string, kind?: ToastKind) => void;
  onClose: () => void;
}

type RegionFilter = SampleTripRegion | 'all';

export function SampleTripsModal({
  open,
  layout = 'desktop',
  userLocation,
  onUserLocationChange,
  busy = false,
  onSelectTemplate,
  onNotify,
  onClose,
}: SampleTripsModalProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const [region, setRegion] = useState<RegionFilter>('all');
  const [locating, setLocating] = useState(false);
  const [creatingId, setCreatingId] = useState<SampleTripTemplateId | null>(null);

  const isEn = i18n.language === 'en';

  const recommendation = useMemo<SampleTripRecommendation | null>(
    () => (userLocation ? recommendSampleTrip(userLocation) : null),
    [userLocation],
  );

  const filtered = useMemo(
    () => SAMPLE_TRIP_TEMPLATES.filter((template) => region === 'all' || template.region === region),
    [region],
  );

  const regions: readonly { value: RegionFilter; label: string }[] = [
    { value: 'all', label: t('templates.regionAll') },
    { value: 'south', label: t('templates.regionSouth') },
    { value: 'central', label: t('templates.regionCentral') },
    { value: 'north', label: t('templates.regionNorth') },
  ];

  const locate = async (): Promise<void> => {
    setLocating(true);
    try {
      const location = await requestCurrentLocation();
      onUserLocationChange(location);
    } catch (caught) {
      const message =
        caught instanceof GeolocationError
          ? translateMessage(caught.code)
          : translateMessage(MessageCode.GEO_LOCATION_UNAVAILABLE);
      onNotify(message, 'error');
    } finally {
      setLocating(false);
    }
  };

  const create = async (templateId: SampleTripTemplateId): Promise<void> => {
    setCreatingId(templateId);
    try {
      await onSelectTemplate(templateId);
    } finally {
      setCreatingId(null);
    }
  };

  const recommendationTitle = recommendation
    ? isEn
      ? recommendation.template.titleEn
      : recommendation.template.title
    : '';

  return (
    <Modal
      open={open}
      title={t('templates.modalTitle')}
      description={t('templates.modalDescription')}
      onClose={onClose}
      widthClass={layout === 'desktop' ? 'max-w-2xl' : 'max-w-lg'}
    >
      <div className="space-y-4">
        {recommendation && userLocation ? (
          <div className="rounded-2xl border border-brand-200 bg-brand-50/70 p-4">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-700 ring-1 ring-brand-200">
              <Sparkles className="h-3.5 w-3.5" />
              {recommendation.isLocal
                ? t('templates.recommendedLocal', {
                    province: isEn
                      ? recommendation.template.provinceEn
                      : recommendation.template.province,
                  })
                : t('templates.recommendedNearest', {
                    distance: formatKm(recommendation.distanceKm),
                  })}
            </span>
            <p className="mt-2.5 text-base font-semibold leading-snug text-slate-900">
              {recommendationTitle}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              {t('format.spotsAndClusters', {
                spots: recommendation.template.spots.length,
                clusters: recommendation.template.clusters.length,
              })}
              {' · '}
              {recommendation.template.clusters
                .map((cluster) => (isEn ? cluster.nameEn : cluster.name))
                .join(' · ')}
            </p>
            <button
              type="button"
              disabled={busy || creatingId !== null}
              onClick={() => void create(recommendation.template.id)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
            >
              {creatingId === recommendation.template.id ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {creatingId === recommendation.template.id
                ? t('templates.creating')
                : t('templates.useTemplate')}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <p className="min-w-0 flex-1 text-xs leading-snug text-slate-600">
              {t('templates.locatePrompt')}
            </p>
            <button
              type="button"
              onClick={() => void locate()}
              disabled={locating}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-brand-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 shadow-2xs transition hover:bg-brand-50 disabled:opacity-60"
            >
              {locating ? <Spinner className="h-3.5 w-3.5" /> : <LocateFixed className="h-3.5 w-3.5" />}
              {locating ? t('templates.locating') : t('templates.locateButton')}
            </button>
          </div>
        )}

        <div role="group" aria-label={t('templates.triggerTitle')} className="flex flex-wrap gap-1.5">
          {regions.map((item) => {
            const active = item.value === region;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => setRegion(item.value)}
                aria-pressed={active}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  active
                    ? 'bg-ink-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {filtered.map((template) => {
            const isCreating = creatingId === template.id;
            const title = isEn ? template.titleEn : template.title;
            return (
              <button
                key={template.id}
                type="button"
                disabled={busy || creatingId !== null}
                onClick={() => void create(template.id)}
                className="group flex flex-col rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-2xs transition hover:border-brand-300 hover:shadow-md disabled:opacity-60"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 text-[13px] font-semibold leading-snug text-slate-900">
                    {title}
                  </p>
                  <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700 ring-1 ring-brand-100">
                    {isEn ? template.provinceEn : template.province}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {t('format.spotsAndClusters', {
                    spots: template.spots.length,
                    clusters: template.clusters.length,
                  })}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {template.clusters.map((cluster) => (
                    <span
                      key={cluster.key}
                      className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600"
                    >
                      {isEn ? cluster.nameEn : cluster.name}
                    </span>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2 text-[11px] font-semibold text-brand-600 transition group-hover:text-brand-700">
                  {isCreating ? <Spinner className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {isCreating ? t('templates.creating') : t('templates.useTemplate')}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
