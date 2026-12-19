import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Building2, CheckCircle2, Eye, EyeOff, Loader2, Shield } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { CampusBackground } from '../../components/CampusBackground';
import { ConfigBanner } from '../../components/StateViews';
import { useAuth } from '../../contexts/AuthContext';

export function InstituteLoginPage() {
  const { loginWithRole, sendPasswordReset, isFirebaseConfigured } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      await loginWithRole(email, password, 'institute_admin');
      navigate('/institute', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      await sendPasswordReset(email);
      setSuccessMsg('If an authorized administrator account matches this email, a reset link has been sent.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-dvh flex flex-col p-4 sm:p-6">
      <CampusBackground tintClass="bg-[#F2F1E8]/28" />

      <div className="relative z-10 max-w-lg w-full mx-auto flex-1 flex flex-col justify-center py-6 space-y-5 animate-cw-fade">
        <div className="flex items-center justify-between gap-3 rounded-full bg-[#F2F1E8]/88 backdrop-blur-sm border border-[#D7D4C5] px-3 py-2">
          <Link to="/login" className="cw-icon-btn bg-white" aria-label="Back to login selection">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <BrandLogo compact />
        </div>

        <div className="cw-card-dark p-6 sm:p-7">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-teal text-vanilla border-[1.5px] border-vanilla/80 shadow-nb-sm flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-black text-vanilla tracking-tight">
                {mode === 'login' ? 'Institute Login' : 'Password Recovery'}
              </h1>
              <p className="text-xs font-semibold text-gold">
                Authorized institutional administrators only
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-2xl bg-cherry/70 border border-gold/30 px-4 py-3 text-xs text-vanilla/90 flex items-start gap-2.5 font-medium">
            <Shield className="w-4 h-4 text-gold shrink-0 mt-0.5" />
            <span>
              Public administrator registration is disabled. Accounts are provisioned through a
              controlled institutional authorization process.
            </span>
          </div>
        </div>

        {!isFirebaseConfigured && (
          <ConfigBanner
            title="Firebase Client Not Configured"
            message="Set VITE_FIREBASE_* values in frontend/.env before authenticating."
          />
        )}

        <div className="cw-card p-6 sm:p-7 space-y-4">
          {error && (
            <div
              className="rounded-2xl bg-mutedred-soft border-[1.5px] border-mutedred px-4 py-3 text-sm text-mutedred-deep font-bold"
              role="alert"
            >
              {error}
            </div>
          )}

          {successMsg && (
            <div
              className="rounded-2xl bg-sage-soft border-[1.5px] border-sage px-4 py-3 text-sm text-sage-deep font-bold flex items-start gap-2"
              role="status"
            >
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="cw-label" htmlFor="inst-email">
                  Administrator email
                </label>
                <input
                  id="inst-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="cw-input"
                  placeholder="admin@institution.edu"
                />
              </div>

              <div>
                <label className="cw-label" htmlFor="inst-password">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="inst-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="cw-input pr-12"
                    placeholder="Enter administrator password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-greige-dark hover:text-bordeaux"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setMode('reset');
                    setError('');
                    setSuccessMsg('');
                  }}
                  className="text-xs font-bold text-cherry hover:underline"
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="submit"
                disabled={submitting || !isFirebaseConfigured}
                className="cw-pill-btn w-full bg-bordeaux text-vanilla hover:bg-teal py-3"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                Sign in to Institute Portal
              </button>
            </form>
          ) : (
            <form onSubmit={handleReset} className="space-y-4">
              <div>
                <label className="cw-label" htmlFor="inst-reset-email">
                  Authorized administrator email
                </label>
                <input
                  id="inst-reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="cw-input"
                  placeholder="admin@institution.edu"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || !isFirebaseConfigured}
                className="cw-pill-btn w-full bg-bordeaux text-vanilla hover:bg-teal py-3"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                Send recovery link
              </button>
              <button
                type="button"
                onClick={() => setMode('login')}
                className="cw-pill-btn w-full bg-oat text-bordeaux hover:bg-oat-light"
              >
                Back to sign in
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
