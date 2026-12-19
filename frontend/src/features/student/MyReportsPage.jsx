import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, MapPin, Plus } from 'lucide-react';
import { SheetModal } from '../../components/SheetModal';
import { StatusBadge } from '../../components/StatusBadge';
import { AuthImage } from '../../components/AuthImage';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { formatCoords, formatDateTime, formatShortDate } from '../../utils/formatters';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function MyReportsPage() {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);

  const loadReports = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getMyReports();
      const list = res.reports || [];
      setReports(list);
      setSelected((prev) =>
        prev ? list.find((item) => item.reportId === prev.reportId) || null : null
      );
    } catch (err) {
      if (!silent) setError(err.message || 'Unable to load your submitted reports.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  useLiveRefresh(() => loadReports({ silent: true }), { intervalMs: 8000 });

  return (
    <div className="space-y-5 animate-cw-fade">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            My Reports
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            Track verification and resolution updates on hazards you submitted.
          </p>
        </div>
        <Link
          to="/student/reports/new"
          className="cw-pill-btn bg-mutedred text-vanilla hover:bg-cherry self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          New report
        </Link>
      </div>

      {loading && <LoadingState message="Loading your hazard reports..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadReports} />}
      {!loading && !error && reports.length === 0 && (
        <EmptyState
          icon={FileText}
          title="No reports found"
          description="You have not submitted any road-safety hazard reports yet. Reports you submit are saved persistently and reviewed by your institution."
          action={
            <Link
              to="/student/reports/new"
              className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux"
            >
              Report a hazard
            </Link>
          }
        />
      )}

      {!loading && !error && reports.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {reports.map((report) => (
            <button
              key={report.reportId}
              type="button"
              onClick={() => setSelected(report)}
              className="cw-card p-5 text-left transition-all hover:bg-gold-soft hover:shadow-nb-md space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-cherry">
                    {report.reportId}
                  </span>
                  <h2 className="text-lg font-black text-bordeaux mt-0.5">
                    {report.categoryLabel || report.category}
                  </h2>
                </div>
                <StatusBadge status={report.status} />
              </div>

              <p className="text-sm text-charcoal-light line-clamp-2 leading-relaxed">
                {report.description}
              </p>

              <div className="pt-2 border-t border-greige-light flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-greige-dark">
                <span className="inline-flex items-center gap-1 truncate max-w-[65%]">
                  <MapPin className="w-3.5 h-3.5 shrink-0 text-cherry" />
                  {report.locationLabel || formatCoords(report.latitude, report.longitude)}
                </span>
                <span>{formatShortDate(report.submittedAt)}</span>
              </div>
            </button>
          ))}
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
              <div className="flex items-center justify-between gap-2">
                <span className="cw-label mb-0">Current Status</span>
                <StatusBadge status={selected.status} />
              </div>
              <p className="text-sm text-charcoal leading-relaxed">{selected.description}</p>
              <p className="text-xs font-bold text-greige-dark">
                Submitted: {formatDateTime(selected.submittedAt)}
              </p>
            </div>

            {selected.imageUrl && (
              <div className="rounded-[1.25rem] overflow-hidden bg-vanilla-light border border-greige p-2">
                <AuthImage
                  src={selected.imageUrl}
                  alt="Submitted hazard photograph"
                  className="w-full max-h-72 object-contain rounded-xl bg-oat-light"
                />
              </div>
            )}

            {(selected.adminNotes || selected.rejectionReason || selected.resolutionDescription) && (
              <div
                className={`rounded-[1.25rem] border border-greige shadow-nb-sm p-4 space-y-2 ${
                  selected.status === 'REJECTED'
                    ? 'bg-mutedred text-vanilla'
                    : 'bg-bordeaux text-vanilla'
                }`}
              >
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-gold">
                  Institutional Update
                </p>
                {selected.adminNotes && <p className="text-sm">{selected.adminNotes}</p>}
                {selected.rejectionReason && (
                  <p className="text-sm font-bold">Reason: {selected.rejectionReason}</p>
                )}
                {selected.resolutionDescription && (
                  <p className="text-sm">Resolution: {selected.resolutionDescription}</p>
                )}
              </div>
            )}

            {selected.statusHistory?.length > 0 && (
              <div className="rounded-[1.25rem] bg-vanilla-light border border-greige shadow-nb-sm p-4 space-y-3">
                <h3 className="cw-label mb-0">Status Timeline</h3>
                <ol className="space-y-3">
                  {selected.statusHistory.map((entry, idx) => (
                    <li key={idx} className="border-l-2 border-cherry pl-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-bordeaux">
                          {entry.status?.replace(/_/g, ' ')}
                        </span>
                        <span className="text-[11px] font-semibold text-greige-dark">
                          {formatDateTime(entry.timestamp)}
                        </span>
                      </div>
                      {entry.note && (
                        <p className="text-xs text-charcoal-light mt-0.5">{entry.note}</p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </SheetModal>
    </div>
  );
}
