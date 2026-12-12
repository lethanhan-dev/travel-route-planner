import { useEffect, useMemo, useState } from 'react';
import {
  Loader2,
  MapPin,
  Search,
  Trash2,
} from 'lucide-react';
import { SpotCategory, parseMapLink, type GeoSearchResult, type Spot } from '@travel-planner/shared';
import type { ApiClient } from '../lib/api';
import { describeApiError } from '../lib/api';
import { SPOT_CATEGORY_OPTIONS } from '../lib/categories';
import { Modal, Spinner } from './common';
import type { BaseDraft, SpotDraft } from '../hooks/useTripPlanner';

export type SpotModalMode = 'create' | 'edit' | 'base';

export interface SpotModalProps {
  mode: SpotModalMode;
  open: boolean;
  client: ApiClient;
  spot?: Spot | null;
  baseName?: string | null;
  base?: { lat: number; lng: number } | null;
  /** Prefills a brand-new spot (map pin or omnibox pick). */
  initialPoint?: { lat: number; lng: number } | null;
  initialName?: string | null;
  onClose: () => void;
  onCreate: (draft: SpotDraft) => Promise<Spot | null>;
  onUpdate: (spotId: string, draft: SpotDraft) => Promise<Spot | null>;
  onSaveBase: (draft: BaseDraft) => Promise<void>;
  onDelete?: (spotId: string) => Promise<void>;
  layout?: 'desktop' | 'mobile';
}

const SEARCH_DEBOUNCE_MS = 350;

interface FormState {
  name: string;
  lat: string;
  lng: string;
  category: SpotCategory;
  notes: string;
}

function toForm(spot: Spot | null | undefined): FormState {
  return {
    name: spot?.name ?? '',
    lat: spot ? String(spot.lat) : '',
    lng: spot ? String(spot.lng) : '',
    category: normalizeCategory(spot?.category),
    notes: spot?.notes ?? '',
  };
}

function toDraftForm(
  point: { lat: number; lng: number } | null | undefined,
  name: string | null | undefined,
  fallback: FormState,
): FormState {
  if (!point) {
    return { ...fallback, name: name ?? fallback.name };
  }
  return {
    ...fallback,
    name: name ?? fallback.name,
    lat: String(point.lat),
    lng: String(point.lng),
  };
}

function toBaseForm(baseName: string | null | undefined, base: { lat: number; lng: number } | null | undefined): FormState {
  return {
    name: baseName ?? '',
    lat: base ? String(base.lat) : '',
    lng: base ? String(base.lng) : '',
    category: SpotCategory.LODGING,
    notes: '',
  };
}

function normalizeCategory(value: SpotCategory | string | null | undefined): SpotCategory {
  const options = SPOT_CATEGORY_OPTIONS.map((option) => option.value);
  return options.find((candidate) => candidate === value) ?? SpotCategory.LANDMARK;
}

