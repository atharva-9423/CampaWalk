import { useCallback, useEffect, useState } from 'react';
import { Shield, Users } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { formatShortDate, formatTravelCategory } from '../../utils/formatters';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function UserManagementPage() {
  const [data, setData] = useState({ students: [], administrators: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadUsers = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getInstituteUsers();
      setData({
        students: res.students || [],
        administrators: res.administrators || [],
      });
    } catch (err) {
      if (!silent) setError(err.message || 'Unable to load institutional users.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useLiveRefresh(() => loadUsers({ silent: true }), { intervalMs: 12000 });

  if (loading) return <LoadingState message="Loading institution directory..." />;
  if (error) return <ErrorState message={error} onRetry={loadUsers} />;

  return (
    <div className="space-y-6 animate-cw-fade">
      <div>
        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
          User Management
        </h1>
        <p className="text-sm font-medium text-charcoal-light mt-1">
          Verified students and authorized administrators scoped strictly to your institution.
        </p>
      </div>

      <section className="cw-card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-black text-bordeaux flex items-center gap-2">
            <Shield className="w-5 h-5 text-cherry" />
            Authorized Administrators
          </h2>
          <span className="cw-tag bg-gold-soft text-bordeaux">{data.administrators.length}</span>
        </div>

        <p className="text-xs font-medium text-charcoal-light">
          Administrator accounts are provisioned strictly through controlled backend/Firebase
          setup. Public registration is disabled.
        </p>

        {data.administrators.length === 0 ? (
          <EmptyState title="No administrators listed" />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.administrators.map((admin) => (
              <div
                key={admin.adminId}
                className="rounded-2xl bg-oat-light border border-greige shadow-nb-sm p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="font-extrabold text-sm text-bordeaux truncate">{admin.name}</p>
                  <p className="text-xs font-medium text-greige-dark truncate">{admin.email}</p>
                </div>
                <span className="rounded-full bg-sage-soft border border-sage text-sage-deep px-3 py-1 text-[11px] font-extrabold shrink-0">
                  {admin.active ? 'Active' : 'Inactive'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="cw-card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-black text-bordeaux flex items-center gap-2">
            <Users className="w-5 h-5 text-teal" />
            Verified Students
          </h2>
          <span className="cw-tag bg-teal-soft text-teal-deep">{data.students.length}</span>
        </div>

        {data.students.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No students registered yet"
            description="Students who verify their enrollment using your institution code will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-greige text-[11px] font-extrabold uppercase tracking-wider text-cherry">
                  <th className="py-2.5 pr-4">Enrollment</th>
                  <th className="py-2.5 pr-4">Name</th>
                  <th className="py-2.5 pr-4">Email</th>
                  <th className="py-2.5 pr-4">Preferred Mode</th>
                  <th className="py-2.5">Registered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-oat text-sm">
                {data.students.map((stu) => (
                  <tr key={stu.studentId}>
                    <td className="py-3 pr-4 font-extrabold text-bordeaux">{stu.enrollmentNumber}</td>
                    <td className="py-3 pr-4 font-bold">{stu.fullName}</td>
                    <td className="py-3 pr-4 text-charcoal-light">{stu.email}</td>
                    <td className="py-3 pr-4 text-charcoal-light">
                      {formatTravelCategory(stu.preferredTravelCategory)}
                    </td>
                    <td className="py-3 text-greige-dark font-medium">{formatShortDate(stu.createdAt)}</td>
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
