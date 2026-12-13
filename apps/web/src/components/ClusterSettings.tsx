import { useTranslation } from 'react-i18next';
import { ClusteringAlgorithm } from '@travel-planner/shared';
import type { PlannerSettings } from '../hooks/useTripPlanner';
import { Segmented, Slider } from './common';

export interface ClusterSettingsProps {
  settings: PlannerSettings;
  onChange: (patch: Partial<PlannerSettings>) => void;
  compact?: boolean;
}

/** `DBSCAN | Corridor` toggle plus the radius / sector sliders. */
export function ClusterSettings({
  settings,
  onChange,
  compact = false,
}: ClusterSettingsProps): React.JSX.Element {
  const { t } = useTranslation();
  const corridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;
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
      <Slider
        label={t('settings.clusterRadius')}
        min={0.5}
        max={10}
        step={0.5}
        suffix=" km"
        value={settings.epsKm}
        onChange={(epsKm) => onChange({ epsKm })}
      />
      {corridor ? (
        <Slider
          label={t('settings.sectorAngle')}
          min={5}
          max={180}
          step={5}
          suffix="°"
          value={settings.sectorDeg}
          onChange={(sectorDeg) => onChange({ sectorDeg })}
        />
      ) : null}
    </div>
  );
}
