import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  Settings,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../contexts/AuthContext';

const INSTITUTE_NAV = [
  { to: '/institute', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/institute/map', label: 'Safety Map', icon: Map },
  { to: '/institute/reports', label: 'Hazard Reports', icon: ShieldAlert },
  { to: '/institute/analytics', label: 'Risk Analytics', icon: BarChart3 },
  { to: '/institute/issues', label: 'Issue Management', icon: ClipboardList },
  { to: '/institute/users', label: 'User Management', icon: Users },
  { to: '/institute/settings', label: 'Settings', icon: Settings },
];

export function InstituteLayout() {
  const { profile, logout } = useAuth();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const renderLinks = (onNavigate) => (
    <nav className="space-y-1.5" aria-label="Institute navigation">
      {INSTITUTE_NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-bold border-[1.5px] transition-all ${
              isActive
                ? 'bg-gold text-bordeaux border-bordeaux shadow-[2px_2px_0px_#542126]'
                : 'text-vanilla/85 border-transparent hover:bg-cherry/60 hover:text-vanilla'
            }`
          }
        >
          <Icon className="w-4 h-4 shrink-0" />
          <span className="truncate">{label}</span>
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row">
      {/* Desktop Sidebar — Bordeaux Noir */}
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:shrink-0 lg:sticky lg:top-0 lg:h-dvh bg-bordeaux text-vanilla border-r-[1.5px] border-bordeaux p-5">
        <BrandLogo light showTagline />
        <div className="mt-4 rounded-2xl bg-cherry/70 border border-gold/25 px-3.5 py-2.5">
          <p className="text-[10px] uppercase tracking-widest font-extrabold text-gold">
            Authorized Administration
          </p>
          <p className="text-sm font-extrabold truncate mt-0.5 text-vanilla">
            {profile?.institute_name || profile?.institute_id}
          </p>
        </div>

        <div className="mt-6 flex-1 overflow-y-auto pr-0.5">{renderLinks()}</div>

        <div className="pt-4 border-t border-gold/20 space-y-2.5">
          <div className="px-2">
            <p className="text-sm font-extrabold truncate text-vanilla">{profile?.full_name}</p>
            <p className="text-xs text-vanilla/70 truncate">{profile?.email}</p>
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

      {/* Mobile / Tablet Slide Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-bordeaux/60 backdrop-blur-[2px]"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-bordeaux text-vanilla h-full p-5 flex flex-col border-r-[1.5px] border-gold/40">
            <div className="flex items-center justify-between gap-2">
              <BrandLogo compact light />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="w-9 h-9 rounded-full bg-cherry border border-gold/40 flex items-center justify-center text-vanilla"
                aria-label="Close navigation menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-4 rounded-2xl bg-cherry/70 border border-gold/25 px-3.5 py-2.5">
              <p className="text-[10px] uppercase tracking-widest font-extrabold text-gold">
                Institute Portal
              </p>
              <p className="text-sm font-extrabold truncate mt-0.5">
                {profile?.institute_name || profile?.institute_id}
              </p>
            </div>
            <div className="mt-6 flex-1 overflow-y-auto">
              {renderLinks(() => setDrawerOpen(false))}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="mt-4 w-full flex items-center gap-2.5 rounded-full px-4 py-2.5 text-sm font-bold bg-cherry border border-gold/30 hover:bg-mutedred"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-vanilla/95 backdrop-blur-md border-b-[1.5px] border-bordeaux">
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
              <div className="hidden lg:flex items-center gap-2 min-w-0">
                <span className="cw-tag bg-cherry text-vanilla">Admin Command</span>
                <p className="text-xs font-bold text-charcoal-light uppercase tracking-wider truncate">
                  Institutional Road Safety Management
                </p>
              </div>
            </div>

            <span className="hidden sm:inline-flex items-center rounded-full bg-gold-soft border-[1.5px] border-bordeaux shadow-nb-sm text-bordeaux px-3.5 py-1 text-xs font-extrabold">
              {profile?.institute_name || 'Institution Admin'}
            </span>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
