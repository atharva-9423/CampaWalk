import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Compass, FileText, Home, LogOut, Orbit, User } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { NotificationDrawer } from '../components/NotificationDrawer';
import { CampaVoiceAssistant } from '../components/CampaVoiceAssistant';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { emitDataUpdated, useLiveRefresh } from '../hooks/useLiveRefresh';
import { useGsapPageEnter } from '../hooks/useGsapReveal';

const NAV_ITEMS = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/explore', label: 'Explore', icon: Compass },
  { to: '/student/360', label: '360°', icon: Orbit },
  { to: '/student/reports', label: 'Reports', icon: FileText },
  { to: '/student/profile', label: 'Profile', icon: User },
];

export function StudentLayout() {
  const { profile, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile360 = location.pathname.startsWith('/student/360');
  const mainRef = useRef(null);
  useGsapPageEnter(mainRef, location.pathname);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState('');

  const loadNotifications = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setNotifLoading(true);
      setNotifError('');
    }
    try {
      const data = await api.getNotifications();
      setNotifications(data.notifications || []);
      setUnreadCount(data.unread_count || 0);
      if (!silent) setNotifError('');
    } catch (err) {
      if (!silent) setNotifError(err.message || 'Could not load notifications.');
    } finally {
      if (!silent) setNotifLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  useLiveRefresh(() => loadNotifications({ silent: true }), { intervalMs: 8000 });

  const handleMarkRead = async (id) => {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.notificationId === id ? { ...n, readStatus: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      emitDataUpdated();
    } catch {
      // Keep UI honest
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, readStatus: true })));
      setUnreadCount(0);
      emitDataUpdated();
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
      {/* Desktop Sidebar — Cream Paper with Matte Charcoal Active Pill */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-dvh lg:z-20 bg-[#F2F1E8] text-[#1A1A1A] border-r border-[#D7D4C5] p-5">
        <BrandLogo showTagline />
        <nav className="mt-8 flex-1 space-y-1.5" aria-label="Student navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-bold transition-colors ${
                  isActive
                    ? 'bg-[#1A1A1A] text-white'
                    : 'text-[#5D5B54] hover:bg-white hover:text-[#1A1A1A]'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="pt-4 border-t border-[#D7D4C5] space-y-2.5">
          <div className="rounded-2xl bg-white border border-[#D7D4C5] px-3.5 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E46F4] truncate">
              {profile?.institute_name || 'Verified Institution'}
            </p>
            <p className="text-sm font-bold text-[#1A1A1A] truncate">{profile?.full_name}</p>
            <p className="text-[11px] text-[#66635A] truncate">{profile?.enrollment_number}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 rounded-full px-4 py-2 text-sm font-semibold text-[#5D5B54] hover:bg-[#F8E3E0] hover:text-[#872E26] transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          className={`${
            isMobile360 ? 'hidden lg:block ' : ''
          }sticky top-0 z-30 bg-[#F2F1E8]/95 backdrop-blur-sm border-b border-[#D7D4C5]`}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
            <div className="lg:hidden">
              <BrandLogo compact />
            </div>
            <div className="hidden lg:flex items-center gap-2.5 min-w-0">
              <span className="cw-tag bg-[#EDE8FE] text-[#4A28B8]">Student</span>
              <p className="text-xs font-semibold text-[#5D5B54] truncate">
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
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] rounded-full bg-[#D05B50] text-white text-[10px] font-bold flex items-center justify-center px-1">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              <NavLink
                to="/student/reports/new"
                className="cw-pill-btn bg-[#1A1A1A] text-white hover:bg-[#D05B50] text-xs sm:text-sm px-4 py-2"
              >
                Report Hazard
              </NavLink>
            </div>
          </div>
        </header>

        <main
          ref={mainRef}
          className={
            isMobile360
              ? 'flex-1 w-full p-0 lg:max-w-7xl lg:mx-auto lg:px-8 lg:py-6 lg:pb-10'
              : 'flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-28 lg:pb-10'
          }
        >
          <Outlet context={{ refreshNotifications: loadNotifications, unreadCount }} />
        </main>
      </div>

      {/* Floating White Pill Bottom Navigation Bar matching Phone 1 */}
      <nav
        className="lg:hidden fixed bottom-3 inset-x-3 z-40 bg-white border border-[#D7D4C5] rounded-full p-1.5 shadow-nb-md"
        aria-label="Mobile student navigation"
      >
        <div className="grid grid-cols-5 gap-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 rounded-full py-2 text-[10px] font-bold transition-colors ${
                  isActive
                    ? 'bg-[#1A1A1A] text-white'
                    : 'text-[#5D5B54] hover:text-[#1A1A1A]'
                }`
              }
            >
              <Icon className="w-4 h-4" />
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

      {/* Silent background token sync for Android Hey Campa Default Assistant (UI lives in Profile) */}
      <CampaVoiceAssistant syncOnly />
    </div>
  );
}
