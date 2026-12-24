import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Loader2, X } from 'lucide-react';
import { resolveDayDate, type Cluster, type Spot } from '@travel-planner/shared';
import { categoryLabel } from '../lib/categories';
import { dayToneForNumber, styleForClusterKey, withAlpha } from '../lib/clusterColors';
import { formatDayChipLabel } from './DayFilterBar';

export interface DaySpotPickerModalProps {
  open: boolean;
  dayNumber: number;
  startDate?: string | null;
  geoClusters: readonly Cluster[];
  spotById: ReadonlyMap<string, Spot>;
  effectiveSpotDays: ReadonlyMap<string, number | null>;
  variant?: 'desktop' | 'mobile';
  onSave: (dayNumber: number, selectedSpotIds: string[]) => Promise<boolean>;
  onClose: () => void;
}

/** IDs of every spot currently assigned to `dayNumber`. */
export function seedSelectedSpotIds(
  spotById: ReadonlyMap<string, Spot>,
  effectiveSpotDays: ReadonlyMap<string, number | null>,
  dayNumber: number,
): Set<string> {
  const ids = new Set<string>();
  for (const [spotId, day] of effectiveSpotDays) {
    if (day === dayNumber && spotById.has(spotId)) {
      ids.add(spotId);
    }
  }
  return ids;
}

/** Cluster sections expanded by default when the picker opens. */
export function initialExpandedClusterKeys(geoClusters: readonly Cluster[]): Set<string> {
  if (geoClusters.length <= 6) {
    return new Set(geoClusters.map((cluster) => cluster.key));
  }
  return new Set(geoClusters.slice(0, 2).map((cluster) => cluster.key));
}

/** Adds every unscheduled spot to the current selection. */
export function selectAllUnscheduledSpotIds(
  current: ReadonlySet<string>,
  spots: readonly Spot[],
  effectiveSpotDays: ReadonlyMap<string, number | null>,
): Set<string> {
  const next = new Set(current);
  for (const spot of spots) {
    if ((effectiveSpotDays.get(spot.id) ?? null) === null) {
      next.add(spot.id);
    }
  }
  return next;
}

/** Toggles an entire cluster group (select all when partially selected, clear otherwise). */
export function toggleGroupSpotIds(
  current: ReadonlySet<string>,
  groupSpotIds: readonly string[],
): Set<string> {
  const next = new Set(current);
  const allSelected =
    groupSpotIds.length > 0 && groupSpotIds.every((spotId) => current.has(spotId));
  for (const spotId of groupSpotIds) {
    if (allSelected) {
      next.delete(spotId);
    } else {
      next.add(spotId);
    }
  }
  return next;
}

/**
 * Runs the picker save flow. Calls `onClose` only when `onSave` resolves `true`
 * so a failed network request never discards the user's selection.
 */
export async function runDaySpotPickerSave(
  onSave: (dayNumber: number, selectedSpotIds: string[]) => Promise<boolean>,
  dayNumber: number,
  selectedSpotIds: readonly string[],
  controls: {
    setSaving: (saving: boolean) => void;
    onClose: () => void;
  },
): Promise<boolean> {
  controls.setSaving(true);
  try {
    const saved = await onSave(dayNumber, Array.from(selectedSpotIds));
    if (saved) {
      controls.onClose();
    }
    return saved;
  } finally {
    controls.setSaving(false);
  }
}

