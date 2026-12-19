import { useRef } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ArrowUpRight, Building2, GraduationCap, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { CampusBackground } from '../../components/CampusBackground';
import { ConfigBanner } from '../../components/StateViews';
import { useAuth } from '../../contexts/AuthContext';
import { useGsapStagger } from '../../hooks/useGsapReveal';
import { APP_SUBTITLE, APP_TAGLINE_SANSKRIT } from '../../utils/constants';

export function LoginSelectionPage() {
  const { isAuthenticated, profile, isFirebaseConfigured, authError } = useAuth();
  const rootRef = useRef(null);

  useGsapStagger(rootRef, [], '[data-gsap="reveal"]');

  if (isAuthenticated) {
    return (
      <Navigate
        to={profile?.role === 'institute_admin' ? '/institute' : '/student'}
        replace
      />
    );
  }

  return (
    <div ref={rootRef} className="relative min-h-dvh text-[#1A1A1A] flex flex-col justify-between px-4 sm:px-6 lg:px-10 py-6">
      <CampusBackground tintClass="bg-[#F2F1E8]/30" />

      {/* Top Bar — Cream Paper + Circular Hairline Pill */}
      <header className="relative z-10 max-w-5xl w-full mx-auto flex items-center justify-between gap-3 rounded-full bg-[#F2F1E8]/85 backdrop-blur-sm border border-[#D7D4C5] px-4 py-2.5">
        <BrandLogo />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D7D4C5] bg-white/90 px-4 py-1.5 text-xs font-semibold text-[#1A1A1A]">
          <ShieldCheck className="w-3.5 h-3.5 text-[#1A1A1A]" />
          Verified Access Only
        </span>
      </header>

      <main className="relative z-10 max-w-5xl w-full mx-auto py-8 sm:py-12 space-y-8">
        {/* Bold Uppercase Editorial Heading matching Phone 1 */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 rounded-[2rem] bg-[#F2F1E8]/85 backdrop-blur-sm border border-[#D7D4C5] p-6 sm:p-7">
          <div className="space-y-3 max-w-2xl">
            <span
              data-gsap="reveal"
              className="inline-flex items-center rounded-full bg-[#1A1A1A] text-white px-3.5 py-1 text-[11px] font-bold tracking-wide"
            >
              {APP_TAGLINE_SANSKRIT}
            </span>
            <h1
              data-gsap="reveal"
              className="font-display text-4xl sm:text-6xl font-bold uppercase tracking-[-0.04em] leading-[0.96] text-[#1A1A1A]"
            >
              Explore Safer
              <br />
              Routes
            </h1>
          </div>

          <p
            data-gsap="reveal"
            className="text-sm sm:text-base text-[#5D5B54] font-medium max-w-sm leading-relaxed"
          >
            {APP_SUBTITLE} Select your authorized portal to continue.
          </p>
        </div>

        {!isFirebaseConfigured && (
          <ConfigBanner
            title="Firebase Configuration Required"
            message="Client Firebase environment variables (VITE_FIREBASE_*) are not configured yet. Copy frontend/.env.example to frontend/.env and supply your project credentials to enable live authentication."
          />
        )}

        {authError && <ConfigBanner title="Session Notice" message={authError} />}

        {/* EXACTLY TWO Login Portals — Bold Flat Color-Blocked Cards matching Reference */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Student Login — Electric Violet Block */}
          <Link
            data-gsap="reveal"
            to="/login/student"
            className="group rounded-[2rem] bg-[#6E46F4] hover:bg-[#5F38E4] text-white p-6 sm:p-8 flex flex-col justify-between min-h-[270px] transition-colors duration-150"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-white text-[#1A1A1A] flex items-center justify-center shrink-0">
                  <GraduationCap className="w-6 h-6" />
                </div>
                <span className="rounded-full bg-[#1A1A1A] text-white px-3 py-1 text-[11px] font-bold">
                  Verified Students
                </span>
              </div>

              <span className="w-11 h-11 rounded-full bg-white text-[#1A1A1A] flex items-center justify-center shrink-0 transition-colors group-hover:bg-[#F7D15C]">
                <ArrowUpRight className="w-5 h-5" />
              </span>
            </div>

            <div className="mt-10 space-y-2">
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                Student Login
              </h2>
              <p className="text-sm text-white/85 leading-relaxed">
                Explore routes by travel mode, inspect verified hazards, report issues, and walk
                through 360° campus paths.
              </p>
            </div>
          </Link>

          {/* Institute Login — Warm Mustard Gold Block */}
          <Link
            data-gsap="reveal"
            to="/login/institute"
            className="group rounded-[2rem] bg-[#F7D15C] hover:bg-[#F0C74A] text-[#1A1A1A] p-6 sm:p-8 flex flex-col justify-between min-h-[270px] transition-colors duration-150"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-white text-[#1A1A1A] flex items-center justify-center shrink-0">
                  <Building2 className="w-6 h-6" />
                </div>
                <span className="rounded-full bg-[#1A1A1A] text-white px-3 py-1 text-[11px] font-bold">
                  Authorized Admins
                </span>
              </div>

              <span className="w-11 h-11 rounded-full bg-white text-[#1A1A1A] flex items-center justify-center shrink-0 transition-colors group-hover:bg-[#1A1A1A] group-hover:text-white">
                <ArrowUpRight className="w-5 h-5" />
              </span>
            </div>

            <div className="mt-10 space-y-2">
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#1A1A1A]">
                Institute Login
              </h2>
              <p className="text-sm text-[#1A1A1A]/80 leading-relaxed">
                Verify submitted reports, manage the safety map, build 360° campus tours, and
                review live risk analytics.
              </p>
            </div>
          </Link>
        </div>

        {/* 3 Flat Color-Blocked Stage Cards mirroring Phone 3 */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div
            data-gsap="reveal"
            className="rounded-[1.75rem] bg-[#1A1A1A] text-white p-5 flex flex-col justify-between min-h-[138px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-white/15 text-white px-3 py-1 text-[10px] font-bold uppercase tracking-wider">
                Stage 1
              </span>
              <span className="w-8 h-8 rounded-full bg-white text-[#1A1A1A] flex items-center justify-center">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
            <div className="mt-5">
              <h3 className="font-display text-xl font-bold">Report Hazard</h3>
              <p className="text-xs text-white/75 mt-1">
                Pin GPS &amp; photo with automated AI metadata screening.
              </p>
            </div>
          </div>

          <div
            data-gsap="reveal"
            className="rounded-[1.75rem] bg-[#D05B50] text-white p-5 flex flex-col justify-between min-h-[138px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-[#1A1A1A] text-white px-3 py-1 text-[10px] font-bold uppercase tracking-wider">
                Stage 2
              </span>
              <span className="w-8 h-8 rounded-full bg-white text-[#1A1A1A] flex items-center justify-center">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
            <div className="mt-5">
              <h3 className="font-display text-xl font-bold">Admin Verify</h3>
              <p className="text-xs text-white/85 mt-1">
                Strict institutional review gates every live map alert.
              </p>
            </div>
          </div>

          <div
            data-gsap="reveal"
            className="rounded-[1.75rem] bg-[#C7DE74] text-[#1A1A1A] p-5 flex flex-col justify-between min-h-[138px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-[#1A1A1A] text-white px-3 py-1 text-[10px] font-bold uppercase tracking-wider">
                Stage 3
              </span>
              <span className="w-8 h-8 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
            <div className="mt-5">
              <h3 className="font-display text-xl font-bold">Smart Detour</h3>
              <p className="text-xs text-[#1A1A1A]/80 mt-1">
                Live OpenRouteService avoidance + 360° campus previews.
              </p>
            </div>
          </div>
        </div>
      </main>

      <footer className="relative z-10 max-w-5xl w-full mx-auto rounded-full bg-[#F2F1E8]/85 backdrop-blur-sm border border-[#D7D4C5] px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#5D5B54]">
        <span>CAMPA WALK · Smart Road Safety &amp; Commute Intelligence</span>
        <span>TECHNEX 2026 – R4 Hackathon</span>
      </footer>
    </div>
  );
}
