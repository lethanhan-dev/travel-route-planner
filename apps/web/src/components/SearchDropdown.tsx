import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardPaste, ExternalLink, MapPin, SearchX } from 'lucide-react';
import { haversineKm, type GeoPoint, type GeoSearchResult } from '@travel-planner/shared';
import { formatKm } from '../lib/format';

const MIN_QUERY_LENGTH = 3;

export interface GoogleMapsFallbackLink {
  url: string;
  isDirectLink: boolean;
}

/**
 * Builds the Google Maps destination for a search query. Recognized Google Maps
 * links are used directly (normalized to HTTPS); anything else falls back to a
 * Google Maps search URL so arbitrary schemes and hosts are never rendered.
 */
export function buildGoogleMapsFallbackUrl(query: string): GoogleMapsFallbackLink {
  const trimmed = query.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const hostname = parsed.hostname.toLowerCase();
      const pathname = parsed.pathname.toLowerCase();
      const protocolAllowed = parsed.protocol === 'https:' || parsed.protocol === 'http:';
      const isGoogleMapsHost =
        hostname === 'maps.app.goo.gl' ||
        (hostname === 'goo.gl' && pathname.startsWith('/maps')) ||
        /^maps\.google\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/.test(hostname) ||
        (/^(?:www\.|m\.)?google\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/.test(hostname) &&
          pathname.startsWith('/maps'));
      if (protocolAllowed && isGoogleMapsHost) {
        parsed.protocol = 'https:';
        return { url: parsed.toString(), isDirectLink: true };
      }
    } catch {
      // Invalid URL: fall through to the search fallback below.
    }
  }
  return {
    url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(trimmed)}`,
    isDirectLink: false,
  };
}

export interface SearchDropdownProps {
  results: readonly GeoSearchResult[];
  query: string;
  settled: boolean;
  base?: GeoPoint | null;
  /** `inline` renders in-flow inside scrollable modals so it is never clipped. */
  inline?: boolean;
  onSelect: (result: GeoSearchResult) => void;
  onPickOnMap?: (query: string) => void;
  onPasteQuery?: (text: string) => void;
  onClipboardError?: (message: string) => void;
}

function resultKey(result: GeoSearchResult, index: number): string {
  return `${result.source}-${result.lat.toFixed(6)}-${result.lng.toFixed(6)}-${index}`;
}

/**
 * Reusable search-results dropdown with a friendly Google Maps fallback so the
 * search surface never renders blank when a query yields nothing.
 */
export function SearchDropdown({
  results,
  query,
  settled,
  base = null,
  inline = false,
  onSelect,
  onPickOnMap,
  onPasteQuery,
  onClipboardError,
}: SearchDropdownProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const trimmedQuery = query.trim();
  const { url: mapsUrl, isDirectLink } = buildGoogleMapsFallbackUrl(trimmedQuery);

  const readClipboard = useCallback(async () => {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      onClipboardError?.(t('searchFallback.pasteClipboardDenied'));
      return;
    }
    try {
      const text = await clipboard.readText();
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        onClipboardError?.(t('searchFallback.pasteClipboardEmpty'));
      } else {
        onPasteQuery?.(trimmed);
      }
    } catch {
      onClipboardError?.(t('searchFallback.pasteClipboardDenied'));
    }
  }, [onClipboardError, onPasteQuery, t]);

  const container = inline
    ? 'mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm'
    : 'absolute inset-x-0 top-full z-[1050] mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl';

  if (results.length > 0) {
    return (
      <div className={container}>
        <ul className="max-h-64 overflow-y-auto p-1 thin-scrollbar">
          {results.map((result, index) => (
            <li key={resultKey(result, index)}>
              <button
                type="button"
                onClick={() => onSelect(result)}
                className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50"
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-slate-800">
                    {result.name}
                  </span>
                  <span className="block truncate text-[11px] text-slate-500">
                    {result.displayName}
                  </span>
                </span>
                {result.region ? (
                  <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {result.region}
                  </span>
                ) : base && !result.pendingDetails ? (
                  <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {formatKm(haversineKm(base, result))}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
        <div className="border-t border-slate-100 bg-slate-50/60 px-2.5 py-2">
          <p className="text-[10.5px] font-medium text-slate-400">
            {t('searchFallback.notMatchHint')}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <a
              href={mapsUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-50"
            >
              <ExternalLink className="h-3 w-3" />
              {t('searchFallback.openGoogleMaps')}
            </a>
            {onPickOnMap ? (
              <button
                type="button"
                onClick={() => onPickOnMap(trimmedQuery)}
                className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-50"
              >
                <MapPin className="h-3 w-3" />
                {t('searchFallback.pickOnMap')}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  if (settled && trimmedQuery.length >= MIN_QUERY_LENGTH) {
    return (
      <div className={container}>
        <div className="px-2.5 py-2.5">
          <div className="flex items-center gap-1.5 px-0.5 pb-2">
            <SearchX className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <p className="text-xs font-semibold text-slate-700">{t('searchFallback.notFound')}</p>
          </div>
          <div className="space-y-1.5">
            <a
              href={mapsUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand-50 px-2 py-1.5 text-[11.5px] font-semibold text-brand-700 transition hover:bg-brand-100"
            >
              {isDirectLink
                ? t('searchFallback.openGoogleMaps')
                : t('searchFallback.openGoogleMapsQuery', { query: trimmedQuery })}
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
            {onPickOnMap ? (
              <button
                type="button"
                onClick={() => onPickOnMap(trimmedQuery)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11.5px] font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <MapPin className="h-3 w-3 shrink-0" />
                {t('searchFallback.pickOnMapFull')}
              </button>
            ) : null}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2">
            <p className="min-w-0 flex-1 text-[10.5px] leading-snug text-slate-500">
              {t('searchFallback.pasteLinkTip')}
            </p>
            {onPasteQuery ? (
              <button
                type="button"
                onClick={() => void readClipboard()}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100"
              >
                <ClipboardPaste className="h-3 w-3" />
                {t('searchFallback.pasteLink')}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return null;
}