export function DaySpotPickerModal({
  open,
  dayNumber,
  startDate = null,
  geoClusters,
  spotById,
  effectiveSpotDays,
  variant = 'desktop',
  onSave,
  onClose,
}: DaySpotPickerModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const mobile = variant === 'mobile';
  const dayTone = dayToneForNumber(dayNumber);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() =>
    seedSelectedSpotIds(spotById, effectiveSpotDays, dayNumber),
  );
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() =>
    initialExpandedClusterKeys(geoClusters),
  );
  const [saving, setSaving] = useState(false);
  const previousRef = useRef<{ open: boolean; dayNumber: number }>({ open, dayNumber });

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { open, dayNumber };
    if (!open) {
      return;
    }
    if (!previous.open || previous.dayNumber !== dayNumber) {
      setSelectedIds(seedSelectedSpotIds(spotById, effectiveSpotDays, dayNumber));
      setExpandedKeys(initialExpandedClusterKeys(geoClusters));
      setSaving(false);
    }
  }, [open, dayNumber, geoClusters, spotById, effectiveSpotDays]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || saving) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const allSpots = useMemo(() => {
    const seen = new Set<string>();
    const result: Spot[] = [];
    for (const cluster of geoClusters) {
      for (const spotId of cluster.spotIds) {
        if (seen.has(spotId)) {
          continue;
        }
        const spot = spotById.get(spotId);
        if (!spot) {
          continue;
        }
        seen.add(spotId);
        result.push(spot);
      }
    }
    return result;
  }, [geoClusters, spotById]);

  if (!open) {
    return null;
  }

  const hasOtherDay = allSpots.some((spot) => {
    const day = effectiveSpotDays.get(spot.id);
    return typeof day === 'number' && day !== dayNumber;
  });
  const unscheduledNotSelectedCount = allSpots.filter(
    (spot) =>
      (effectiveSpotDays.get(spot.id) ?? null) === null && !selectedIds.has(spot.id),
  ).length;
  const resolvedDate = resolveDayDate(startDate, dayNumber);
  const dateLabel =
    startDate && resolvedDate
      ? formatDayChipLabel(dayNumber, startDate, mobile ? 'mobile' : 'desktop', t)
      : null;
  const title = t('itinerary.pickSpotsForDay', { day: dayNumber });

  const toggleSpot = (spotId: string): void => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(spotId)) {
        next.delete(spotId);
      } else {
        next.add(spotId);
      }
      return next;
    });
  };

  const toggleExpanded = (clusterKey: string): void => {
    setExpandedKeys((current) => {
      const next = new Set(current);
      if (next.has(clusterKey)) {
        next.delete(clusterKey);
      } else {
        next.add(clusterKey);
      }
      return next;
    });
  };

  const selectAllUnscheduled = (): void => {
    setSelectedIds((current) =>
      selectAllUnscheduledSpotIds(current, allSpots, effectiveSpotDays),
    );
  };

  const handleSave = async (): Promise<void> => {
    if (saving) {
      return;
    }
    await runDaySpotPickerSave(onSave, dayNumber, Array.from(selectedIds), {
      setSaving,
      onClose,
    });
  };

  const header = (
    <div className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 pb-3 pt-3">
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="min-w-0 truncate text-sm font-semibold text-slate-900">{title}</h2>
          <span
            className="inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums"
            style={{
              backgroundColor: dayTone.soft,
              color: dayTone.text,
              borderColor: withAlpha(dayTone.color, 0.28),
            }}
          >
            {t('itinerary.selectedCount', { count: selectedIds.size })}
          </span>
        </div>
        {dateLabel ? (
          <p className="mt-0.5 truncate text-[11px] font-medium text-slate-500">{dateLabel}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onClose}
        disabled={saving}
        aria-label={t('common.closeDialog')}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  const body = (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 thin-scrollbar">
      {hasOtherDay ? (
        <p
          className="mb-2 rounded-lg px-2.5 py-1.5 text-[11px] leading-snug"
          style={{ backgroundColor: dayTone.soft, color: dayTone.text }}
        >
          {t('itinerary.pickerMoveHint', { day: dayNumber })}
        </p>
      ) : null}
      <div className="space-y-2">
        {geoClusters.map((cluster) => {
          const style = styleForClusterKey(cluster.key, geoClusters);
          const groupSpots = cluster.spotIds
            .map((spotId) => spotById.get(spotId))
            .filter((spot): spot is Spot => spot !== undefined);
          const groupSpotIds = groupSpots.map((spot) => spot.id);
          const selectedInGroup = groupSpots.filter((spot) => selectedIds.has(spot.id)).length;
          const expanded = expandedKeys.has(cluster.key);
          const allSelected =
            groupSpots.length > 0 && selectedInGroup === groupSpots.length;
          return (
            <section
              key={cluster.key}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white"
            >
              <div className="flex items-center gap-1.5 px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => toggleExpanded(cluster.key)}
                  aria-expanded={expanded}
                  className="flex min-h-[32px] min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left transition hover:bg-slate-50"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: style.color }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-slate-800">
                    {cluster.name}
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-500">
                    ({selectedInGroup}/{groupSpots.length})
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${
                      expanded ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds((current) => toggleGroupSpotIds(current, groupSpotIds))
                  }
                  className="shrink-0 rounded-full px-2 py-1 text-[10.5px] font-semibold text-brand-700 transition hover:bg-brand-50"
                >
                  {allSelected ? t('itinerary.clearGroup') : t('itinerary.selectGroup')}
                </button>
              </div>
              {expanded ? (
                <ul className="border-t border-slate-100 py-1">
                  {groupSpots.map((spot) => {
                    const otherDay = effectiveSpotDays.get(spot.id);
                    const isOtherDay = typeof otherDay === 'number' && otherDay !== dayNumber;
                    const otherTone =
                      typeof otherDay === 'number' ? dayToneForNumber(otherDay) : null;
                    return (
                      <li key={spot.id}>
                        <label
                          className={`flex cursor-pointer items-center gap-2 px-3 hover:bg-slate-50 ${
                            mobile ? 'min-h-[44px]' : 'min-h-[38px]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={selectedIds.has(spot.id)}
                            onChange={() => toggleSpot(spot.id)}
                            className="h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300"
                            style={{ accentColor: dayTone.color }}
                          />
                          <span className="min-w-0 flex-1 py-1">
                            <span className="block truncate text-[12.5px] font-medium text-slate-900">
                              {spot.name}
                            </span>
                            <span className="block truncate text-[10.5px] text-slate-500">
                              {categoryLabel(spot.category)}
                            </span>
                          </span>
                          {isOtherDay && otherTone ? (
                            <span
                              className="shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: otherTone.soft,
                                color: otherTone.text,
                                borderColor: withAlpha(otherTone.color, 0.25),
                              }}
                            >
                              {t('itinerary.inOtherDay', { day: otherDay })}
                            </span>
                          ) : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );

  const footer = (
    <div className="flex shrink-0 flex-col gap-2 border-t border-slate-100 bg-white px-4 py-3 sm:flex-row sm:items-center">
      <button
        type="button"
        onClick={selectAllUnscheduled}
        disabled={unscheduledNotSelectedCount === 0 || saving}
        className="min-h-[40px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
      >
        {t('itinerary.selectAllUnscheduled', { count: unscheduledNotSelectedCount })}
      </button>
      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={saving}
        style={{ backgroundColor: dayTone.color }}
        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        {t('itinerary.saveDaySpots')}
      </button>
    </div>
  );

  const content = (
    <div className="fixed inset-0 z-[1100]">
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={() => {
          if (!saving) {
            onClose();
          }
        }}
        className="absolute inset-0 cursor-default bg-slate-900/40 backdrop-blur-[1px]"
      />
      {mobile ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="fixed inset-x-0 bottom-0 z-[1101] flex max-h-[85dvh] flex-col rounded-t-3xl bg-white shadow-2xl"
        >
          <span
            aria-hidden="true"
            className="mx-auto mb-1 mt-2 h-1 w-10 shrink-0 rounded-full bg-slate-300"
          />
          {header}
          {body}
          {footer}
        </div>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="relative z-[1101] flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10"
          >
            {header}
            {body}
            {footer}
          </div>
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
