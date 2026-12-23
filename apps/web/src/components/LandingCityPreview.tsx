import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Clock, Info } from 'lucide-react';
import {
  clusterDbscan,
  getSampleTripTemplate,
  type SampleTripSpot,
  type SampleTripTemplate,
  type SampleTripTemplateId,
  type Spot,
} from '@travel-planner/shared';
import { colorForKey, withAlpha } from '../lib/clusterColors';
import { formatOpeningHoursDisplay } from '../lib/format';
import { navigateTo } from '../lib/routes';

export const LANDING_PREVIEW_CITY_IDS = ['dalat', 'saigon', 'phuquoc'] as const;

export function getLandingPreviewTemplates(): SampleTripTemplate[] {
  return LANDING_PREVIEW_CITY_IDS.map((id) => getSampleTripTemplate(id)).filter(
    (template): template is SampleTripTemplate => template !== null,
  );
}

interface ProjectedPoint {
  x: number;
  y: number;
}

interface PreviewCluster {
  key: string;
  name: string;
  color: string;
  spots: SampleTripSpot[];
}

const VIEW_WIDTH = 420;
const VIEW_HEIGHT = 270;
const PADDING = 44;

// Apple-Maps-style backdrop palette.
const LAND = '#f2f5ee';
const BLOCK = '#eaece5';
const PARK = '#d9f2e1';
const WATER = '#bae6fd';
const SHORE = '#93c5fd';
const STREET = '#ffffff';
const STREET_CASING = '#dfe6dc';