export function SpotModal({
  mode,
  open,
  client,
  spot,
  baseName,
  base,
  initialPoint = null,
  initialName = null,
  onClose,
  onCreate,
  onUpdate,
  onSaveBase,
  onDelete,
  layout = 'desktop',
}: SpotModalProps): React.JSX.Element | null {
  const [form, setForm] = useState<FormState>(() => toForm(spot));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setQuery('');
    setResults([]);
    if (mode === 'base') {
      setForm(toBaseForm(baseName, base));
      return;
    }
    if (mode === 'create') {
      setForm(toDraftForm(initialPoint, initialName, toForm(null)));
      return;
    }
    setForm(toForm(spot));
  }, [open, mode, spot, baseName, base, initialPoint, initialName]);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([]);
      return;
    }
    const trimmed = query.trim();
    const direct = parseMapLink(trimmed);

    if (direct.kind === 'coordinates') {
      setResults([
        {
          name: `${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)}`,
          displayName: 'Toạ độ dán trực tiếp',
          lat: direct.lat,
          lng: direct.lng,
          source: 'photon',
        },
      ]);
    }

    if (direct.kind === 'shortlink') {
      setResolving(true);
      client
        .resolveLink(direct.url)
        .then((resolved) => {
          setResults([
            {
              name: `${resolved.lat.toFixed(5)}, ${resolved.lng.toFixed(5)}`,
              displayName: 'Toạ độ từ liên kết Google Maps',
              lat: resolved.lat,
              lng: resolved.lng,
              source: 'photon',
            },
          ]);
        })
        .catch((caught: unknown) => setError(describeApiError(caught)))
        .finally(() => setResolving(false));
    }

    if (direct.kind === 'unsupported' && !/^https?:\/\//i.test(trimmed)) {
      const controller = new AbortController();
      setSearching(true);
      const timer = window.setTimeout(() => {
        client
          .searchGeo({
            q: trimmed,
            lat: base?.lat,
            lng: base?.lng,
            limit: 6,
          })
          .then((found) => setResults(found))
          .catch(() => setResults([]))
          .finally(() => setSearching(false));
      }, SEARCH_DEBOUNCE_MS);

      return () => {
        window.clearTimeout(timer);
        controller.abort();
      };
    }

    return undefined;
  }, [query, open, client, base]);

  const parsed = useMemo(() => parseMapLink(`${form.lat},${form.lng}`), [form.lat, form.lng]);

  const validCoordinates = parsed.kind === 'coordinates';
  const title = mode === 'base' ? 'Đặt khách sạn Base' : mode === 'create' ? 'Thêm địa điểm' : 'Sửa địa điểm';
  const submitLabel = mode === 'base' ? 'Lưu Base' : mode === 'create' ? 'Thêm điểm' : 'Lưu thay đổi';

  const applyResult = (result: GeoSearchResult): void => {
    setForm((current) => ({
      ...current,
      name: current.name.trim().length > 0 ? current.name : result.name,
      lat: String(result.lat),
      lng: String(result.lng),
    }));
    setResults([]);
    setQuery('');
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!validCoordinates) {
      setError('Toạ độ không hợp lệ. Nhập theo dạng 11.9404, 108.4419.');
      return;
    }
    if (form.name.trim().length === 0) {
      setError(mode === 'base' ? 'Vui lòng nhập tên khách sạn.' : 'Vui lòng nhập tên địa điểm.');
      return;
    }
    const lat = Number(form.lat);
    const lng = Number(form.lng);
    setSaving(true);
    setError(null);
    try {
      if (mode === 'base') {
        await onSaveBase({ name: form.name.trim(), lat, lng });
      } else if (mode === 'create') {
        const created = await onCreate({
          name: form.name.trim(),
          lat,
          lng,
          category: form.category,
          notes: form.notes,
        });
        if (!created) {
          setError('Không thể lưu địa điểm.');
          return;
        }
      } else if (spot) {
        const updated = await onUpdate(spot.id, {
          name: form.name.trim(),
          lat,
          lng,
          category: form.category,
          notes: form.notes,
        });
        if (!updated) {
          setError('Không thể lưu thay đổi.');
          return;
        }
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const onRemove = async (): Promise<void> => {
    if (!spot || !onDelete) {
      return;
    }
    setSaving(true);
    try {
      await onDelete(spot.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const sheet = layout === 'mobile';

  return (
    <Modal
      open={open}
      title={title}
      description={
        mode === 'base'
          ? 'Base là điểm xuất phát của mọi tuyến đường và tâm của cụm theo hướng.'
          : 'Tìm kiếm, dán liên kết Google Maps hoặc nhập toạ độ thủ công.'
      }
      onClose={onClose}
      widthClass={sheet ? 'max-w-lg' : 'max-w-lg'}
      footer={
        <>
          {mode === 'edit' && onDelete && spot ? (
            <button
              type="button"
              onClick={() => void onRemove()}
              disabled={saving}
              className="mr-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xoá
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-100"
          >
            Huỷ
          </button>
          <button
            type="submit"
            form="spot-modal-form"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {submitLabel}
          </button>
        </>
      }
    >
      <form id="spot-modal-form" className="space-y-3" onSubmit={(event) => void onSubmit(event)}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Tìm quán, dán link Google Maps hoặc tọa độ..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-9 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/15"
          />
          {searching || resolving ? (
            <Spinner className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-600" />
          ) : null}
        </div>

        {results.length > 0 ? (
          <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 thin-scrollbar">
            {results.map((result, index) => (
              <li key={`${result.lat}-${result.lng}-${index}`}>
                <button
                  type="button"
                  onClick={() => applyResult(result)}
                  className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50"
                >
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" />
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-slate-800">{result.name}</span>
                    <span className="block truncate text-[11px] text-slate-400">{result.displayName}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            {mode === 'base' ? 'Tên khách sạn' : 'Tên địa điểm'}
          </span>
          <input
            type="text"
            required
            maxLength={160}
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.currentTarget.value }))}
            placeholder={mode === 'base' ? 'Khách sạn: Chợ Đà Lạt' : 'Quán cà phê Tùng'}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">Vĩ độ</span>
            <input
              type="text"
              inputMode="decimal"
              required
              value={form.lat}
              onChange={(event) => setForm((current) => ({ ...current, lat: event.currentTarget.value }))}
              placeholder="11.9404"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">Kinh độ</span>
            <input
              type="text"
              inputMode="decimal"
              required
              value={form.lng}
              onChange={(event) => setForm((current) => ({ ...current, lng: event.currentTarget.value }))}
              placeholder="108.4419"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
            />
          </label>
        </div>

        {mode !== 'base' ? (
          <div>
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">Danh mục</span>
            <div className="flex flex-wrap gap-1.5">
              {SPOT_CATEGORY_OPTIONS.map((option) => {
                const active = option.value === form.category;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setForm((current) => ({ ...current, category: option.value }))}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {mode !== 'base' ? (
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">Ghi chú</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={form.notes}
              onChange={(event) => setForm((current) => ({ ...current, notes: event.currentTarget.value }))}
              placeholder="Mẹo nhỏ, giờ mở cửa, món nên thử..."
              className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
            />
          </label>
        ) : null}

        {error ? (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">{error}</p>
        ) : null}
      </form>
    </Modal>
  );
}
