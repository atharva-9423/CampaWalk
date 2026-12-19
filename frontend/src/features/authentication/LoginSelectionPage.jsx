import { Link, Navigate } from 'react-router-dom';
import { ArrowRight, Building2, GraduationCap, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { ConfigBanner } from '../../components/StateViews';
import { useAuth } from '../../contexts/AuthContext';
import { APP_SUBTITLE, APP_TAGLINE_SANSKRIT } from '../../utils/constants';

export function LoginSelectionPage() {
  const { isAuthenticated, profile, isFirebaseConfigured, authError } = useAuth();

  if (isAuthenticated) {
    return (
      <Navigate
        to={profile?.role === 'institute_admin' ? '/institute' : '/student'}
        replace
      />
    );
  }

  return (
    <div className="min-h-dvh flex flex-col justify-between p-4 sm:p-6 lg:p-10">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between gap-3">
        <BrandLogo />
        <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-bordeaux text-vanilla border-[1.5px] border-bordeaux shadow-nb-sm px-4 py-1.5 text-xs font-bold tracking-wide">
          <ShieldCheck className="w-3.5 h-3.5 text-gold" />
          Verified Access Only
        </span>
      </header>

      <main className="max-w-5xl w-full mx-auto py-8 sm:py-12 space-y-8 animate-cw-fade">
        {/* Bold editorial hero banner strip */}
        <div className="space-y-4 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="cw-tag bg-gold-soft text-bordeaux shadow-nb-sm">
              {APP_TAGLINE_SANSKRIT}
            </span>
            <span className="cw-tag bg-teal-soft text-teal-deep">
              TECHNEX 2026 · R4
            </span>
          </div>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-bordeaux leading-[1.03]">
            Detect risk. <span className="text-cherry underline decoration-gold decoration-4 underline-offset-4">Prevent harm.</span>
          </h1>
          <p className="text-base sm:text-lg text-charcoal-light font-medium leading-relaxed max-w-2xl">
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

        {/* EXACTLY TWO login options as mandated by the PRD */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Student Login Card — Cherry Velvet hero */}
          <Link
            to="/login/student"
            className="group cw-card-hero p-6 sm:p-8 flex flex-col justify-between min-h-[270px] transition-all duration-150 hover:-translate-x-[2px] hover:-translate-y-[2px] hover:shadow-nb-lg"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="w-14 h-14 rounded-2xl bg-gold text-bordeaux border-[1.5px] border-bordeaux shadow-[2px_2px_0px_#291218] flex items-center justify-center shrink-0">
                <GraduationCap className="w-7 h-7" />
              </div>
              <span className="rounded-full bg-vanilla text-bordeaux border border-bordeaux px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-wider shadow-[2px_2px_0px_#291218]">
                Verified Students
              </span>
            </div>

            <div className="mt-8 space-y-2">
              <h2 className="text-2xl sm:text-3xl font-black text-vanilla tracking-tight">
                Student Login
              </h2>
              <p className="text-sm text-vanilla/85 leading-relaxed font-medium">
                Explore routes by travel mode, review corridor hazard risk, submit real-world road
                hazards, and track report status.
              </p>
            </div>

            <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-gold text-bordeaux border-[1.5px] border-bordeaux shadow-[2px_2px_0px_#291218] px-5 py-2.5 text-sm font-extrabold self-start group-hover:bg-vanilla transition-colors">
              Continue as Student
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </Link>

          {/* Institute Login Card — Bordeaux Noir */}
          <Link
            to="/login/institute"
            className="group cw-card-dark p-6 sm:p-8 flex flex-col justify-between min-h-[270px] transition-all duration-150 hover:-translate-x-[2px] hover:-translate-y-[2px] hover:shadow-[5px_5px_0px_#542126]"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="w-14 h-14 rounded-2xl bg-teal text-vanilla border-[1.5px] border-vanilla/80 shadow-[2px_2px_0px_#542126] flex items-center justify-center shrink-0">
                <Building2 className="w-7 h-7" />
              </div>
              <span className="rounded-full bg-teal-soft text-teal-deep border border-bordeaux px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-wider">
                Authorized Admins
              </span>
            </div>

            <div className="mt-8 space-y-2">
              <h2 className="text-2xl sm:text-3xl font-black text-vanilla tracking-tight">
                Institute Login
              </h2>
              <p className="text-sm text-oat-light/90 leading-relaxed font-medium">
                Verify submitted reports, inspect the institutional safety map, assign corrective
                actions, and monitor live road-risk analytics.
              </p>
            </div>

            <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-teal text-vanilla border-[1.5px] border-vanilla/80 shadow-[2px_2px_0px_#542126] px-5 py-2.5 text-sm font-extrabold self-start group-hover:bg-gold group-hover:text-bordeaux group-hover:border-bordeaux transition-colors">
              Continue as Institute
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </Link>
        </div>

        {/* Palette-inspired subtle 4-pillar summary row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          {[
            { label: 'Normal', note: 'Safe corridor tracking', cls: 'bg-sage-soft text-sage-deep' },
            { label: 'Review', note: 'Admin verification flow', cls: 'bg-gold-soft text-gold-deep' },
            { label: 'High Risk', note: 'Verified hazard alerts', cls: 'bg-mutedred-soft text-mutedred-deep' },
            { label: 'Intelligence', note: 'Explainable risk engine', cls: 'bg-teal-soft text-teal-deep' },
          ].map((item) => (
            <div
              key={item.label}
              className={`rounded-2xl border-[1.5px] border-bordeaux px-4 py-3 shadow-nb-sm ${item.cls}`}
            >
              <p className="text-xs font-black uppercase tracking-wider">{item.label}</p>
              <p className="text-[11px] font-semibold text-charcoal mt-0.5">{item.note}</p>
            </div>
          ))}
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto pt-4 border-t-[1.5px] border-bordeaux/30 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-greige-dark">
        <span>CAMPA WALK · Smart Road Safety &amp; Commute Intelligence</span>
        <span>TECHNEX 2026 – R4 Hackathon</span>
      </footer>
    </div>
  );
}
