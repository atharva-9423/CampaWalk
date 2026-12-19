import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileWarning,
  MapPin,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatusBadge } from '../../components/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { formatShortDate } from '../../utils/formatters';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function InstituteOverviewPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getInstituteDashboard();
      setData(res);
    } catch (err) {
      if (!silent) setError(err.message || 'Unable to load institutional overview metrics.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useLiveRefresh(() => loadDashboard({ silent: true }), { intervalMs: 8000 });

  if (loading) return <LoadingState message="Calculating live institutional metrics..." />;
  if (error) return <ErrorState message={error} onRetry={loadDashboard} />;

  const metrics = data?.metrics || {};
  const total = metrics.total_reports ?? 0;
  const recent = data?.recent_reports || [];
  const categoryData = (metrics.category_distribution || []).filter((c) => c.count > 0);
  const corridors = metrics.geographic_concentration || [];

  const kpis = [
    {
      label: 'Total Reports',
      value: total,
      icon: FileWarning,
      cardClass: 'cw-card-hero',
      valueClass: 'text-gold',
    },
    {
      label: 'Pending Reviews',
      value: metrics.pending_reviews ?? 0,
      icon: Clock,
      cardClass: 'cw-card-gold',
      valueClass: 'text-bordeaux',
    },
    {
      label: 'Verified Hazards',
      value: metrics.verified_hazards ?? 0,
      icon: AlertTriangle,
      cardClass: 'bg-mutedred-soft text-bordeaux rounded-[1.5rem] border border-greige shadow-nb',
      valueClass: 'text-mutedred-deep',
    },
    {
      label: 'Assigned Issues',
      value: metrics.assigned_issues ?? 0,
      icon: ClipboardCheck,
      cardClass: 'cw-card-teal',
      valueClass: 'text-teal-deep',
    },
    {
      label: 'Resolved Issues',
      value: metrics.resolved_issues ?? 0,
      icon: CheckCircle2,
      cardClass: 'bg-sage-soft text-bordeaux rounded-[1.5rem] border border-greige shadow-nb',
      valueClass: 'text-sage-deep',
    },
  ];

  return (
    <div className="space-y-6 animate-cw-fade">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-cherry">
            {data?.institute?.institutionCode || 'Institute Overview'}
          </p>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            Safety Overview
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            Live metrics calculated exclusively from persisted database records.
          </p>
        </div>
        <Link
          to="/institute/reports"
          className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux self-start sm:self-auto"
        >
          Manage reports
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {kpis.map(({ label, value, icon: Icon, cardClass, valueClass }) => (
          <div key={label} className={`${cardClass} p-5 flex flex-col justify-between gap-4`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider opacity-85">
                {label}
              </span>
              <Icon className="w-4 h-4 opacity-80 shrink-0" />
            </div>
            <p className={`text-3xl sm:text-4xl font-black tracking-tight ${valueClass}`}>
              {value}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 cw-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black text-bordeaux">Hazard Category Distribution</h2>
            <span className="cw-tag bg-oat text-bordeaux">{total} total</span>
          </div>

          {categoryData.length === 0 ? (
            <EmptyState
              title="No hazard records yet"
              description="Category distribution will appear automatically as verified students submit real road-hazard reports."
            />
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryData} margin={{ top: 10, right: 12, left: -12, bottom: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#D9CEC1" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#2E2E2E', fontWeight: 600 }}
                    angle={-20}
                    textAnchor="end"
                    height={60}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#2E2E2E' }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '1rem',
                      border: '1.5px solid #291218',
                      boxShadow: '2px 2px 0px #291218',
                      backgroundColor: '#FAF6F0',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="count"
                    fill="#2F7775"
                    stroke="#291218"
                    strokeWidth={1.5}
                    radius={[10, 10, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="lg:col-span-5 cw-card p-5 sm:p-6 space-y-4">
          <h2 className="text-lg font-black text-bordeaux">Geographic Concentration</h2>
          {corridors.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No hotspot corridors yet"
              description="Geographic concentrations are computed strictly from reported hazard coordinates."
            />
          ) : (
            <div className="space-y-2.5">
              {corridors.slice(0, 6).map((c) => (
                <div
                  key={c.corridor_id}
                  className="rounded-2xl bg-oat-light border border-greige/50 px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-bordeaux truncate">
                      {c.dominant_category}
                    </p>
                    <p className="text-xs font-medium text-greige-dark">
                      {c.center_lat.toFixed(4)}, {c.center_lng.toFixed(4)}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="inline-flex rounded-full bg-bordeaux text-vanilla px-2.5 py-0.5 text-[11px] font-bold">
                      {c.report_count} report(s)
                    </span>
                    <p className="text-[11px] text-mutedred-deep font-bold mt-0.5">
                      {c.verified_count} verified
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="cw-card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black text-bordeaux">Recent Reports</h2>
          <Link to="/institute/reports" className="text-xs font-extrabold text-cherry hover:underline">
            View all reports
          </Link>
        </div>

        {recent.length === 0 ? (
          <EmptyState
            title="No submitted reports"
            description="Your institution currently has zero hazard reports in the database."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-greige text-[11px] font-extrabold uppercase tracking-wider text-cherry">
                  <th className="py-2.5 pr-4">Report ID</th>
                  <th className="py-2.5 pr-4">Category</th>
                  <th className="py-2.5 pr-4">Submitted by</th>
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-oat text-sm">
                {recent.map((r) => (
                  <tr key={r.reportId} className="hover:bg-oat-light/70">
                    <td className="py-3 pr-4 font-extrabold text-bordeaux">{r.reportId}</td>
                    <td className="py-3 pr-4 font-semibold">{r.categoryLabel || r.category}</td>
                    <td className="py-3 pr-4 text-charcoal-light">{r.studentName || 'Student'}</td>
                    <td className="py-3 pr-4 text-greige-dark font-medium">{formatShortDate(r.submittedAt)}</td>
                    <td className="py-3">
                      <StatusBadge status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
