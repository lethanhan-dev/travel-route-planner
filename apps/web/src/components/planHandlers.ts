import type { Spot } from '@travel-planner/shared';
import type { OmniboxPick } from './Omnibox';

/** Callbacks the shell (`App`) owns and hands to the desktop / mobile layouts. */
export interface PlannerHandlers {
  onEditSpot: (spot: Spot) => void;
  onCreateSpot: () => void;
  /** Called when the user pins a coordinate directly on the map. */
  onCreateSpotAt: (lat: number, lng: number) => void;
  /** Called when the omnibox resolves a search result or pasted link. */
  onCreateSpotFromPick: (pick: OmniboxPick) => void;
  onEditBase: () => void;
  onOpenMaps: (url: string, warnings: readonly string[]) => void;
  onFocusCluster: (clusterKey: string) => void;
}

/** Opens a Google Maps URL, surfacing waypoint warnings through the toast. */
export function openGoogleMapsUrl(url: string, warnings: readonly string[]): string | null {
  window.open(url, '_blank', 'noopener,noreferrer');
  return warnings.length > 0 ? warnings.join(' ') : null;
}