/** Pure toggle helper: selecting an already-selected cluster clears it. */
export function toggleSelectedCluster(current: string | null, next: string): string | null {
  return next === current ? null : next;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

type StreetSegment = readonly [x1: number, y1: number, x2: number, y2: number];
type BlockRect = readonly [x: number, y: number, w: number, h: number];

function renderBlocks(rects: readonly BlockRect[]): React.JSX.Element {
  return (
    <g>
      {rects.map(([x, y, w, h], index) => (
        <rect key={index} x={x} y={y} width={w} height={h} rx={3} fill={BLOCK} />
      ))}
    </g>
  );
}

function renderStreets(segments: readonly StreetSegment[]): React.JSX.Element {
  return (
    <g>
      {segments.map(([x1, y1, x2, y2], index) => (
        <g key={index}>
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={STREET_CASING} strokeWidth={5} strokeLinecap="round" />
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={STREET} strokeWidth={2} strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

const DALAT_BLOCKS: readonly BlockRect[] = [
  [52, 78, 48, 32],
  [298, 78, 62, 34],
  [66, 186, 56, 32],
  [286, 186, 66, 34],
];
const DALAT_STREETS: readonly StreetSegment[] = [
  [70, 44, 70, 226],
  [172, 44, 172, 226],
  [300, 44, 300, 226],
  [360, 44, 360, 226],
  [44, 62, 376, 62],
  [44, 212, 376, 212],
];

const SAIGON_BLOCKS: readonly BlockRect[] = [
  [52, 52, 40, 28],
  [108, 52, 40, 28],
  [164, 52, 48, 28],
  [52, 96, 48, 30],
  [116, 96, 40, 30],
  [172, 96, 48, 30],
  [60, 142, 44, 28],
  [120, 142, 48, 28],
  [56, 188, 44, 28],
  [116, 188, 48, 28],
];
const SAIGON_STREETS: readonly StreetSegment[] = [
  [64, 44, 64, 226],
  [124, 44, 124, 226],
  [184, 44, 184, 226],
  [244, 44, 244, 226],
  [44, 72, 300, 72],
  [44, 132, 300, 132],
  [44, 192, 300, 192],
];

const PHUQUOC_BLOCKS: readonly BlockRect[] = [
  [286, 70, 54, 30],
  [200, 150, 56, 30],
  [320, 168, 54, 30],
];
const PHUQUOC_STREETS: readonly StreetSegment[] = [
  [204, 44, 204, 196],
  [266, 44, 266, 196],
  [330, 44, 330, 196],
  [150, 82, 376, 82],
  [150, 146, 376, 146],
];

function CompassCue(): React.JSX.Element {
  const cx = VIEW_WIDTH - 28;
  const cy = 30;
  return (
    <g>
      <circle cx={cx} cy={cy} r={15} fill="rgba(255,255,255,0.72)" stroke="#e2e8f0" strokeWidth={1} />
      <path
        d={`M ${cx} ${cy - 6.5} L ${cx + 4.5} ${cy + 4.5} L ${cx - 4.5} ${cy + 4.5} Z`}
        fill="#94a3b8"
      />
      <text x={cx} y={cy + 27} textAnchor="middle" fontSize="8" fontWeight="700" fill="#94a3b8">
        N
      </text>
    </g>
  );
}

function DalatBackdrop(): React.JSX.Element {
  return (
    <g>
      <ellipse cx={72} cy={54} rx={42} ry={26} fill={PARK} />
      <ellipse cx={356} cy={206} rx={48} ry={30} fill={PARK} />
      <ellipse cx={88} cy={212} rx={34} ry={24} fill={PARK} />
      {renderBlocks(DALAT_BLOCKS)}
      {renderStreets(DALAT_STREETS)}
      <path
        d="M 40 152 C 95 134, 150 134, 205 146 C 262 158, 320 152, 385 142 L 385 160 C 320 170, 262 176, 205 164 C 150 152, 95 152, 40 168 Z"
        fill={WATER}
        stroke={SHORE}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </g>
  );
}

function SaigonBackdrop(): React.JSX.Element {
  return (
    <g>
      <ellipse cx={110} cy={162} rx={34} ry={22} fill={PARK} />
      <ellipse cx={248} cy={70} rx={30} ry={20} fill={PARK} />
      {renderBlocks(SAIGON_BLOCKS)}
      {renderStreets(SAIGON_STREETS)}
      <path
        d="M 300 44 C 340 70, 292 102, 322 132 C 352 162, 318 192, 356 226 L 420 226 L 420 44 Z"
        fill={WATER}
        stroke={SHORE}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </g>
  );
}

function PhuQuocBackdrop(): React.JSX.Element {
  return (
    <g>
      <ellipse cx={284} cy={112} rx={72} ry={46} fill={PARK} />
      <ellipse cx={362} cy={208} rx={48} ry={32} fill={PARK} />
      {renderBlocks(PHUQUOC_BLOCKS)}
      {renderStreets(PHUQUOC_STREETS)}
      <path
        d="M 0 0 L 150 0 C 128 60, 168 110, 138 165 C 120 200, 150 235, 176 270 L 0 270 Z"
        fill={WATER}
        stroke={SHORE}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </g>
  );
}

function MapBackdrop({ templateId }: { templateId: SampleTripTemplateId }): React.JSX.Element {
  return (
    <g aria-hidden="true">
      <rect x={0} y={0} width={VIEW_WIDTH} height={VIEW_HEIGHT} fill={LAND} />
      {templateId === 'dalat' ? <DalatBackdrop /> : null}
      {templateId === 'saigon' ? <SaigonBackdrop /> : null}
      {templateId === 'phuquoc' ? <PhuQuocBackdrop /> : null}
      <CompassCue />
    </g>
  );
}

interface ClusterLabelProps {
  cluster: PreviewCluster;
  hull: { cx: number; cy: number; r: number };
  otherHulls: ReadonlyArray<{ cx: number; cy: number; r: number }>;
  onToggle: () => void;
}

function labelCollides(
  cx: number,
  cy: number,
  width: number,
  hulls: ReadonlyArray<{ cx: number; cy: number; r: number }>,
): boolean {
  const halfW = width / 2 + 4;
  const halfH = 11;
  return hulls.some((other) => {
    const closestX = clamp(other.cx, cx - halfW, cx + halfW);
    const closestY = clamp(other.cy, cy - halfH, cy + halfH);
    return Math.hypot(other.cx - closestX, other.cy - closestY) < other.r + 4;
  });
}

function ClusterLabel({ cluster, hull, otherHulls, onToggle }: ClusterLabelProps): React.JSX.Element {
  const width = cluster.name.length * 5.6 + 16;
  const x = clamp(hull.cx, width / 2 + 6, VIEW_WIDTH - width / 2 - 6);
  const aboveY = clamp(hull.cy - hull.r - 14, 14, VIEW_HEIGHT - 14);
  const belowY = clamp(hull.cy + hull.r + 14, 14, VIEW_HEIGHT - 14);
  const rightX = clamp(hull.cx + hull.r + width / 2 + 6, width / 2 + 6, VIEW_WIDTH - width / 2 - 6);
  const candidates: ReadonlyArray<readonly [number, number]> = [
    [x, aboveY],
    [x, belowY],
    [rightX, clamp(hull.cy, 14, VIEW_HEIGHT - 14)],
    [x, clamp(hull.cy - hull.r + 4, 14, VIEW_HEIGHT - 14)],
  ];
  const chosen =
    candidates.find(([cx, cy]) => !labelCollides(cx, cy, width, otherHulls)) ??
    (hull.cy > VIEW_HEIGHT * 0.55 ? [x, belowY] : [x, aboveY]);
  const [labelX, labelY] = chosen;
  return (
    <g className="cursor-pointer" onClick={onToggle}>
      <rect
        x={labelX - width / 2}
        y={labelY - 9}
        width={width}
        height={18}
        rx={9}
        fill="#ffffff"
        stroke={withAlpha(cluster.color, 0.45)}
        strokeWidth={1}
        style={{ filter: 'drop-shadow(0 1px 2px rgba(15,23,42,0.12))' }}
      />
      <text
        x={labelX}
        y={labelY}
        textAnchor="middle"
        dy="0.35em"
        fontSize="9"
        fontWeight="600"
        fill="#334155"
      >
        {cluster.name}
      </text>
    </g>
  );
}

function spotsOfTemplate(template: SampleTripTemplate): Spot[] {
  return template.spots.map((spot, index) => ({
    id: `preview-${index}`,
    tripId: 'preview',
    name: spot.name,
    lat: spot.lat,
    lng: spot.lng,
    category: spot.category,
    notes: spot.notes,
    openingHours: spot.openingHours,
    sortOrder: index,
  }));
}

function previewClustersOf(template: SampleTripTemplate, isEn: boolean): PreviewCluster[] {
  const computed = clusterDbscan(spotsOfTemplate(template), template.epsKm);
  const sampleSpotById = new Map<string, SampleTripSpot>(
    template.spots.map((spot, index) => [`preview-${index}`, spot]),
  );
  const result: PreviewCluster[] = [];
  for (const meta of template.clusters) {
    const cluster = computed.find((entry) => entry.key === meta.key);
    const spots = cluster
      ? cluster.spotIds
          .map((id) => sampleSpotById.get(id))
          .filter((spot): spot is SampleTripSpot => spot !== undefined)
      : [];
    result.push({
      key: meta.key,
      name: isEn ? meta.nameEn : meta.name,
      color: colorForKey(meta.key),
      spots,
    });
  }
  return result.filter((cluster) => cluster.spots.length > 0);
}

function projectTemplate(template: SampleTripTemplate): Map<SampleTripSpot, ProjectedPoint> {
  const lats = template.spots.map((spot) => spot.lat);
  const lngs = template.spots.map((spot) => spot.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const latSpan = Math.max(maxLat - minLat, 0.001);
  const lngSpan = Math.max(maxLng - minLng, 0.001);
  const points = new Map<SampleTripSpot, ProjectedPoint>();
  for (const spot of template.spots) {
    points.set(spot, {
      x: PADDING + ((spot.lng - minLng) / lngSpan) * (VIEW_WIDTH - 2 * PADDING),
      y: PADDING + ((maxLat - spot.lat) / latSpan) * (VIEW_HEIGHT - 2 * PADDING),
    });
  }
  return points;
}

function clusterHull(
  spots: readonly SampleTripSpot[],
  points: Map<SampleTripSpot, ProjectedPoint>,
): { cx: number; cy: number; r: number } | null {
  const projected = spots
    .map((spot) => points.get(spot))
    .filter((point): point is ProjectedPoint => point !== undefined);
  if (projected.length === 0) {
    return null;
  }
  const cx = projected.reduce((sum, point) => sum + point.x, 0) / projected.length;
  const cy = projected.reduce((sum, point) => sum + point.y, 0) / projected.length;
  const radius = Math.max(
    ...projected.map((point) => Math.hypot(point.x - cx, point.y - cy)),
    0,
  );
  return { cx, cy, r: radius + 12 };
}

export function LandingCityPreview(): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const templates = useMemo(() => getLandingPreviewTemplates(), []);
  const [selectedId, setSelectedId] = useState<SampleTripTemplateId>(
    templates[0]?.id ?? 'dalat',
  );
  const [selectedClusterKey, setSelectedClusterKey] = useState<string | null>(null);
  const template = useMemo(
    () => templates.find((item) => item.id === selectedId) ?? templates[0] ?? null,
    [templates, selectedId],
  );

  const isEn = i18n.language === 'en';
  const previewClusters = useMemo(
    () => (template ? previewClustersOf(template, isEn) : []),
    [template, isEn],
  );
  const projection = useMemo(
    () => (template ? projectTemplate(template) : new Map<SampleTripSpot, ProjectedPoint>()),
    [template],
  );

  if (!template) {
    return null;
  }

  const cityLabel = isEn ? template.cityEn : template.city;
  const title = isEn ? template.titleEn : template.title;
  const description = isEn ? template.descriptionEn : template.description;

  const selectCity = (id: SampleTripTemplateId): void => {
    setSelectedId(id);
    setSelectedClusterKey(null);
  };

  const toggleCluster = (key: string): void => {
    setSelectedClusterKey(toggleSelectedCluster(selectedClusterKey, key));
  };

  return (
    <div className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-6">
      <div
        role="group"
        aria-label={t('landing.preview.citySelectorAria')}
        className="flex flex-wrap items-center justify-center gap-2"
      >
        {templates.map((item) => {
          const active = item.id === template.id;
          const label = isEn ? item.cityEn : item.city;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectCity(item.id)}
              className={`min-h-[40px] rounded-full px-4 text-sm font-semibold transition ${
                active
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
        <div className="lg:col-span-6">
          <div className="overflow-hidden rounded-2xl border border-slate-200/70 bg-slate-50 p-1.5">
            <svg
              viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
              role="img"
              aria-label={t('landing.preview.routeMapAria')}
              className="h-auto w-full rounded-xl"
            >
              <MapBackdrop templateId={template.id} />
              {previewClusters.map((cluster) => {
                const hull = clusterHull(cluster.spots, projection);
                const polyline = cluster.spots
                  .map((spot) => projection.get(spot))
                  .filter((point): point is ProjectedPoint => point !== undefined)
                  .map((point) => `${point.x},${point.y}`)
                  .join(' ');
                const isSelected = selectedClusterKey === cluster.key;
                const isDimmed = selectedClusterKey !== null && !isSelected;
                return (
                  <g key={cluster.key} opacity={isDimmed ? 0.35 : 1}>
                    {hull ? (
                      <circle
                        cx={hull.cx}
                        cy={hull.cy}
                        r={hull.r}
                        fill={withAlpha(cluster.color, isSelected ? 0.16 : 0.08)}
                        stroke={withAlpha(cluster.color, isSelected ? 0.65 : 0.35)}
                        strokeWidth={isSelected ? 2 : 1}
                        strokeDasharray={isSelected ? undefined : '4 4'}
                        className="cursor-pointer"
                        onClick={() => toggleCluster(cluster.key)}
                      />
                    ) : null}
                    {isSelected && hull ? (
                      <circle
                        cx={hull.cx}
                        cy={hull.cy}
                        r={hull.r + 5}
                        fill="none"
                        stroke={withAlpha(cluster.color, 0.25)}
                        strokeWidth={2}
                      />
                    ) : null}
                    {polyline.length > 0 ? (
                      <polyline
                        points={polyline}
                        fill="none"
                        stroke={cluster.color}
                        strokeWidth={isSelected ? 2.5 : 2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity="0.85"
                      />
                    ) : null}
                    {cluster.spots.map((spot, index) => {
                      const point = projection.get(spot);
                      if (!point) {
                        return null;
                      }
                      return (
                        <g
                          key={spot.name}
                          className="cursor-pointer"
                          onClick={() => toggleCluster(cluster.key)}
                        >
                          <circle
                            cx={point.x}
                            cy={point.y}
                            r={isSelected ? 11 : 10}
                            fill={cluster.color}
                            stroke="#ffffff"
                            strokeWidth={isSelected ? 2.5 : 2}
                          />
                          <text
                            x={point.x}
                            y={point.y}
                            textAnchor="middle"
                            dy="0.35em"
                            fontSize="9"
                            fontWeight="700"
                            fill="#ffffff"
                          >
                            {index + 1}
                          </text>
                        </g>
                      );
                    })}
                    {hull ? (
                      <ClusterLabel
                        cluster={cluster}
                        hull={hull}
                        otherHulls={previewClusters
                          .filter((entry) => entry.key !== cluster.key)
                          .map((entry) => clusterHull(entry.spots, projection))
                          .filter(
                            (entry): entry is { cx: number; cy: number; r: number } =>
                              entry !== null,
                          )}
                        onToggle={() => toggleCluster(cluster.key)}
                      />
                    ) : null}
                  </g>
                );
              })}
            </svg>
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-400">
            <Info className="h-3.5 w-3.5 shrink-0" />
            {t('landing.preview.tapClusterHint')}
          </p>
        </div>

        <div className="flex flex-col lg:col-span-6">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3 className="text-base font-bold text-slate-900 sm:text-lg">{title}</h3>
            <span className="text-xs font-medium text-slate-400">
              {t('landing.preview.clustersLabel', { count: previewClusters.length })}
              <span aria-hidden="true"> · </span>
              {t('landing.preview.spotsLabel', { count: template.spots.length })}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 sm:text-sm">{description}</p>
          <div className="mt-3.5 space-y-2.5">
            {previewClusters.map((cluster) => {
              const isSelected = selectedClusterKey === cluster.key;
              const isDimmed = selectedClusterKey !== null && !isSelected;
              return (
                <button
                  key={cluster.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggleCluster(cluster.key)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
                    isSelected
                      ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-500/20'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  } ${isDimmed ? 'opacity-35' : ''}`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: cluster.color }}
                    />
                    <span className="text-sm font-semibold text-slate-900">{cluster.name}</span>
                  </span>
                  <span
                    className="mt-2 block space-y-1.5 border-l-2 pl-3"
                    style={{ borderColor: withAlpha(cluster.color, 0.35) }}
                  >
                    {cluster.spots.map((spot) => (
                      <span key={spot.name} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-xs text-slate-600">
                          {isEn ? spot.nameEn : spot.name}
                        </span>
                        {spot.openingHours ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            <Clock className="h-3 w-3" />
                            {formatOpeningHoursDisplay(spot.openingHours, i18n.language)}
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => navigateTo(`/app?template=${template.id}`)}
            className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
          >
            {t('landing.preview.openSampleCta', { city: cityLabel })}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default LandingCityPreview;
