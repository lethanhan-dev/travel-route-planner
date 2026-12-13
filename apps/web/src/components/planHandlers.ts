import type { MessageRef, Spot } from '@travel-planner/shared';
import { translateMessage } from '../i18n';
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
  onOpenMaps: (url: string, warnings: readonly MessageRef[]) => void;
  onFocusCluster: (clusterKey: string) => void;
  /** Pans the map to a spot and opens its popup. */
  onFocusSpot: (spotId: string) => void;
  /** Opens the "create trip with spots" modal. */
  onOpenCreateTrip: () => void;
}

/** Opens a Google Maps URL, surfacing waypoint warnings through the toast. */
export function openGoogleMapsUrl(url: string, warnings: readonly MessageRef[]): string | null {
  window.open(url, '_blank', 'noopener,noreferrer');
  return warnings.length > 0 ? warnings.map((warning) => translateMessage(warning)).join(' ') : null;
}
