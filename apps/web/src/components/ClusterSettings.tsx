import { useTranslation } from 'react-i18next';
import { ClusteringAlgorithm, MAX_EPS_KM, MIN_EPS_KM } from '@travel-planner/shared';
import {
  MAX_CORE_RADIUS_KM,
  MIN_CORE_RADIUS_KM,
  type PlannerSettings,
} from '../hooks/useTripPlanner';
import { Segmented, Slider } from './common';

type SectorPreset = 'narrow' | 'balanced' | 'wide';

const SECTOR_PRESET_DEG: Record<SectorPreset, number> = {
  narrow: 30,
  balanced: 60,
  wide: 110,
};

/** Collapses any persisted `sectorDeg` onto one of the three presets. */
export function sectorPresetOf(sectorDeg: number): SectorPreset {
  if (sectorDeg <= 40) {
    return 'narrow';
  }
  if (sectorDeg <= 80) {
    return 'balanced';
  }
  return 'wide';
}

export interface ClusterSettingsProps {
  settings: PlannerSettings;
  onChange: (patch: Partial<PlannerSettings>) => void;
  /** Shows the "manual pins override auto clusters" reset banner. */
  hasManualClusters?: boolean;
  onClearManualClusters?: () => void;
  compact?: boolean;
  /** Omits the helper hint lines so the control stays ultra-compact. */
  hideHints?: boolean;
}

/** `DBSCAN | Corridor` toggle plus the per-mode distance sliders. */
export function ClusterSettings({
  settings,
  onChange,
  hasManualClusters = false,
  onClearManualClusters,
  compact = false,
  hideHints = false,
}: ClusterSettingsProps): React.JSX.Element {
  const { t } = useTranslation();
  const corridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;
  const sectorPreset = sectorPresetOf(settings.sectorDeg);
  const sectorHint =
    sectorPreset === 'narrow'
      ? t('settings.hintSectorNarrow')
      : sectorPreset === 'balanced'
        ? t('settings.hintSectorBalanced')
        : t('settings.hintSectorWide');
  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      <Segmented
        ariaLabel={t('settings.algorithmAria')}
        size="sm"
        value={settings.algorithm}
        onChange={(algorithm) => onChange({ algorithm })}
        options={[
          { value: ClusteringAlgorithm.DBSCAN, label: t('settings.dbscan') },
          { value: ClusteringAlgorithm.CORRIDOR, label: t('settings.corridor') },
        ]}
      />
      {corridor ? (
        <>
          <Slider
            label={t('settings.coreRadius')}
            min={MIN_CORE_RADIUS_KM}
            max={MAX_CORE_RADIUS_KM}
            step={0.5}
            suffix=" km"
            hint={hideHints ? undefined : t('settings.hintCoreRadius')}
            value={settings.coreRadiusKm}
            onChange={(coreRadiusKm) => onChange({ coreRadiusKm })}
          />
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-700">
              {t('settings.sectorAngle')}
            </p>
            <Segmented
              ariaLabel={t('settings.sectorAngle')}
              size="sm"
              value={sectorPreset}
              onChange={(preset) => onChange({ sectorDeg: SECTOR_PRESET_DEG[preset] })}
              options={[
                { value: 'narrow', label: t('settings.sectorNarrow') },
                { value: 'balanced', label: t('settings.sectorBalanced') },
                { value: 'wide', label: t('settings.sectorWide') },
              ]}
            />
            {hideHints ? null : (
              <p className="px-0.5 text-[11px] leading-snug text-slate-500">
                {sectorHint}
              </p>
            )}
          </div>
        </>
      ) : (
        <Slider
          label={t('settings.clusterRadius')}
          min={MIN_EPS_KM}
          max={MAX_EPS_KM}
          step={0.5}
          suffix=" km"
          hint={hideHints ? undefined : t('settings.hintClusterRadius')}
          value={settings.epsKm}
          onChange={(epsKm) => onChange({ epsKm })}
        />
      )}
      {hasManualClusters ? (
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-800 ring-1 ring-amber-200">
          <span className="flex-1">{t('settings.manualPinsBanner')}</span>
          {onClearManualClusters ? (
            <button
              type="button"
              onClick={onClearManualClusters}
              className="shrink-0 rounded-lg bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
            >
              {t('settings.manualPinsReset')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

