import { useCallback, useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function RiskAnalyticsPage() {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAnalytics = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getInstituteAnalytics();
      setAnalytics(res);
    } catch (err) {
      if (!silent) setError(err.message || 'Unable to compute institutional risk analytics.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  useLiveRefresh(() => loadAnalytics({ silent: true }), { intervalMs: 10000 });

  if (loading) return <LoadingState message="Computing analytics from database records..." />;
  if (error) return <ErrorState message={error} onRetry={loadAnalytics} />;

  if (!analytics?.has_data) {
    return (
      <div className="space-y-5 animate-cw-fade">
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            Risk Analytics
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            Trends and corridor exposure computed exclusively from real institutional records.
          </p>
        </div>
        <EmptyState
          icon={BarChart3}
          title="Insufficient records for analytics"
          description="No hazard reports exist in the database for your institution yet. Charts containing fabricated or sample analytics are intentionally prohibited."
        />
      </div>
    );
  }

  const dateMap = new Map();
  (analytics.submission_trends || []).forEach((d) => {
    dateMap.set(d.date, { date: d.date, submitted: d.count, verified: 0, resolved: 0 });
  });
  (analytics.verification_trends || []).forEach((d) => {
    const row = dateMap.get(d.date) || { date: d.date, submitted: 0, verified: 0, resolved: 0 };
    row.verified = d.count;
    dateMap.set(d.date, row);
  });
  (analytics.resolution_trends || []).forEach((d) => {
    const row = dateMap.get(d.date) || { date: d.date, submitted: 0, verified: 0, resolved: 0 };
    row.resolved = d.count;
    dateMap.set(d.date, row);
  });
  const combinedTrends = Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const tooltipStyle = {
    borderRadius: '1rem',
    border: '1.5px solid #291218',
    boxShadow: '2px 2px 0px #291218',
    backgroundColor: '#FAF6F0',
    fontSize: '12px',
  };

  return (
    <div className="space-y-6 animate-cw-fade">
      <div>
        <span className="cw-tag bg-teal-soft text-teal-deep mb-2">Live DB Aggregates</span>
        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
          Risk Analytics
        </h1>
        <p className="text-sm font-medium text-charcoal-light mt-1">
          Computed from {analytics.total_reports} real submitted record(s).
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="cw-card p-5 sm:p-6 space-y-3">
          <h2 className="text-lg font-black text-bordeaux">Category Distribution</h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.category_distribution}
                margin={{ top: 10, right: 12, left: -12, bottom: 28 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#D9CEC1" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#2E2E2E', fontWeight: 600 }}
                  angle={-20}
                  textAnchor="end"
                  height={62}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#2E2E2E' }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar
                  dataKey="count"
                  fill="#542126"
                  stroke="#291218"
                  strokeWidth={1.5}
                  radius={[10, 10, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="cw-card p-5 sm:p-6 space-y-3">
          <h2 className="text-lg font-black text-bordeaux">
            Submission, Verification &amp; Resolution Trends
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={combinedTrends} margin={{ top: 10, right: 12, left: -12, bottom: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D9CEC1" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#2E2E2E' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#2E2E2E' }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line type="monotone" dataKey="submitted" stroke="#291218" strokeWidth={2.5} name="Submitted" />
                <Line type="monotone" dataKey="verified" stroke="#9E3F45" strokeWidth={2.5} name="Verified" />
                <Line type="monotone" dataKey="resolved" stroke="#718B78" strokeWidth={2.5} name="Resolved" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      <section className="cw-card p-5 sm:p-6 space-y-4">
        <h2 className="text-lg font-black text-bordeaux">Corridor-Level Risk Summary</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[540px]">
            <thead>
              <tr className="border-b border-greige text-[11px] font-extrabold uppercase tracking-wider text-cherry">
                <th className="py-2.5 pr-4">Corridor Grid</th>
                <th className="py-2.5 pr-4">Center Coordinates</th>
                <th className="py-2.5 pr-4">Dominant Category</th>
                <th className="py-2.5 pr-4">Reports</th>
                <th className="py-2.5">Verified</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-oat text-sm">
              {(analytics.corridor_concentration || []).map((c) => (
                <tr key={c.corridor_id}>
                  <td className="py-3 pr-4 font-extrabold text-bordeaux">{c.corridor_id}</td>
                  <td className="py-3 pr-4 text-greige-dark font-medium">
                    {c.center_lat.toFixed(5)}, {c.center_lng.toFixed(5)}
                  </td>
                  <td className="py-3 pr-4 font-semibold">{c.dominant_category}</td>
                  <td className="py-3 pr-4 font-black text-bordeaux">{c.report_count}</td>
                  <td className="py-3 font-black text-mutedred-deep">{c.verified_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
