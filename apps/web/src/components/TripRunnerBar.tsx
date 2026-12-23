import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Map as MapIcon,
} from 'lucide-react';
import type { TripRunnerController } from '../hooks/useTripRunner';
import { formatDuration, formatKm } from '../lib/format';
import { OpeningHoursBadge } from './OpeningHoursBadge';

export interface TripRunnerBarProps {
  runner: TripRunnerController;
  variant: 'mobile' | 'desktop';
}

export function TripRunnerBar({ runner, variant }: TripRunnerBarProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [listOpen, setListOpen] = useState(false);
  const activeSpotId = runner.status === 'active' ? (runner.activeSpot?.id ?? null) : null;
  useEffect(() => {
    setListOpen(false);
  }, [runner.status, activeSpotId]);

  if (runner.status === 'idle') {
    return null;
  }

  const cardClass =
    variant === 'mobile'
      ? 'mx-2 mb-2 rounded-2xl bg-white p-3 shadow-2xl ring-1 ring-slate-900/10'
      : 'rounded-2xl bg-white p-3.5 shadow-2xl ring-1 ring-slate-900/10';

  if (runner.status === 'completed') {
    const completedCard = (
      <div className={cardClass}>
        <div className="flex items-start gap-2.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <CheckCircle2 className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-slate-900">
              {t('navigation.completedTitle')}
            </p>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              {t('navigation.completedSubtitle', { count: runner.completedCount })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => runner.stop()}
            className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    );
    return variant === 'mobile' ? (
      <div className="pointer-events-auto absolute inset-x-0 bottom-0 z-[1000]">{completedCard}</div>
    ) : (
      <div className="pointer-events-auto absolute bottom-4 left-1/2 z-[1000] w-[390px] max-w-[calc(100%-7rem)] -translate-x-1/2">
        {completedCard}
      </div>
    );
  }

  const activeSpot = runner.activeSpot;
  if (!activeSpot) {
    return null;
  }

  const activeCard = (
    <div className={cardClass}>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setListOpen((current) => !current)}
          aria-expanded={listOpen}
          aria-label={t('navigation.toggleStopsAria')}
          className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-100"
        >
          <span>
            {t('navigation.goingBadge', {
              index: runner.spotIndex,
              total: runner.clusterSpotCount,
            })}
          </span>
          {listOpen ? (
            <ChevronUp className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
        </button>
        {runner.signalLost ? (
          <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200">
            {t('navigation.signalLost')}
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => runner.stop()}
          className="ml-auto shrink-0 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-100"
        >
          {t('navigation.stop')}
        </button>
      </div>

      <div className="mt-2">
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900">
            {activeSpot.name}
          </p>
          {activeSpot.openingHours ? (
            <OpeningHoursBadge
              openingHours={activeSpot.openingHours}
              size="sm"
              className="shrink-0"
            />
          ) : null}
        </div>
        <p className="mt-0.5 text-xs font-medium tabular-nums text-slate-500">
          {runner.gpsMode === 'locating' ||
          runner.remainingKm === null ||
          runner.remainingMin === null ? (
            <span className="inline-flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t('navigation.locatingGps')}
            </span>
          ) : runner.route === null && !runner.routeFailed ? (
            <span className="inline-flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t('navigation.updatingRoute')}
            </span>
          ) : (
            <>
              {runner.isEstimated
                ? t('navigation.remainingEstimated', {
                    distance: formatKm(runner.remainingKm),
                    duration: formatDuration(runner.remainingMin),
                  })
                : t('navigation.remaining', {
                    distance: formatKm(runner.remainingKm),
                    duration: formatDuration(runner.remainingMin),
                  })}
              {runner.routeLoading ? (
                <span className="ml-1 text-slate-400">
                  {' · '}
                  {t('navigation.updatingRoute')}
                </span>
              ) : null}
            </>
          )}
        </p>
      </div>

      {listOpen && runner.clusterSpots.length > 0 ? (
        <div className="mt-2.5 border-t border-slate-100 pt-2">
          <p className="mb-1.5 text-[11px] font-semibold text-slate-500">
            {t('navigation.stopsInGroup', { name: runner.clusterName ?? '' })}
          </p>
          <div className="thin-scrollbar max-h-40 space-y-1 overflow-y-auto pr-0.5">
            {runner.clusterSpots.map((spot, index) => {
              const isCurrent = spot.id === activeSpot.id;
              const visited = spot.visited === true;
              return (
                <button
                  key={spot.id}
                  type="button"
                  onClick={() => {
                    runner.selectSpot(spot);
                    setListOpen(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition ${
                    isCurrent
                      ? 'bg-brand-50/80 ring-1 ring-inset ring-brand-200'
                      : 'hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold tabular-nums ${
                      visited
                        ? 'bg-emerald-100 text-emerald-700'
                        : isCurrent
                          ? 'bg-brand-600 text-white'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {visited ? <Check className="h-3 w-3" aria-hidden="true" /> : index + 1}
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate text-xs ${
                      visited
                        ? 'font-medium text-slate-400 line-through'
                        : isCurrent
                          ? 'font-semibold text-slate-900'
                          : 'font-medium text-slate-700'
                    }`}
                  >
                    {spot.name}
                  </span>
                  {isCurrent ? (
                    <span className="shrink-0 rounded-full bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">
                      {t('navigation.currentStopBadge')}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <a
          href={runner.googleMapsUrl ?? '#'}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          <MapIcon className="h-3.5 w-3.5" />
          {t('map.openGoogleMaps')}
        </a>
        <button
          type="button"
          onClick={() => void runner.markArrived()}
          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-[0.99]"
        >
          <Check className="h-3.5 w-3.5" />
          {t('navigation.arrived')}
        </button>
      </div>
    </div>
  );

  return variant === 'mobile' ? (
    <div className="pointer-events-auto absolute inset-x-0 bottom-0 z-[1000]">{activeCard}</div>
  ) : (
    <div className="pointer-events-auto absolute bottom-4 left-1/2 z-[1000] w-[390px] max-w-[calc(100%-7rem)] -translate-x-1/2">
      {activeCard}
    </div>
  );
}
