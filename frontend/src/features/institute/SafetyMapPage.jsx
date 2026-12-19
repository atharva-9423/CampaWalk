import { useCallback, useEffect, useState } from 'react';
import { Filter, MapPin } from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { SheetModal } from '../../components/SheetModal';
import { StatusBadge } from '../../components/StatusBadge';
import { AuthImage } from '../../components/AuthImage';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { HAZARD_CATEGORIES, REPORT_STATUS_META } from '../../utils/constants';
import { formatCoords, formatDateTime } from '../../utils/formatters';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function SafetyMapPage() {
  const [hazards, setHazards] = useState([]);
  const [category, setCategory] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);

  const loadMapHazards = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getSafetyMapHazards({
        category: category || undefined,
        status: statusFilter || undefined,
      });
      const list = res.hazards || [];
      setHazards(list);
      setSelected((prev) =>
        prev ? list.find((item) => item.reportId === prev.reportId) || null : null
      );
    } catch (err) {
      if (!silent) setError(err.message || 'Could not load safety map records.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [category, statusFilter]);

  useEffect(() => {
    loadMapHazards();
  }, [loadMapHazards]);

  useLiveRefresh(() => loadMapHazards({ silent: true }), { intervalMs: 8000 });

  return (
    <div className="space-y-5 animate-cw-fade">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            Safety Map
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            OpenStreetMap inspection of real hazard records within your institution&apos;s authorized coverage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase text-cherry mr-1">
            <Filter className="w-3.5 h-3.5" />
            Filters
          </div>
          <select
            aria-label="Filter by hazard category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="cw-input w-auto py-2 px-3.5 text-xs rounded-full font-bold"
          >
            <option value="">All categories</option>
            {HAZARD_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by report status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="cw-input w-auto py-2 px-3.5 text-xs rounded-full font-bold"
          >
            <option value="">All statuses</option>
            {Object.entries(REPORT_STATUS_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {Object.entries(REPORT_STATUS_META).map(([key, meta]) => (
          <span
            key={key}
            className="inline-flex items-center gap-1.5 rounded-full bg-vanilla-light border border-greige px-3 py-1 text-[11px] font-bold text-bordeaux shadow-nb-sm"
          >
            <span className="w-2.5 h-2.5 rounded-full border border-greige" style={{ backgroundColor: meta.color }} />
            {meta.label}
          </span>
        ))}
      </div>

      {loading ? (
        <LoadingState message="Loading safety map hazards..." />
      ) : error ? (
        <ErrorState message={error} onRetry={loadMapHazards} />
      ) : (
        <div className="space-y-4">
          <LeafletMapView
            hazards={hazards}
            onSelectHazard={setSelected}
            className="h-[420px] sm:h-[520px] lg:h-[600px]"
          />

          {hazards.length === 0 && (
            <EmptyState
              icon={MapPin}
              title="No hazards match the selected filters"
              description="No real hazard coordinates exist in the database for your institution with these filters. Artificial map markers are never displayed."
            />
          )}
        </div>
      )}

      <SheetModal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.categoryLabel || selected?.category}
        subtitle={
          selected?.locationLabel ||
          (selected ? formatCoords(selected.latitude, selected.longitude) : '')
        }
        pillLabel={selected?.reportId}
        tone="cherry"
      >
        {selected && (
          <>
            <div className="rounded-[1.25rem] bg-vanilla-light border border-greige shadow-nb-sm p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="cw-label mb-0">Status</span>
                <StatusBadge status={selected.status} />
              </div>
              <p className="text-sm text-charcoal leading-relaxed">{selected.description}</p>
              <p className="text-xs font-semibold text-greige-dark">
                Coordinates: {formatCoords(selected.latitude, selected.longitude)}
              </p>
              <p className="text-xs font-semibold text-greige-dark">
                Submitted: {formatDateTime(selected.submittedAt)}
              </p>
            </div>
            {selected.imageUrl && (
              <div className="rounded-[1.25rem] bg-vanilla-light border border-greige p-2 overflow-hidden">
                <AuthImage
                  src={selected.imageUrl}
                  alt="Hazard photograph"
                  className="w-full max-h-72 object-contain rounded-xl bg-oat-light"
                />
              </div>
            )}
          </>
        )}
      </SheetModal>
    </div>
  );
}
