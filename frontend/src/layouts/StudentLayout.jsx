import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Bell, Compass, FileText, Home, LogOut, User } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { NotificationDrawer } from '../components/NotificationDrawer';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';

const NAV_ITEMS = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/explore', label: 'Explore', icon: Compass },
  { to: '/student/reports', label: 'Reports', icon: FileText },
  { to: '/student/profile', label: 'Profile', icon: User },
];

export function StudentLayout() {
  const { profile, logout } = useAuth();
  const navigate = useNavigate();
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState('');

  const loadNotifications = useCallback(async () => {
    setNotifLoading(true);
    setNotifError('');
    try {
      const data = await api.getNotifications();
      setNotifications(data.notifications || []);
      setUnreadCount(data.unread_count || 0);
    } catch (err) {
      setNotifError(err.message || 'Could not load notifications.');
    } finally {
      setNotifLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (id) => {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.notificationId === id ? { ...n, readStatus: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Keep UI honest
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, readStatus: true })));
      setUnreadCount(0);
    } catch {
      // Reconciles on refresh
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row">
      {/* Desktop Sidebar — Bordeaux Noir */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-dvh bg-bordeaux text-vanilla border-r-[1.5px] border-bordeaux p-5">
        <BrandLogo light showTagline />
        <nav className="mt-8 flex-1 space-y-2" aria-label="Student navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-bold border-[1.5px] transition-all ${
                  isActive
                    ? 'bg-gold text-bordeaux border-bordeaux shadow-[2px_2px_0px_#542126]'
                    : 'text-vanilla/85 border-transparent hover:bg-cherry/60 hover:text-vanilla'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="pt-4 border-t border-gold/20 space-y-2.5">
          <div className="rounded-2xl bg-cherry/60 border border-gold/25 px-3.5 py-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gold truncate">
              {profile?.institute_name || 'Verified Institution'}
            </p>
            <p className="text-sm font-extrabold text-vanilla truncate">{profile?.full_name}</p>
            <p className="text-[11px] text-vanilla/70 truncate">{profile?.enrollment_number}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 rounded-full px-4 py-2.5 text-sm font-bold text-vanilla/85 border border-vanilla/20 hover:bg-cherry hover:text-vanilla transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-vanilla/95 backdrop-blur-md border-b-[1.5px] border-bordeaux">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
            <div className="lg:hidden">
              <BrandLogo compact />
            </div>
            <div className="hidden lg:flex items-center gap-2 min-w-0">
              <span className="cw-tag bg-teal-soft text-teal-deep">Student Portal</span>
              <p className="text-xs font-bold text-charcoal-light uppercase tracking-wider truncate">
                {profile?.institute_name || 'CAMPA WALK'}
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="cw-icon-btn relative"
                aria-label="Open notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-mutedred border border-bordeaux text-vanilla text-[10px] font-bold flex items-center justify-center px-1">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              <NavLink
                to="/student/reports/new"
                className="cw-pill-btn bg-mutedred text-vanilla hover:bg-cherry text-xs sm:text-sm px-4 py-2"
              >
                Report Hazard
              </NavLink>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-28 lg:pb-10">
          <Outlet context={{ refreshNotifications: loadNotifications, unreadCount }} />
        </main>
      </div>

      {/* Mobile / Tablet Bottom Navigation Bar */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-bordeaux text-vanilla border-t-[1.5px] border-bordeaux pb-safe"
        aria-label="Mobile student navigation"
      >
        <div className="grid grid-cols-4 gap-1 px-2 pt-2">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 rounded-2xl py-2 text-[11px] font-bold border transition-all ${
                  isActive
                    ? 'bg-gold text-bordeaux border-bordeaux shadow-[1.5px_1.5px_0px_#542126]'
                    : 'text-vanilla/80 border-transparent hover:text-vanilla'
                }`
              }
            >
              <Icon className="w-5 h-5" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      <NotificationDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={notifications}
        loading={notifLoading}
        error={notifError}
        onRetry={loadNotifications}
        onMarkRead={handleMarkRead}
        onMarkAllRead={handleMarkAllRead}
      />
    </div>
  );
}
