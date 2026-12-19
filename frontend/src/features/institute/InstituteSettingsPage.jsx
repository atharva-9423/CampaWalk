import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Settings } from 'lucide-react';
import { ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';

export function InstituteSettingsPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [minLat, setMinLat] = useState('');
  const [maxLat, setMaxLat] = useState('');
  const [minLng, setMinLng] = useState('');
  const [maxLng, setMaxLng] = useState('');
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getInstituteSettings();
      setData(res);
      const cov = res?.institute?.coverageConfiguration;
      if (cov) {
        setMinLat(String(cov.minLat ?? ''));
        setMaxLat(String(cov.maxLat ?? ''));
        setMinLng(String(cov.minLng ?? ''));
        setMaxLng(String(cov.maxLng ?? ''));
        setLabel(cov.label || '');
      }
    } catch (err) {
      setError(err.message || 'Unable to load institution settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSaveCoverage = async (e) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    try {
      await api.updateCoverageConfig({
        min_lat: parseFloat(minLat),
        max_lat: parseFloat(maxLat),
        min_lng: parseFloat(minLng),
        max_lng: parseFloat(maxLng),
        label: label.trim() || undefined,
      });
      setSaveMessage('Geographic coverage configuration updated.');
      loadSettings();
    } catch (err) {
      setSaveError(err.message || 'Failed to update coverage bounds.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState message="Loading institution settings..." />;
  if (error) return <ErrorState message={error} onRetry={loadSettings} />;

  const fb = data?.service_status?.firebase || {};
  const routing = data?.service_status?.routing || {};

  return (
    <div className="max-w-4xl space-y-6 animate-cw-fade">
      <div>
        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
          Settings
        </h1>
        <p className="text-sm font-medium text-charcoal-light mt-1">
          Configure institutional coverage boundaries and inspect backend service readiness.
        </p>
      </div>

      <section className="cw-card-hero p-6 space-y-1">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-gold">
          Institution Code: {data?.institute?.institutionCode}
        </p>
        <h2 className="text-2xl font-black text-vanilla">
          {data?.institute?.instituteName}
        </h2>
        <p className="text-sm text-vanilla/85 font-medium">
          {[data?.institute?.city, data?.institute?.state].filter(Boolean).join(', ') ||
            'Location metadata not set'}
        </p>
      </section>

      <section className="cw-card p-5 sm:p-6 space-y-4">
        <h2 className="text-lg font-black text-bordeaux flex items-center gap-2">
          <Settings className="w-5 h-5 text-teal" />
          External Service Status
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { name: 'Firebase Auth', ready: fb.initialized },
            { name: 'Realtime Database', ready: fb.database_configured },
            {
              name:
                fb.image_storage_backend === 'firestore'
                  ? 'Photo Store (Firestore)'
                  : 'Photo Store (Storage)',
              ready: fb.image_storage_ready,
            },
            { name: `Routing (${routing.provider || 'unset'})`, ready: routing.configured },
          ].map((svc) => (
            <div
              key={svc.name}
              className="rounded-2xl bg-oat-light border-[1.5px] border-bordeaux shadow-nb-sm p-4 space-y-2"
            >
              <p className="text-xs font-extrabold text-bordeaux">{svc.name}</p>
              <span
                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${
                  svc.ready
                    ? 'bg-sage-soft text-sage-deep border-sage'
                    : 'bg-gold-soft text-gold-deep border-gold-deep'
                }`}
              >
                {svc.ready ? 'Configured' : 'Env required'}
              </span>
            </div>
          ))}
        </div>
      </section>

      <form onSubmit={handleSaveCoverage} className="cw-card p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-lg font-black text-bordeaux">Authorized Coverage Bounds</h2>
          <p className="text-xs font-medium text-charcoal-light mt-0.5">
            Restricts the institutional Safety Map to hazards falling inside these coordinates.
          </p>
        </div>

        {saveMessage && (
          <div className="rounded-2xl bg-sage-soft border-[1.5px] border-sage px-4 py-3 text-xs text-sage-deep font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {saveMessage}
          </div>
        )}
        {saveError && (
          <div className="rounded-2xl bg-mutedred-soft border-[1.5px] border-mutedred px-4 py-3 text-xs text-mutedred-deep font-bold">
            {saveError}
          </div>
        )}

        <div>
          <label className="cw-label" htmlFor="cov-label">
            Coverage zone label
          </label>
          <input
            id="cov-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="cw-input"
            placeholder="e.g., Main Campus & Approach Corridors"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="cw-label" htmlFor="min-lat">
              Min Latitude
            </label>
            <input
              id="min-lat"
              type="number"
              step="any"
              required
              value={minLat}
              onChange={(e) => setMinLat(e.target.value)}
              className="cw-input"
            />
          </div>
          <div>
            <label className="cw-label" htmlFor="max-lat">
              Max Latitude
            </label>
            <input
              id="max-lat"
              type="number"
              step="any"
              required
              value={maxLat}
              onChange={(e) => setMaxLat(e.target.value)}
              className="cw-input"
            />
          </div>
          <div>
            <label className="cw-label" htmlFor="min-lng">
              Min Longitude
            </label>
            <input
              id="min-lng"
              type="number"
              step="any"
              required
              value={minLng}
              onChange={(e) => setMinLng(e.target.value)}
              className="cw-input"
            />
          </div>
          <div>
            <label className="cw-label" htmlFor="max-lng">
              Max Longitude
            </label>
            <input
              id="max-lng"
              type="number"
              step="any"
              required
              value={maxLng}
              onChange={(e) => setMaxLng(e.target.value)}
              className="cw-input"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          Save coverage configuration
        </button>
      </form>
    </div>
  );
}
