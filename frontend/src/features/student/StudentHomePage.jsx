import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Compass,
  FileText,
  LocateFixed,
  MapPin,
} from 'lucide-react';
import { TravelCategoryBar } from '../../components/TravelCategoryBar';
import { PlaceAutocompleteInput } from '../../components/PlaceAutocompleteInput';
import { StatusBadge } from '../../components/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { useAuth } from '../../contexts/AuthContext';
import { api } from '../../services/api';
import { formatShortDate, getTimeGreeting } from '../../utils/formatters';
import { requestFastLocation } from '../../utils/geolocation';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import pallottiCampusBg from '../../assets/pallotti-campus-bg.webp';

export function StudentHomePage() {
  const { profile, updatePreferredCategory } = useAuth();
  const navigate = useNavigate();

  const [category, setCategory] = useState(profile?.preferred_travel_category || 'pedestrian');
  const [destinationQuery, setDestinationQuery] = useState('');
  const [selectedDest, setSelectedDest] = useState(null);
  const [locationState, setLocationState] = useState({ status: 'idle', coords: null, message: '' });

  const [hazards, setHazards] = useState([]);
  const [myReports, setMyReports] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const [dataError, setDataError] = useState('');
  const [capabilities, setCapabilities] = useState({});

  const loadHomeData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoadingData(true);
      setDataError('');
    }
    try {
      const [hazRes, repRes, capRes] = await Promise.allSettled([
        api.getNearbyHazards(),
        api.getMyReports(),
        api.getRoutingCapabilities(),
      ]);
      if (hazRes.status === 'fulfilled') {
        setHazards(hazRes.value?.hazards || []);
      }
      if (repRes.status === 'fulfilled') {
        setMyReports(repRes.value?.reports || []);
      }
      if (capRes.status === 'fulfilled') {
        const map = {};
        const profiles = capRes.value?.profiles || {};
        Object.keys(profiles).forEach((k) => {
          map[k] = profiles[k].supported;
        });
        setCapabilities(map);
      }
      if (!silent && hazRes.status === 'rejected' && repRes.status === 'rejected') {
        setDataError(
          hazRes.reason?.message || 'Unable to load road-safety information from backend.'
        );
      }
    } finally {
      if (!silent) setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    loadHomeData();
  }, [loadHomeData]);

  useLiveRefresh(() => loadHomeData({ silent: true }), { intervalMs: 8000 });

  const handleCategoryChange = async (next) => {
    setCategory(next);
    try {
      await updatePreferredCategory(next);
    } catch {
      // keep locally
    }
  };

  const requestLocation = () => {
    setLocationState({ status: 'loading', coords: null, message: 'Fetching live location...' });
    requestFastLocation(
      (pos) => {
        setLocationState({
          status: 'granted',
          coords: { lat: pos.lat, lng: pos.lng },
          message: 'Current location acquired.',
        });
      },
      (errMsg) => {
        setLocationState({ status: 'error', coords: null, message: errMsg });
      }
    );
  };

  const handleDestinationSearch = (e) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (destinationQuery.trim()) params.set('dest', destinationQuery.trim());
    if (selectedDest) {
      params.set('dlat', String(selectedDest.lat));
      params.set('dlng', String(selectedDest.lng));
    }
    if (category) params.set('mode', category);
    if (locationState.coords) {
      params.set('olat', String(locationState.coords.lat));
      params.set('olng', String(locationState.coords.lng));
    }
    navigate(`/student/explore?${params.toString()}`);
  };

  return (
    <>
      {/* Full-bleed Home Background — crops cleanly from sides on narrow mobile screens, zero stretch/shrink */}
      <div
        className="fixed inset-0 lg:left-64 z-0 pointer-events-none overflow-hidden"
        aria-hidden="true"
      >
        <img
          src={pallottiCampusBg}
          alt=""
          className="w-full h-full object-cover object-center select-none"
        />
        {/* Subtle tint for legibility while keeping the campus photo bright & clear */}
        <div className="absolute inset-0 bg-[#F2F1E8]/25" />
      </div>

      <div className="relative z-10 space-y-6 animate-cw-fade">
        {/* Greeting Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 rounded-[1.5rem] bg-[#F2F1E8]/85 backdrop-blur-sm border border-[#D7D4C5] px-5 py-4">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-cherry">
              {getTimeGreeting()}
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-bordeaux mt-0.5">
              {profile?.full_name?.split(' ')[0] || 'Student'}
            </h1>
            <p className="text-sm font-semibold text-charcoal-light mt-1">
              {profile?.institute_name || 'Your participating institution'}
            </p>
          </div>

        <button
          type="button"
          onClick={requestLocation}
          className={`cw-pill-btn self-start sm:self-auto ${
            locationState.status === 'granted'
              ? 'bg-sage-soft text-sage-deep'
              : 'bg-vanilla-light text-bordeaux hover:bg-gold-soft'
          }`}
        >
          <LocateFixed className="w-4 h-4" />
          {locationState.status === 'granted'
            ? 'Location ready'
            : locationState.status === 'loading'
              ? 'Locating...'
              : 'Use current location'}
        </button>
      </div>

      {locationState.status === 'error' && (
        <p className="text-xs font-bold text-mutedred-deep bg-mutedred-soft border-[1.5px] border-mutedred rounded-2xl px-4 py-2.5">
          {locationState.message}
        </p>
      )}

      {/* Road-User Category Selector */}
      <div className="space-y-2 rounded-[1.5rem] bg-[#F2F1E8]/85 backdrop-blur-sm border border-[#D7D4C5] p-3.5">
        <div className="flex items-center justify-between px-1">
          <span className="cw-label mb-0">Travel mode</span>
          {capabilities[category] === false && (
            <span className="text-[11px] font-bold text-mutedred-deep">
              No dedicated route profile in current provider
            </span>
          )}
        </div>
        <TravelCategoryBar
          value={category}
          onChange={handleCategoryChange}
          unsupported={capabilities}
        />
      </div>

      {/* Cherry Velvet Hero Card */}
      <section className="cw-card-hero p-5 sm:p-7 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-vanilla tracking-tight">
              Where are you heading?
            </h2>
            <p className="text-sm text-vanilla/85 font-medium mt-1">
              Compare available routes with real institutional hazard records.
            </p>
          </div>
          <span className="hidden sm:inline-flex rounded-full bg-teal text-vanilla border border-vanilla/80 px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-wider shrink-0">
            OSM + Risk Engine
          </span>
        </div>

        <form onSubmit={handleDestinationSearch} className="flex flex-col sm:flex-row gap-2.5">
          <PlaceAutocompleteInput
            id="home-dest-input"
            value={destinationQuery}
            onChange={setDestinationQuery}
            onSelect={setSelectedDest}
            pill
            placeholder="Start typing destination, gate, or landmark..."
            inputClassName="w-full rounded-full bg-vanilla-light border border-greige shadow-nb-sm pr-14 py-3 text-sm font-medium text-charcoal placeholder:text-greige-dark focus:outline-none focus:ring-2 focus:ring-gold"
          />
          <button
            type="submit"
            className="cw-pill-btn bg-gold text-bordeaux hover:bg-vanilla py-3 px-6 shrink-0"
          >
            <Compass className="w-4 h-4" />
            Explore routes
          </button>
        </form>
      </section>

      {loadingData ? (
        <LoadingState message="Loading real-world safety updates..." />
      ) : dataError ? (
        <ErrorState message={dataError} onRetry={loadHomeData} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Active Area Hazards */}
          <section className="cw-card p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-mutedred-soft border border-greige text-mutedred flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <h2 className="text-lg font-black text-bordeaux">Verified Area Hazards</h2>
              </div>
              <span className="cw-tag bg-oat text-bordeaux">{hazards.length}</span>
            </div>

            {hazards.length === 0 ? (
              <EmptyState
                icon={MapPin}
                title="No verified hazards recorded"
                description="Only institution-verified hazards appear in the main app and route map. Pending or rejected reports stay hidden until approved."
                action={
                  <Link
                    to="/student/reports/new"
                    className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux text-xs"
                  >
                    Report a road hazard
                  </Link>
                }
              />
            ) : (
              <div className="space-y-2.5">
                {hazards.slice(0, 4).map((h) => (
                  <div
                    key={h.reportId}
                    className="rounded-2xl bg-oat-light border border-greige/50 p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-bordeaux truncate">
                        {h.categoryLabel || h.category}
                      </p>
                      <p className="text-xs text-charcoal-light truncate mt-0.5">
                        {h.locationLabel || `${Number(h.latitude).toFixed(4)}, ${Number(h.longitude).toFixed(4)}`}
                      </p>
                      <p className="text-[11px] font-bold text-greige-dark mt-1">
                        {formatShortDate(h.submittedAt)}
                      </p>
                    </div>
                    <StatusBadge status={h.status} />
                  </div>
                ))}
                <Link
                  to="/student/explore"
                  className="inline-flex items-center gap-1.5 text-xs font-extrabold text-teal hover:underline pt-1"
                >
                  Inspect on safety route map
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </section>

          {/* My Recent Reports */}
          <section className="cw-card p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-soft border border-greige text-teal flex items-center justify-center">
                  <FileText className="w-4 h-4" />
                </div>
                <h2 className="text-lg font-black text-bordeaux">My Recent Reports</h2>
              </div>
              <Link
                to="/student/reports"
                className="text-xs font-extrabold text-cherry hover:underline"
              >
                View all
              </Link>
            </div>

            {myReports.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No reports submitted yet"
                description="When you report potholes, poor lighting, or obstructions, their real-time verification status will appear here."
                action={
                  <Link
                    to="/student/reports/new"
                    className="cw-pill-btn bg-mutedred text-vanilla hover:bg-cherry text-xs"
                  >
                    Submit first report
                  </Link>
                }
              />
            ) : (
              <div className="space-y-2.5">
                {myReports.slice(0, 4).map((r) => (
                  <Link
                    key={r.reportId}
                    to="/student/reports"
                    className="block rounded-2xl bg-oat-light border border-greige/50 hover:bg-gold-soft transition-colors p-3.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[11px] font-extrabold uppercase tracking-wide text-cherry">
                          {r.reportId}
                        </p>
                        <p className="text-sm font-extrabold text-bordeaux truncate">
                          {r.categoryLabel || r.category}
                        </p>
                        <p className="text-xs font-semibold text-greige-dark mt-0.5">
                          {formatShortDate(r.submittedAt)}
                        </p>
                      </div>
                      <StatusBadge status={r.status} />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      </div>
    </>
  );
}
