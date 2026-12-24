import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Loader2,
  LogOut,
  Map as MapIcon,
  Merge,
  Navigation,
  RotateCw,
  Undo2,
} from 'lucide-react';
import type { TripRunnerController } from '../hooks/useTripRunner';
import { formatDuration, formatKm } from '../lib/format';
import { formatManeuverDistance, type ActiveManeuver } from '../lib/liveNavigation';
import { OpeningHoursBadge } from './OpeningHoursBadge';

export interface TripRunnerBarProps {
  runner: TripRunnerController;
  variant: 'mobile' | 'desktop';
}

function renderManeuverIcon(maneuver: ActiveManeuver | null): React.JSX.Element {
  if (!maneuver || maneuver.isArrival || maneuver.type === 'arrive') {
    return <Flag className="h-5 w-5" />;
  }
  const type = maneuver.type.toLowerCase();
  const modifier = maneuver.modifier?.toLowerCase() ?? '';
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') {
    return <RotateCw className="h-5 w-5" />;
  }
  if (type === 'merge') {
    return <Merge className="h-5 w-5" />;
  }
  if (modifier === 'uturn') {
    return <Undo2 className="h-5 w-5" />;
  }
  if (modifier.includes('left')) {
    return <CornerUpLeft className="h-5 w-5" />;
  }
  if (modifier.includes('right')) {
    return <CornerUpRight className="h-5 w-5" />;
  }
  if (type === 'depart') {
    return <Navigation className="h-5 w-5" />;
  }
  return <ArrowUp className="h-5 w-5" />;
}

function maneuverLabel(
  maneuver: ActiveManeuver | null,
  destinationName: string,
  t: TFunction,
): string {
  if (!maneuver || maneuver.isArrival || maneuver.type === 'arrive') {
    return t('navigation.arriveAt', { name: destinationName });
  }
  const type = maneuver.type.toLowerCase();
  const modifier = maneuver.modifier?.toLowerCase() ?? '';

  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') {
    return maneuver.exit !== null
      ? t('navigation.roundaboutExit', { exit: maneuver.exit })
      : t('navigation.roundabout');
  }
  if (type === 'merge') {
    return t('navigation.merge');
  }
  if (modifier === 'uturn') {
    return t('navigation.uturn');
  }
  if (type === 'fork') {
    if (modifier.includes('left')) {
      return t('navigation.keepLeft');
    }
    if (modifier.includes('right')) {
      return t('navigation.keepRight');
    }
  }
  if (modifier === 'sharp left') {
    return t('navigation.turnSharpLeft');
  }
  if (modifier === 'sharp right') {
    return t('navigation.turnSharpRight');
  }
  if (modifier === 'slight left') {
    return t('navigation.turnSlightLeft');
  }
  if (modifier === 'slight right') {
    return t('navigation.turnSlightRight');
  }
  if (modifier === 'left' || modifier.includes('left')) {
    return t('navigation.turnLeft');
  }
  if (modifier === 'right' || modifier.includes('right')) {
    return t('navigation.turnRight');
  }
  if (type === 'depart') {
    return t('navigation.headToward', { name: destinationName });
  }
  return t('navigation.continueStraight');
}

