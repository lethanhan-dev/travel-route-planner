import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, MapPin, Plus, Search, X } from 'lucide-react';
import { parseMapLink, type GeoPoint, type GeoSearchResult } from '@travel-planner/shared';
import { describeApiError, type ApiClient } from '../lib/api';

const SEARCH_DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 2;

export interface OmniboxPick {
  name: string;
  lat: number;
  lng: number;
}

export interface OmniboxProps {
  client: ApiClient;
  base: GeoPoint | null;
  onPick: (pick: OmniboxPick) => void;
  onCreate?: () => void;
  onError?: (message: string) => void;
  placeholder?: string;
  className?: string;
}

function resultKey(result: GeoSearchResult, index: number): string {
  return `${result.source}-${result.lat.toFixed(6)}-${result.lng.toFixed(6)}-${index}`;
}

export function Omnibox({
  client,
  base,
  onPick,
  onCreate,
  onError,
  placeholder,
  className = '',
}: OmniboxProps): React.JSX.Element {
  const { t } = useTranslation();
  const resolvedPlaceholder = placeholder ?? t('omnibox.placeholder');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [settledQuery, setSettledQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      const wrapper = wrapperRef.current;
      if (wrapper && event.target instanceof Node && wrapper.contains(event.target)) {
        return;
      }
      setDropdownOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const report = useCallback(
    (message: string) => {
      onError?.(message);
    },
    [onError],
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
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
          name: `${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)}`,
          displayName: t('omnibox.pastedCoords'),
          lat: parsed.lat,
          lng: parsed.lng,
          source: 'photon',
        },
      ]);
      setSearching(false);
      return;
    }

    if (parsed.kind === 'shortlink') {
      let cancelled = false;
      setResolving(true);
      setResults([]);
      client
        .resolveLink(parsed.url)
        .then((resolved) => {
          if (cancelled) {
            return;
          }
          setResults([
            {
              name: t('omnibox.resolvedLinkName'),
              displayName: `${resolved.lat.toFixed(5)}, ${resolved.lng.toFixed(5)}`,
              lat: resolved.lat,
              lng: resolved.lng,
              source: 'photon',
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
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (/^https?:\/\//i.test(trimmed)) {
      setResults([]);
      setSearching(false);
      setSettledQuery('');
      return;
    }

    let cancelled = false;
    setSearching(true);
    setSettledQuery('');
    const timer = window.setTimeout(() => {
      client
        .searchGeo({ q: trimmed, lat: base?.lat, lng: base?.lng, limit: 6 })
        .then((found) => {
          if (!cancelled) {
            setResults(found);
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

  const choose = (result: GeoSearchResult): void => {
    onPick({ name: result.name, lat: result.lat, lng: result.lng });
    setQuery('');
    setResults([]);
    setSettledQuery('');
    setDropdownOpen(false);
    inputRef.current?.blur();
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
  const showNoResults =
    dropdownOpen &&
    !busy &&
    results.length === 0 &&
    trimmedQuery.length >= MIN_QUERY_LENGTH &&
    settledQuery === trimmedQuery;
  const showDropdown = dropdownOpen && !busy && (results.length > 0 || showNoResults);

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

      {showDropdown ? (
        results.length > 0 ? (
          <ul className="absolute inset-x-0 top-full z-[1050] mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl thin-scrollbar">
            {results.map((result, index) => (
              <li key={resultKey(result, index)}>
                <button
                  type="button"
                  onClick={() => choose(result)}
                  className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50"
                >
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" />
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-slate-800">
                      {result.name}
                    </span>
                    <span className="block truncate text-[11px] text-slate-400">
                      {result.displayName}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="absolute inset-x-0 top-full z-[1050] mt-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-400 shadow-xl">
            {t('omnibox.noResults')}
          </div>
        )
      ) : null}
    </div>
  );
}
