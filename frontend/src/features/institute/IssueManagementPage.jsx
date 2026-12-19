import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ClipboardList } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { REPORT_STATUS_META, WORKFLOW_STATUS_ORDER } from '../../utils/constants';
import { formatShortDate } from '../../utils/formatters';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function IssueManagementPage() {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadIssues = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getInstituteReports();
      setReports(res.reports || []);
    } catch (err) {
      if (!silent) setError(err.message || 'Unable to load issue workflow records.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIssues();
  }, [loadIssues]);

  useLiveRefresh(() => loadIssues({ silent: true }), { intervalMs: 8000 });

  if (loading) return <LoadingState message="Loading issue management workflow..." />;
  if (error) return <ErrorState message={error} onRetry={loadIssues} />;

  const rejectedReports = reports.filter((r) => r.status === 'REJECTED');

  return (
    <div className="space-y-5 animate-cw-fade">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            Issue Management
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            Workflow: Submitted → Under Review → Verified → Action Assigned → Resolved.
          </p>
        </div>
        <Link
          to="/institute/reports"
          className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux self-start sm:self-auto"
        >
          Update statuses
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      {reports.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No active workflow items"
          description="As students submit hazard reports, they flow through verification, assignment, and confirmed resolution here."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
            {WORKFLOW_STATUS_ORDER.map((statusKey) => {
              const meta = REPORT_STATUS_META[statusKey];
              const items = reports.filter((r) => r.status === statusKey);
              return (
                <div
                  key={statusKey}
                  className={`rounded-[1.5rem] border border-greige shadow-nb p-3.5 space-y-3 min-h-[210px] ${meta.bg}`}
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className={`text-[11px] font-black uppercase tracking-wider ${meta.text}`}>
                      {meta.label}
                    </span>
                    <span className="rounded-full bg-vanilla-light border border-greige px-2.5 py-0.5 text-xs font-extrabold text-bordeaux">
                      {items.length}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {items.length === 0 ? (
                      <p className="text-xs font-semibold text-greige-dark px-1 py-6 text-center">
                        No items
                      </p>
                    ) : (
                      items.map((r) => (
                        <Link
                          key={r.reportId}
                          to="/institute/reports"
                          className="block rounded-2xl bg-vanilla-light border border-greige shadow-nb-sm p-3 transition-transform"
                        >
                          <p className="text-[10px] font-extrabold uppercase text-cherry">
                            {r.reportId}
                          </p>
                          <p className="text-xs font-extrabold text-bordeaux mt-0.5">
                            {r.categoryLabel || r.category}
                          </p>
                          {r.assignedTo && (
                            <p className="text-[11px] text-teal-deep font-bold mt-1 truncate">
                              Assigned: {r.assignedTo}
                            </p>
                          )}
                          <p className="text-[10px] font-semibold text-greige-dark mt-1">
                            {formatShortDate(r.updatedAt || r.submittedAt)}
                          </p>
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {rejectedReports.length > 0 && (
            <section className="cw-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-black text-bordeaux">
                  Rejected Reports (Separate Status)
                </h2>
                <span className="cw-tag bg-oat text-bordeaux">{rejectedReports.length}</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {rejectedReports.map((r) => (
                  <div
                    key={r.reportId}
                    className="rounded-2xl bg-oat-light border border-greige/60 p-3.5 text-xs space-y-1"
                  >
                    <p className="font-extrabold text-bordeaux">
                      {r.reportId} · {r.categoryLabel || r.category}
                    </p>
                    <p className="text-charcoal-light font-medium">
                      Reason: {r.rejectionReason || 'Not recorded'}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
