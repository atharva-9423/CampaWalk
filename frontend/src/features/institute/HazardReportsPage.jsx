import { useCallback, useEffect, useState } from 'react';
import { Loader2, MapPin, Search, ShieldAlert, Trash2 } from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { SheetModal } from '../../components/SheetModal';
import { StatusBadge } from '../../components/StatusBadge';
import { AuthImage } from '../../components/AuthImage';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { HAZARD_CATEGORIES, REPORT_STATUS_META } from '../../utils/constants';
import { formatCoords, formatDateTime, formatShortDate } from '../../utils/formatters';
import { emitDataUpdated, useLiveRefresh } from '../../hooks/useLiveRefresh';

export function HazardReportsPage() {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selected, setSelected] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  const [adminNotes, setAdminNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [duplicateOf, setDuplicateOf] = useState('');
  const [resolutionDescription, setResolutionDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [department, setDepartment] = useState('');
  const [actionNotes, setActionNotes] = useState('');

  const loadReports = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getInstituteReports({
        search: search || undefined,
        category: category || undefined,
        status: statusFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      });
      const list = res.reports || [];
      setReports(list);
      setSelected((prev) =>
        prev ? list.find((item) => item.reportId === prev.reportId) || null : null
      );
    } catch (err) {
      if (!silent) setError(err.message || 'Could not load institutional hazard reports.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [search, category, statusFilter, dateFrom, dateTo]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  useLiveRefresh(() => loadReports({ silent: true }), { intervalMs: 8000 });

  const openReport = (report) => {
    setSelected(report);
    setAdminNotes(report.adminNotes || '');
    setRejectionReason(report.rejectionReason || '');
    setDuplicateOf(report.duplicateOfReportId || '');
    setResolutionDescription(report.resolutionDescription || '');
    setAssignedTo(report.assignedTo || '');
    setDepartment(report.assignedDepartment || '');
    setActionNotes(report.issue?.actionNotes || '');
    setActionError('');
    setActionSuccess('');
  };

  const applyStatusUpdate = async (targetStatus) => {
    if (!selected) return;
    setActionLoading(true);
    setActionError('');
    setActionSuccess('');
    try {
      const updated = await api.updateReportStatus(selected.reportId, {
        status: targetStatus,
        admin_notes: adminNotes.trim() || undefined,
        rejection_reason: targetStatus === 'REJECTED' ? rejectionReason.trim() || undefined : undefined,
        duplicate_of_report_id: duplicateOf.trim() || undefined,
        resolution_description:
          targetStatus === 'RESOLVED' ? resolutionDescription.trim() || undefined : undefined,
      });
      setSelected(updated);
      setActionSuccess(`Report status updated to ${targetStatus.replace(/_/g, ' ')}.`);
      loadReports({ silent: true });
      emitDataUpdated();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleAssignIssue = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setActionLoading(true);
    setActionError('');
    setActionSuccess('');
    try {
      const updated = await api.assignReportIssue(selected.reportId, {
        assigned_to: assignedTo,
        department: department || undefined,
        action_notes: actionNotes || undefined,
      });
      setSelected(updated);
      setActionSuccess('Issue assigned and student notified.');
      loadReports({ silent: true });
      emitDataUpdated();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteReport = async (reportId) => {
    const confirmed = window.confirm(
      `Permanently delete report ${reportId} from the database? This removes the hazard, linked issue records, and uploaded photograph.`
    );
    if (!confirmed) return;

    setActionLoading(true);
    setActionError('');
    try {
      await api.deleteInstituteReport(reportId);
      if (selected?.reportId === reportId) {
        setSelected(null);
      }
      setReports((prev) => prev.filter((r) => r.reportId !== reportId));
      loadReports({ silent: true });
      emitDataUpdated();
    } catch (err) {
      if (selected?.reportId === reportId) {
        setActionError(err.message || 'Failed to delete report.');
      } else {
        setError(err.message || 'Failed to delete report.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-5 animate-cw-fade">
      <div>
        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
          Hazard Reports
        </h1>
        <p className="text-sm font-medium text-charcoal-light mt-1">
          Review, verify, reject, flag duplicates, assign corrective actions, and confirm resolutions.
        </p>
      </div>

      <div className="cw-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="w-4 h-4 text-greige-dark absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, location..."
            className="cw-input pl-10 py-2"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="cw-input py-2"
          aria-label="Filter by category"
        >
          <option value="">All categories</option>
          {HAZARD_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="cw-input py-2"
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {Object.entries(REPORT_STATUS_META).map(([key, meta]) => (
            <option key={key} value={key}>
              {meta.label}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="cw-input py-2"
          aria-label="From date"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="cw-input py-2"
          aria-label="To date"
        />
      </div>

      {loading ? (
        <LoadingState message="Loading submitted hazard reports..." />
      ) : error ? (
        <ErrorState message={error} onRetry={loadReports} />
      ) : reports.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title="No hazard reports found"
          description="Submitted reports matching your filters will appear here for institutional verification."
        />
      ) : (
        <div className="cw-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[740px]">
              <thead>
                <tr className="bg-oat border-b border-greige text-[11px] font-extrabold uppercase tracking-wider text-cherry">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Location</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-oat text-sm">
                {reports.map((r) => (
                  <tr key={r.reportId} className="hover:bg-oat-light/70 transition-colors">
                    <td className="py-3.5 px-4 font-extrabold text-bordeaux whitespace-nowrap">
                      {r.reportId}
                    </td>
                    <td className="py-3.5 px-4 font-bold">{r.categoryLabel || r.category}</td>
                    <td className="py-3.5 px-4 text-charcoal-light max-w-[220px] truncate">
                      {r.locationLabel || formatCoords(r.latitude, r.longitude)}
                    </td>
                    <td className="py-3.5 px-4 text-charcoal-light">{r.studentName || '—'}</td>
                    <td className="py-3.5 px-4 text-greige-dark font-medium whitespace-nowrap">
                      {formatShortDate(r.submittedAt)}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openReport(r)}
                          className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux py-1.5 px-4 text-xs"
                        >
                          Review
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => handleDeleteReport(r.reportId)}
                          className="cw-icon-btn w-8 h-8 bg-mutedred-soft text-mutedred-deep hover:bg-mutedred hover:text-vanilla"
                          title={`Delete ${r.reportId} from database`}
                          aria-label={`Delete report ${r.reportId}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <SheetModal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.categoryLabel || selected?.category}
        subtitle={
          selected
            ? `Submitted by ${selected.studentName || 'Student'} · ${formatDateTime(selected.submittedAt)}`
            : ''
        }
        pillLabel={selected?.reportId}
        tone="cherry"
      >
        {selected && (
          <>
            {actionError && (
              <div className="rounded-2xl bg-mutedred border border-greige text-vanilla px-4 py-3 text-xs font-bold">
                {actionError}
              </div>
            )}
            {actionSuccess && (
              <div className="rounded-2xl bg-sage border border-greige text-vanilla px-4 py-3 text-xs font-bold">
                {actionSuccess}
              </div>
            )}

            <div className="rounded-[1.25rem] bg-vanilla-light border border-greige shadow-nb-sm p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="cw-label mb-0">Status</span>
                <StatusBadge status={selected.status} />
              </div>
              <p className="text-sm text-charcoal leading-relaxed">{selected.description}</p>
              <p className="text-xs font-semibold text-greige-dark inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-cherry" />
                {selected.locationLabel || formatCoords(selected.latitude, selected.longitude)}
              </p>
            </div>

            {selected.imageUrl && (
              <div className="rounded-[1.25rem] bg-vanilla-light border border-greige p-2 overflow-hidden">
                <AuthImage
                  src={selected.imageUrl}
                  alt="Submitted hazard photo"
                  className="w-full max-h-72 object-contain rounded-xl bg-oat-light"
                />
              </div>
            )}

            <LeafletMapView hazards={[selected]} className="h-44" />

            {selected.status !== 'RESOLVED' && selected.status !== 'REJECTED' && (
              <div className="rounded-[1.25rem] bg-vanilla-light border border-greige shadow-nb-sm p-4 space-y-3">
                <h3 className="cw-label mb-0">Verification &amp; Status Controls</h3>
                <textarea
                  rows={2}
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  className="cw-input text-xs"
                  placeholder="Administrative review notes (visible in audit history)"
                />
                <input
                  type="text"
                  value={duplicateOf}
                  onChange={(e) => setDuplicateOf(e.target.value)}
                  className="cw-input text-xs"
                  placeholder="Duplicate of report ID (optional)"
                />
                <div className="flex flex-wrap gap-2">
                  {selected.status === 'SUBMITTED' && (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => applyStatusUpdate('UNDER_REVIEW')}
                      className="cw-pill-btn bg-gold text-bordeaux py-2 px-4 text-xs"
                    >
                      Mark Under Review
                    </button>
                  )}
                  {(selected.status === 'SUBMITTED' || selected.status === 'UNDER_REVIEW') && (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => applyStatusUpdate('VERIFIED')}
                      className="cw-pill-btn bg-cherry text-vanilla py-2 px-4 text-xs"
                    >
                      Verify Hazard
                    </button>
                  )}
                </div>

                {(selected.status === 'SUBMITTED' ||
                  selected.status === 'UNDER_REVIEW' ||
                  selected.status === 'VERIFIED') && (
                  <div className="pt-2 border-t border-oat space-y-2">
                    <input
                      type="text"
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      className="cw-input text-xs"
                      placeholder="Rejection reason (optional — e.g., duplicate, blurry, invalid)"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => applyStatusUpdate('REJECTED')}
                        className="cw-pill-btn bg-mutedred text-white hover:bg-bordeaux py-2 px-4 text-xs"
                      >
                        {actionLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Reject Report
                      </button>
                      {actionError && (
                        <span className="text-xs font-bold text-mutedred-deep">{actionError}</span>
                      )}
                      {actionSuccess && (
                        <span className="text-xs font-bold text-sage-deep">{actionSuccess}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {(selected.status === 'VERIFIED' || selected.status === 'ACTION_ASSIGNED') && (
              <form
                onSubmit={handleAssignIssue}
                className="rounded-[1.25rem] bg-vanilla-light border border-greige shadow-nb-sm p-4 space-y-3"
              >
                <h3 className="cw-label mb-0">Assign Remedial Action</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={assignedTo}
                    onChange={(e) => setAssignedTo(e.target.value)}
                    className="cw-input text-xs"
                    placeholder="Assigned person / lead"
                  />
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="cw-input text-xs"
                    placeholder="Department (e.g., Civil Maintenance)"
                  />
                </div>
                <textarea
                  rows={2}
                  value={actionNotes}
                  onChange={(e) => setActionNotes(e.target.value)}
                  className="cw-input text-xs"
                  placeholder="Action notes"
                />
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="cw-pill-btn bg-teal text-vanilla py-2 px-4 text-xs"
                >
                  {actionLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Assignment
                </button>
              </form>
            )}

            {(selected.status === 'VERIFIED' || selected.status === 'ACTION_ASSIGNED') && (
              <div className="rounded-[1.25rem] bg-vanilla-light border border-greige shadow-nb-sm p-4 space-y-2.5">
                <h3 className="cw-label mb-0">Confirm Authorized Resolution</h3>
                <textarea
                  rows={2}
                  value={resolutionDescription}
                  onChange={(e) => setResolutionDescription(e.target.value)}
                  className="cw-input text-xs"
                  placeholder="Describe verified repair or mitigation completed..."
                />
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => applyStatusUpdate('RESOLVED')}
                  className="cw-pill-btn bg-sage text-vanilla py-2 px-4 text-xs"
                >
                  Mark as Resolved
                </button>
              </div>
            )}

            {selected.statusHistory?.length > 0 && (
              <div className="rounded-[1.25rem] bg-vanilla-light border border-greige shadow-nb-sm p-4 space-y-2.5">
                <h3 className="cw-label mb-0">Audit History</h3>
                <ol className="space-y-2">
                  {selected.statusHistory.map((h, i) => (
                    <li key={i} className="border-l-2 border-cherry pl-3 text-xs">
                      <div className="flex flex-wrap justify-between gap-1 font-extrabold text-bordeaux">
                        <span>{h.status?.replace(/_/g, ' ')}</span>
                        <span className="font-semibold text-greige-dark">
                          {formatDateTime(h.timestamp)}
                        </span>
                      </div>
                      {h.note && <p className="text-charcoal-light mt-0.5">{h.note}</p>}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="rounded-[1.25rem] bg-mutedred-soft border-[1.5px] border-mutedred p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black text-mutedred-deep">Permanent Deletion</p>
                <p className="text-[11px] font-medium text-bordeaux">
                  Removes this report, linked issue, and photo from Firebase.
                </p>
              </div>
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => handleDeleteReport(selected.reportId)}
                className="cw-pill-btn bg-mutedred text-vanilla hover:bg-bordeaux py-2 px-4 text-xs shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            </div>
          </>
        )}
      </SheetModal>
    </div>
  );
}
