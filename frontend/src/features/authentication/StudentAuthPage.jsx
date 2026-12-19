import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, GraduationCap, Loader2 } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { CampusBackground } from '../../components/CampusBackground';
import { ConfigBanner } from '../../components/StateViews';
import { useAuth } from '../../contexts/AuthContext';
import { api } from '../../services/api';
import { TRAVEL_CATEGORIES } from '../../utils/constants';

export function StudentAuthPage() {
  const { loginWithRole, sendPasswordReset, isFirebaseConfigured } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState('login');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [institutes, setInstitutes] = useState([]);
  const [instLoading, setInstLoading] = useState(false);
  const [instError, setInstError] = useState('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [enrollmentNumber, setEnrollmentNumber] = useState('');
  const [institutionCode, setInstitutionCode] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredCategory, setPreferredCategory] = useState('pedestrian');

  useEffect(() => {
    if (mode !== 'register') return;
    let active = true;
    setInstLoading(true);
    setInstError('');
    api
      .listInstitutes()
      .then((data) => {
        if (active) setInstitutes(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        if (active) setInstError(err.message || 'Could not load participating institutions.');
      })
      .finally(() => {
        if (active) setInstLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      await loginWithRole(email, password, 'student');
      navigate('/student', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (password !== confirmPassword) {
      setError('Password and confirmation password do not match.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (!institutionCode.trim()) {
      setError('Please select a participating institution or enter your institution code.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.registerStudent({
        full_name: fullName.trim(),
        email: email.trim(),
        enrollment_number: enrollmentNumber.trim(),
        institution_code: institutionCode.trim(),
        password,
        confirm_password: confirmPassword,
        preferred_travel_category: preferredCategory,
      });
      setSuccessMsg(
        res.message ||
          'Account registered successfully. Please sign in and verify your email address.'
      );
      setMode('login');
      setPassword('');
      setConfirmPassword('');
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
      setSuccessMsg('If an account exists for this email, a password reset link has been sent.');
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

        <div className="cw-card-hero p-6 sm:p-7">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gold text-bordeaux border border-greige shadow-nb-sm flex items-center justify-center shrink-0">
              <GraduationCap className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-black text-vanilla tracking-tight">
                {mode === 'login'
                  ? 'Student Login'
                  : mode === 'register'
                    ? 'Student Registration'
                    : 'Reset Password'}
              </h1>
              <p className="text-xs font-semibold text-gold-light">
                Verified institutional student access
              </p>
            </div>
          </div>

          <div className="mt-5 bg-bordeaux border border-gold/40 rounded-full p-1 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`rounded-full py-2 text-xs font-extrabold transition-all ${
                mode === 'login'
                  ? 'bg-gold text-bordeaux border border-greige'
                  : 'text-vanilla/80 hover:text-vanilla'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`rounded-full py-2 text-xs font-extrabold transition-all ${
                mode === 'register'
                  ? 'bg-gold text-bordeaux border border-greige'
                  : 'text-vanilla/80 hover:text-vanilla'
              }`}
            >
              Register
            </button>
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

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="cw-label" htmlFor="student-email">
                  Email address
                </label>
                <input
                  id="student-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="cw-input"
                  placeholder="student@institution.edu"
                />
              </div>

              <div>
                <label className="cw-label" htmlFor="student-password">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="student-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="cw-input pr-12"
                    placeholder="Enter your password"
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
                className="cw-pill-btn w-full bg-cherry text-vanilla hover:bg-bordeaux py-3"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                Sign in as Student
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="cw-label" htmlFor="reg-fullname">
                  Full name
                </label>
                <input
                  id="reg-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="cw-input"
                  placeholder="Your full name"
                />
              </div>

              <div>
                <label className="cw-label" htmlFor="reg-email">
                  Email address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="cw-input"
                  placeholder="student@institution.edu"
                />
              </div>

              <div>
                <label className="cw-label" htmlFor="reg-enrollment">
                  Student ID / Enrollment Number
                </label>
                <input
                  id="reg-enrollment"
                  type="text"
                  required
                  value={enrollmentNumber}
                  onChange={(e) => setEnrollmentNumber(e.target.value)}
                  className="cw-input"
                  placeholder="e.g., EN2026001"
                />
              </div>

              <div>
                <label className="cw-label" htmlFor="reg-institute-code">
                  Participating Institution / Code
                </label>
                {institutes.length > 0 ? (
                  <select
                    id="reg-institute-code"
                    required
                    value={institutionCode}
                    onChange={(e) => setInstitutionCode(e.target.value)}
                    className="cw-input"
                  >
                    <option value="">Select your institution...</option>
                    {institutes.map((inst) => (
                      <option key={inst.institute_id} value={inst.institution_code}>
                        {inst.institute_name} ({inst.institution_code})
                      </option>
                    ))}
                  </select>
                ) : (
                  <>
                    <input
                      id="reg-institute-code"
                      type="text"
                      required
                      value={institutionCode}
                      onChange={(e) => setInstitutionCode(e.target.value)}
                      className="cw-input"
                      placeholder="Enter authorized institution code"
                    />
                    <p className="text-[11px] font-medium text-greige-dark mt-1">
                      {instLoading
                        ? 'Checking participating institutions...'
                        : instError ||
                          'Verified against participating institutions stored in Firebase. Contact your institute if you do not have a code.'}
                    </p>
                  </>
                )}
              </div>

              <div>
                <label className="cw-label" htmlFor="reg-category">
                  Preferred travel category
                </label>
                <select
                  id="reg-category"
                  value={preferredCategory}
                  onChange={(e) => setPreferredCategory(e.target.value)}
                  className="cw-input"
                >
                  {TRAVEL_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="cw-label" htmlFor="reg-password">
                    Password
                  </label>
                  <input
                    id="reg-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="cw-input"
                    placeholder="Min. 8 characters"
                  />
                </div>
                <div>
                  <label className="cw-label" htmlFor="reg-confirm-password">
                    Confirm password
                  </label>
                  <input
                    id="reg-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="cw-input"
                    placeholder="Re-enter password"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="cw-pill-btn w-full bg-cherry text-vanilla hover:bg-bordeaux py-3"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                Create verified student account
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleReset} className="space-y-4">
              <p className="text-sm text-charcoal-light font-medium">
                Enter your registered student email address to receive a password recovery link.
              </p>
              <div>
                <label className="cw-label" htmlFor="reset-email">
                  Email address
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="cw-input"
                  placeholder="student@institution.edu"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || !isFirebaseConfigured}
                className="cw-pill-btn w-full bg-cherry text-vanilla hover:bg-bordeaux py-3"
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
