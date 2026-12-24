import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus, Search, X } from 'lucide-react';
import { parseMapLink, type GeoPoint, type GeoSearchResult } from '@travel-planner/shared';
import { describeApiError, type ApiClient } from '../lib/api';
import { createPlacesSessionToken, resolveSearchResult } from '../lib/placesSession';
import { SearchDropdown } from './SearchDropdown';

const SEARCH_DEBOUNCE_MS = 450;
const MIN_QUERY_LENGTH = 3;

export interface OmniboxPick {
  name: string;
  address?: string | null;
  lat: number;
  lng: number;
  openingHours?: string | null;
  isCustomName: boolean;
}

type OmniboxGeoResult = GeoSearchResult & { isCustomName?: boolean; hasRealAddress?: boolean };

export interface OmniboxProps {
  client: ApiClient;
  base: GeoPoint | null;
  onPick: (pick: OmniboxPick) => void;
  onCreate?: () => void;
  onError?: (message: string) => void;
  placeholder?: string;
  className?: string;
  /** Invoked when the user asks to pick a spot directly on the map. */
  onPickOnMap?: (query: string) => void;
  /** Render the results dropdown in a body portal so scrollable ancestors never clip it. */
  portalDropdown?: boolean;
}

export function Omnibox({
  client,
  base,
  onPick,
  onCreate,
  onError,
  placeholder,
  className = '',
  onPickOnMap,
  portalDropdown = false,
}: OmniboxProps): React.JSX.Element {
  const { t } = useTranslation();
  const resolvedPlaceholder = placeholder ?? t('omnibox.placeholder');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<OmniboxGeoResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [settledQuery, setSettledQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [portalRect, setPortalRect] = useState<{ left: number; top: number; width: number } | null>(
    null,
  );
  const sessionTokenRef = useRef<string>(createPlacesSessionToken());

  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      const wrapper = wrapperRef.current;
      const dropdown = dropdownRef.current;
      if (
        event.target instanceof Node &&
        ((wrapper && wrapper.contains(event.target)) ||
          (dropdown && dropdown.contains(event.target)))
      ) {
        return;
      }
      setDropdownOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const portalOpen = portalDropdown && dropdownOpen && !searching && !resolving;

  useLayoutEffect(() => {
    if (!portalOpen) {
      return;
    }
    const updateRect = (): void => {
      const wrapper = wrapperRef.current;
      if (!wrapper) {
        return;
      }
      const rect = wrapper.getBoundingClientRect();
      const width = Math.max(0, rect.width);
      const maxLeft = Math.max(8, window.innerWidth - width - 8);
      const left = Math.min(Math.max(8, rect.left), maxLeft);
      setPortalRect((previous) =>
        previous &&
        previous.left === left &&
        previous.top === rect.bottom &&
        previous.width === width
          ? previous
          : { left, top: rect.bottom, width },
      );
    };
    updateRect();
    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', updateRect, true);
    return () => {
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', updateRect, true);
    };
  }, [portalOpen]);

  const report = useCallback(
    (message: string) => {
      onError?.(message);
    },
    [onError],
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      setResolving(false);
      setSettledQuery('');
      return;
    }

    const parsed = parseMapLink(trimmed);

    if (parsed.kind === 'coordinates') {
      setResults([
        {
          name: parsed.name ?? `${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)}`,
          displayName: t('omnibox.pastedCoords'),
          lat: parsed.lat,
          lng: parsed.lng,
          source: 'photon',
          isCustomName: !parsed.name,
        },
      ]);
      setSearching(false);
      setSettledQuery(trimmed);
      return;
    }

    if (parsed.kind === 'shortlink') {
      let cancelled = false;
      setResolving(true);
      setResults([]);
      setSettledQuery('');
      client
        .resolveLink(parsed.url)
        .then((resolved) => {
          if (cancelled) {
            return;
          }
          setResults([
            {
              name: resolved.name ?? t('omnibox.resolvedLinkName'),
              displayName: `${resolved.lat.toFixed(5)}, ${resolved.lng.toFixed(5)}`,
              lat: resolved.lat,
              lng: resolved.lng,
              source: 'photon',
              isCustomName: !resolved.name,
            },
          ]);
        })
        .catch((caught: unknown) => {
          if (!cancelled) {
            report(describeApiError(caught));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setResolving(false);
            setSettledQuery(trimmed);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (/^https?:\/\//i.test(trimmed)) {
      setResults([]);
      setSearching(false);
      setSettledQuery(trimmed);
      return;
    }

    if (trimmed.length < MIN_QUERY_LENGTH) {
      setResults([]);
      setSearching(false);
      setResolving(false);
      setSettledQuery('');
      return;
    }

    let cancelled = false;
    setSearching(true);
    setSettledQuery('');
    const timer = window.setTimeout(() => {
      client
        .searchGeo({
          q: trimmed,
          lat: base?.lat,
          lng: base?.lng,
          limit: 6,
          sessionToken: sessionTokenRef.current,
        })
        .then((found) => {
          if (!cancelled) {
            setResults(
              found.map((entry) => ({ ...entry, isCustomName: false, hasRealAddress: true })),
            );
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResults([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setSearching(false);
            setSettledQuery(trimmed);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, client, base, report, t]);

  const choose = (result: OmniboxGeoResult): void => {
    const activeToken = sessionTokenRef.current;
    sessionTokenRef.current = createPlacesSessionToken();

    const finishPick = (resolved: OmniboxGeoResult): void => {
      const address =
        resolved.hasRealAddress && resolved.displayName.trim().length > 0
          ? resolved.displayName.trim()
          : null;
      onPick({
        name: resolved.name,
        address,
        lat: resolved.lat,
        lng: resolved.lng,
        openingHours: resolved.openingHours ?? null,
        isCustomName: Boolean(resolved.isCustomName),
      });
      setQuery('');
      setResults([]);
      setSettledQuery('');
      setDropdownOpen(false);
      inputRef.current?.blur();
    };

    if (!result.pendingDetails || !result.placeId) {
      finishPick(result);
      return;
    }

    setResolving(true);
    void resolveSearchResult(client, result, activeToken)
      .then((resolved) => {
        finishPick(resolved);
      })
      .catch((caught: unknown) => {
        report(describeApiError(caught));
      })
      .finally(() => {
        setResolving(false);
      });
  };

  const clear = (): void => {
    setQuery('');
    setResults([]);
    setSettledQuery('');
    setDropdownOpen(false);
    inputRef.current?.focus();
  };

  const busy = searching || resolving;
  const trimmedQuery = query.trim();
  const showDropdown = dropdownOpen && !busy;

  return (
    <div ref={wrapperRef} className={`relative ${className}`}>
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setDropdownOpen(true);
            }}
            onFocus={() => setDropdownOpen(true)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setQuery('');
                setResults([]);
                setSettledQuery('');
                setDropdownOpen(false);
                event.currentTarget.blur();
                return;
              }
              const first = results[0];
              if (event.key === 'Enter' && first) {
                event.preventDefault();
                choose(first);
              }
            }}
            placeholder={resolvedPlaceholder}
            aria-label={resolvedPlaceholder}
            className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 py-2 pl-9 pr-14 text-[13px] font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
          <span className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-600" /> : null}
            {query.length > 0 ? (
              <button
                type="button"
                onClick={clear}
                title={t('omnibox.clear')}
                aria-label={t('omnibox.clear')}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-200 hover:text-slate-600"
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </span>
        </div>
        {onCreate ? (
          <button
            type="button"
            onClick={onCreate}
            title={t('omnibox.addSpotTitle')}
            aria-label={t('omnibox.addSpotTitle')}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm transition hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {showDropdown && portalDropdown && portalRect !== null && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={dropdownRef}
              style={{
                position: 'fixed',
                left: portalRect.left,
                top: portalRect.top,
                width: portalRect.width,
                zIndex: 1050,
              }}
            >
              <SearchDropdown
                inline
                results={results}
                query={query}
                settled={settledQuery === trimmedQuery}
                base={base}
                onSelect={choose}
                onPickOnMap={
                  onPickOnMap
                    ? (q) => {
                        setDropdownOpen(false);
                        onPickOnMap(q);
                      }
                    : undefined
                }
                onPasteQuery={(text) => {
                  setQuery(text);
                  setDropdownOpen(true);
                }}
                onClipboardError={report}
              />
            </div>,
            document.body,
          )
        : null}

      {showDropdown && !portalDropdown ? (
        <SearchDropdown
          inline={false}
          results={results}
          query={query}
          settled={settledQuery === trimmedQuery}
          base={base}
          onSelect={choose}
          onPickOnMap={
            onPickOnMap
              ? (q) => {
                  setDropdownOpen(false);
                  onPickOnMap(q);
                }
              : undefined
          }
          onPasteQuery={(text) => {
            setQuery(text);
            setDropdownOpen(true);
          }}
          onClipboardError={report}
        />
      ) : null}
    </div>
  );
}
