import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, KeyRound, Loader2, LogOut, MailCheck, Shield } from 'lucide-react';
import { TravelCategoryBar } from '../../components/TravelCategoryBar';
import { CampaVoiceAssistant } from '../../components/CampaVoiceAssistant';
import { useAuth } from '../../contexts/AuthContext';

export function StudentProfilePage() {
  const {
    profile,
    firebaseUser,
    updatePreferredCategory,
    resendVerificationEmail,
    sendPasswordReset,
    logout,
  } = useAuth();
  const navigate = useNavigate();

  const [category, setCategory] = useState(profile?.preferred_travel_category || 'pedestrian');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleCategoryChange = async (next) => {
    setCategory(next);
    setSaving(true);
    setMessage('');
    setError('');
    try {
      await updatePreferredCategory(next);
      setMessage('Preferred travel category saved.');
    } catch (err) {
      setError(err.message || 'Could not update travel preference.');
    } finally {
      setSaving(false);
    }
  };

  const handleResendVerification = async () => {
    setMessage('');
    setError('');
    try {
      await resendVerificationEmail();
      setMessage('Verification email sent. Check your inbox.');
    } catch (err) {
      setError(err.message);
    }
  };

  const handlePasswordReset = async () => {
    setMessage('');
    setError('');
    try {
      await sendPasswordReset(profile.email);
      setMessage('Password reset instructions sent to your email.');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const isEmailVerified = Boolean(firebaseUser?.emailVerified || profile?.email_verified);

  return (
    <div className="max-w-3xl mx-auto space-y-5 animate-cw-fade">
      <div>
        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
          Profile
        </h1>
        <p className="text-sm font-medium text-charcoal-light mt-1">
          Manage your verified student account and travel preferences.
        </p>
      </div>

      {message && (
        <div className="rounded-2xl bg-sage-soft border-[1.5px] border-sage px-4 py-3 text-sm text-sage-deep font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-2xl bg-mutedred-soft border-[1.5px] border-mutedred px-4 py-3 text-sm text-mutedred-deep font-bold">
          {error}
        </div>
      )}

      <section className="cw-card-hero p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center rounded-full bg-gold text-bordeaux border border-greige px-3 py-1 text-xs font-extrabold">
            {profile?.enrollment_number || 'Student'}
          </span>
          <h2 className="text-2xl sm:text-3xl font-black text-vanilla mt-2">
            {profile?.full_name}
          </h2>
          <p className="text-sm text-vanilla/85 font-medium">{profile?.email}</p>
          <p className="text-xs font-bold text-gold-light mt-1">
            {profile?.institute_name || profile?.institute_id}
          </p>
        </div>

        <div className="flex flex-col items-start sm:items-end gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border border-greige px-3.5 py-1.5 text-xs font-extrabold ${
              isEmailVerified ? 'bg-sage-soft text-sage-deep' : 'bg-gold-soft text-gold-deep'
            }`}
          >
            <MailCheck className="w-3.5 h-3.5" />
            {isEmailVerified ? 'Email verified' : 'Email unverified'}
          </span>
          {!isEmailVerified && (
            <button
              type="button"
              onClick={handleResendVerification}
              className="cw-pill-btn bg-vanilla-light text-bordeaux text-xs py-2 px-4"
            >
              Resend verification email
            </button>
          )}
        </div>
      </section>

      <section className="cw-card p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-black text-bordeaux">Preferred Travel Category</h3>
            <p className="text-xs font-medium text-charcoal-light">
              Pre-selected automatically when exploring routes.
            </p>
          </div>
          {saving && <Loader2 className="w-4 h-4 animate-spin text-teal" />}
        </div>
        <TravelCategoryBar value={category} onChange={handleCategoryChange} />
      </section>

      <CampaVoiceAssistant embedded />

      <section className="cw-card p-5 sm:p-6 space-y-3">
        <h3 className="text-lg font-black text-bordeaux flex items-center gap-2">
          <Shield className="w-5 h-5 text-cherry" />
          Account Security
        </h3>
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={handlePasswordReset}
            className="cw-pill-btn bg-oat-light text-bordeaux hover:bg-gold-soft"
          >
            <KeyRound className="w-4 h-4" />
            Send password reset email
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="cw-pill-btn bg-bordeaux text-vanilla hover:bg-mutedred"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </section>
    </div>
  );
}
