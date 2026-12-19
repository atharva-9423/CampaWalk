import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  ClipboardList,
  Crosshair,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  Orbit,
  Settings,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../contexts/AuthContext';
import { useGsapPageEnter } from '../hooks/useGsapReveal';

const INSTITUTE_NAV = [
  { to: '/institute', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/institute/map', label: 'Safety Map', icon: Map },
  { to: '/institute/360', label: 'Campus 360°', icon: Orbit, end: true },
  { to: '/institute/360/editor', label: '360° Path Editor', icon: Crosshair },
  { to: '/institute/reports', label: 'Hazard Reports', icon: ShieldAlert },
  { to: '/institute/analytics', label: 'Risk Analytics', icon: BarChart3 },
  { to: '/institute/issues', label: 'Issue Management', icon: ClipboardList },
  { to: '/institute/users', label: 'User Management', icon: Users },
  { to: '/institute/settings', label: 'Settings', icon: Settings },
];

export function InstituteLayout() {
  const { profile, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mainRef = useRef(null);

  const isEditorFullScreen = location.pathname.startsWith('/institute/360/editor');
  const [sidebarHidden, setSidebarHidden] = useState(isEditorFullScreen);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Auto-slide the left sidebar out when entering the 360° Path Editor, restore when leaving
  useEffect(() => {
    setSidebarHidden(isEditorFullScreen);
  }, [isEditorFullScreen]);

  useGsapPageEnter(mainRef, isEditorFullScreen ? 'studio-editor' : location.pathname);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const renderLinks = (onNavigate) => (
    <nav className="space-y-1" aria-label="Institute navigation">
      {INSTITUTE_NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-bold transition-colors ${
              isActive
                ? 'bg-[#1A1A1A] text-white'
                : 'text-[#5D5B54] hover:bg-white hover:text-[#1A1A1A]'
            }`
          }
        >
          <Icon className="w-4 h-4 shrink-0" />
          <span className="truncate">{label}</span>
        </NavLink>
      ))}
    </nav>
  );

  const toggleSidebar = () => {
    if (window.innerWidth < 1024) {
      setDrawerOpen((v) => !v);
    } else {
      setSidebarHidden((v) => !v);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row overflow-x-hidden">
      {/* Desktop Sidebar — Smoothly slides off to the left inside 360° Editor */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:shrink-0 lg:sticky lg:top-0 lg:h-dvh bg-[#F2F1E8] text-[#1A1A1A] transition-[width,transform,opacity,padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden ${
          sidebarHidden
            ? 'w-0 -translate-x-full opacity-0 p-0 border-r-0 pointer-events-none'
            : 'w-[272px] translate-x-0 opacity-100 p-5 border-r border-[#D7D4C5]'
        }`}
        aria-hidden={sidebarHidden}
      >
        <div className="w-[232px] flex flex-col h-full">
          <div className="flex items-center justify-between gap-2">
            <BrandLogo showTagline />
            {isEditorFullScreen && (
              <button
                type="button"
                onClick={() => setSidebarHidden(true)}
                className="cw-icon-btn w-8 h-8 shrink-0"
                title="Hide sidebar"
                aria-label="Hide sidebar"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="mt-4 rounded-2xl bg-[#F7D15C] px-3.5 py-2.5">
            <p className="text-[10px] uppercase tracking-wider font-bold text-[#1A1A1A]/75">
              Administration
            </p>
            <p className="text-sm font-bold truncate mt-0.5 text-[#1A1A1A]">
              {profile?.institute_name || profile?.institute_id}
            </p>
          </div>

          <div className="mt-6 flex-1 overflow-y-auto pr-0.5">{renderLinks()}</div>

          <div className="pt-4 border-t border-greige-light space-y-2.5">
            <div className="px-2">
              <p className="text-sm font-bold truncate text-bordeaux">{profile?.full_name}</p>
              <p className="text-xs text-greige-dark truncate">{profile?.email}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-2.5 rounded-full px-4 py-2 text-sm font-semibold text-charcoal-light hover:bg-mutedred-soft hover:text-mutedred-deep transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile / Tablet Slide Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[70] lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#1A1A1A]/35"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-[#F2F1E8] text-[#1A1A1A] h-full p-5 flex flex-col border-r border-[#D7D4C5]">
            <div className="flex items-center justify-between gap-2">
              <BrandLogo compact />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="cw-icon-btn w-9 h-9"
                aria-label="Close navigation menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-4 rounded-2xl bg-[#F7D15C] px-3.5 py-2.5">
              <p className="text-[10px] uppercase tracking-wider font-bold text-[#1A1A1A]/75">
                Institute Portal
              </p>
              <p className="text-sm font-bold truncate mt-0.5">
                {profile?.institute_name || profile?.institute_id}
              </p>
            </div>
            <div className="mt-6 flex-1 overflow-y-auto">
              {renderLinks(() => setDrawerOpen(false))}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="mt-4 w-full flex items-center gap-2.5 rounded-full px-4 py-2.5 text-sm font-semibold bg-white border border-[#D7D4C5] hover:bg-[#F8E3E0] hover:text-[#872E26]"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {!isEditorFullScreen && (
          <header className="sticky top-0 z-30 bg-[#F2F1E8]/95 backdrop-blur-sm border-b border-[#D7D4C5]">
            <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="lg:hidden cw-icon-btn w-10 h-10"
                  aria-label="Open navigation menu"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <div className="lg:hidden truncate">
                  <BrandLogo compact />
                </div>
                <div className="hidden lg:flex items-center gap-2.5 min-w-0">
                  <span className="cw-tag bg-[#F7D15C] text-[#1A1A1A]">Admin</span>
                  <p className="text-xs font-medium text-charcoal-light truncate">
                    Institutional Road Safety Management
                  </p>
                </div>
              </div>

              <span className="hidden sm:inline-flex items-center rounded-full bg-white border border-[#D7D4C5] text-[#1A1A1A] px-3.5 py-1.5 text-xs font-semibold">
                {profile?.institute_name || 'Institution Admin'}
              </span>
            </div>
          </header>
        )}

        <main
          ref={mainRef}
          className={
            isEditorFullScreen
              ? 'flex-1 w-full h-dvh overflow-hidden p-0'
              : 'flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6'
          }
        >
          <Outlet context={{ isEditorFullScreen, sidebarHidden, setSidebarHidden, toggleSidebar }} />
        </main>
      </div>
    </div>
  );
}