export function TripRunnerBar({ runner, variant }: TripRunnerBarProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const [listOpen, setListOpen] = useState(false);
  const activeSpotId = runner.status === 'active' ? (runner.activeSpot?.id ?? null) : null;
  useEffect(() => {
    setListOpen(false);
  }, [runner.status, activeSpotId]);

  if (runner.status === 'idle') {
    return null;
  }

  if (runner.status === 'completed') {
    const completedCard = (
      <div className="pointer-events-auto rounded-2xl bg-white p-3 shadow-2xl ring-1 ring-slate-900/10">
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
            {t('navigation.exit')}
          </button>
        </div>
      </div>
    );
    return variant === 'mobile' ? (
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[1010] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {completedCard}
      </div>
    ) : (
      <div className="pointer-events-none absolute bottom-4 left-1/2 z-[1010] w-[420px] max-w-[calc(100%-7rem)] -translate-x-1/2">
        {completedCard}
      </div>
    );
  }

  const activeSpot = runner.activeSpot;
  if (!activeSpot) {
    return null;
  }

  const maneuver = runner.nextManeuver;
  const instruction = maneuverLabel(maneuver, activeSpot.name, t);
  const roadName = maneuver?.roadName?.trim() ?? '';
  const showRoadName =
    roadName.length > 0 && !maneuver?.isArrival && roadName !== activeSpot.name;
  const maneuverDistance =
    maneuver && maneuver.distanceM >= 0
      ? formatManeuverDistance(maneuver.distanceM, i18n.language)
      : '';

  let etaContent: ReactNode;
  if (
    runner.gpsMode === 'locating' ||
    runner.remainingKm === null ||
    runner.remainingMin === null
  ) {
    etaContent = (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        {t('navigation.locatingGps')}
      </span>
    );
  } else if (runner.route === null && !runner.routeFailed) {
    etaContent = (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        {t('navigation.updatingRoute')}
      </span>
    );
  } else {
    const duration = formatDuration(runner.remainingMin);
    const distance = formatKm(runner.remainingKm);
    const etaText = runner.isEstimated
      ? t('navigation.etaSummaryEstimated', { duration, distance })
      : t('navigation.etaSummary', { duration, distance });
    etaContent = (
      <>
        <span className="truncate">{etaText}</span>
        {runner.routeLoading ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />
        ) : null}
      </>
    );
  }

  const topWrapperClass =
    variant === 'mobile'
      ? 'pointer-events-none fixed inset-x-0 top-0 z-[1010] px-2 pt-[max(0.5rem,env(safe-area-inset-top))]'
      : 'pointer-events-none absolute inset-x-0 top-3 z-[1010] flex justify-center px-3';
  const bottomWrapperClass =
    variant === 'mobile'
      ? 'pointer-events-none fixed inset-x-0 bottom-0 z-[1010] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]'
      : 'pointer-events-none absolute bottom-4 left-1/2 z-[1010] w-[420px] max-w-[calc(100%-7rem)] -translate-x-1/2';

  const topBanner = (
    <div className={topWrapperClass}>
      <div className={variant === 'mobile' ? 'w-full' : 'flex w-full flex-col items-center'}>
        <div
          className={`pointer-events-auto rounded-2xl bg-[#0B7A6F] px-3 py-2.5 text-white shadow-xl ring-1 ring-white/15 ${
            variant === 'desktop' ? 'w-[420px] max-w-[calc(100%-6rem)]' : ''
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
              {renderManeuverIcon(maneuver)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-bold leading-tight text-white">
                {instruction}
                {showRoadName ? ` · ${roadName}` : ''}
              </p>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] font-medium tabular-nums text-teal-100/95">
                {maneuverDistance ? (
                  <>
                    <span className="shrink-0 font-semibold text-white/95">
                      {maneuverDistance}
                    </span>
                    <span aria-hidden="true" className="text-white/50">
                      ·
                    </span>
                  </>
                ) : null}
                <span className="truncate">{activeSpot.name}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setListOpen((current) => !current)}
              aria-expanded={listOpen}
              aria-label={t('navigation.toggleStopsAria')}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white/25"
            >
              <span>
                {t('navigation.stopBadge', {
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
          </div>
          {runner.signalLost ? (
            <div className="mt-1.5 flex items-center">
              <span className="inline-flex items-center rounded-full bg-amber-400/20 px-2 py-0.5 text-[10.5px] font-semibold text-amber-100">
                {t('navigation.signalLost')}
              </span>
            </div>
          ) : null}
        </div>

        {listOpen && runner.clusterSpots.length > 0 ? (
          <div
            className={`pointer-events-auto mt-1.5 rounded-2xl bg-white p-2.5 text-slate-900 shadow-2xl ring-1 ring-slate-900/10 ${
              variant === 'desktop'
                ? 'w-[420px] max-w-[calc(100%-6rem)]'
                : 'w-full'
            }`}
          >
            <p className="mb-1.5 text-[11px] font-semibold text-slate-500">
              {t('navigation.stopsInGroup', { name: runner.clusterName ?? '' })}
            </p>
            <div className="thin-scrollbar max-h-52 space-y-1 overflow-y-auto pr-0.5">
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
      </div>
    </div>
  );

  const bottomBar = (
    <div className={bottomWrapperClass}>
      <div className="pointer-events-auto rounded-2xl bg-white p-3 shadow-2xl ring-1 ring-slate-900/10">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[15px] font-bold tabular-nums text-slate-900">
            {etaContent}
          </div>
          {activeSpot.openingHours ? (
            <OpeningHoursBadge
              openingHours={activeSpot.openingHours}
              size="sm"
              className="shrink-0"
            />
          ) : null}
        </div>

        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void runner.markArrived()}
            className="inline-flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-[0.99]"
          >
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t('navigation.arrived')}</span>
          </button>
          <a
            href={runner.googleMapsUrl ?? '#'}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <MapIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t('navigation.openMapsShort')}</span>
          </a>
          <button
            type="button"
            onClick={() => runner.stop()}
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-100"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {t('navigation.exit')}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {topBanner}
      {bottomBar}
    </>
  );
}
