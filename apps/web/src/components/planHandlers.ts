import type { MessageRef, Spot, Trip } from '@travel-planner/shared';
import { translateMessage } from '../i18n';
import type { OmniboxPick } from './Omnibox';

/** Callbacks the shell (`App`) owns and hands to the desktop / mobile layouts. */
export interface PlannerHandlers {
  onEditSpot: (spot: Spot) => void;
  onCreateSpot: () => void;
  /** Called when the omnibox resolves a search result or pasted link. */
  onCreateSpotFromPick: (pick: OmniboxPick) => void;
  onEditBase: () => void;
  onOpenMaps: (url: string, warnings: readonly MessageRef[]) => void;
  onFocusCluster: (clusterKey: string) => void;
  /** Pans the map to a spot and opens its popup. */
  onFocusSpot: (spotId: string) => void;
  /** Opens the "create trip with spots" modal. */
  onOpenCreateTrip: () => void;
  /** Opens the sample-trip picker modal. */
  onOpenSampleTrips: () => void;
  /** Opens the trip metadata modal (title / description / starting point). */
  onEditTrip: (trip: Trip) => void;
  /** Opens the trip sharing modal. */
  onShareTrip: () => void;
  /** Opens the login/register modal (optionally for the guest trip limit). */
  onOpenAuth: (mode?: 'login' | 'register', reason?: 'default' | 'limit') => void;
  /** Starts a map pick session seeded from the omnibox search query. */
  onStartMapPickFromOmnibox?: (initialName?: string) => void;
  /** Starts live GPS navigation (Trip Runner) toward a spot inside a cluster. */
  onStartNavigation?: (spot: Spot, clusterKey: string) => void;
}

/** Opens a Google Maps URL, surfacing waypoint warnings through the toast. */
export function openGoogleMapsUrl(url: string, warnings: readonly MessageRef[]): string | null {
  window.open(url, '_blank', 'noopener,noreferrer');
  return warnings.length > 0 ? warnings.map((warning) => translateMessage(warning)).join(' ') : null;
}
