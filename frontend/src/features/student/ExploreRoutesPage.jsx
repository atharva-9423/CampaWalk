import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Info,
  Loader2,
  LocateFixed,
  Navigation,
  ShieldAlert,
} from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { PlaceAutocompleteInput } from '../../components/PlaceAutocompleteInput';
import { TravelCategoryBar } from '../../components/TravelCategoryBar';
import { RiskBadge, StatusBadge } from '../../components/StatusBadge';
import { ConfigBanner, EmptyState, ErrorState } from '../../components/StateViews';
import { useAuth } from '../../contexts/AuthContext';
import { api } from '../../services/api';
import { formatDistance, formatDuration, formatTravelCategory } from '../../utils/formatters';
import { requestFastLocation } from '../../utils/geolocation';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function ExploreRoutesPage() {
  const { profile, updatePreferredCategory } = useAuth();
  const [searchParams] = useSearchParams();

  const [category, setCategory] = useState(
    searchParams.get('mode') || profile?.preferred_travel_category || 'pedestrian'
  );
  const [capabilities, setCapabilities] = useState(null);

  const [originQuery, setOriginQuery] = useState(() => {
    const olabel = searchParams.get('olabel');
    if (olabel) return olabel;
    const lat = parseFloat(searchParams.get('olat'));
    const lng = parseFloat(searchParams.get('olng'));
    return Number.isFinite(lat) && Number.isFinite(lng) ? 'Current location' : '';
  });
  const [origin, setOrigin] = useState(() => {
    const lat = parseFloat(searchParams.get('olat'));
    const lng = parseFloat(searchParams.get('olng'));
    return Number.isFinite(lat) && Number.isFinite(lng)
      ? { lat, lng, label: searchParams.get('olabel') || 'Current location' }
      : null;
  });

  const [destQuery, setDestQuery] = useState(searchParams.get('dest') || '');
  const [destination, setDestination] = useState(() => {
    const lat = parseFloat(searchParams.get('dlat'));
    const lng = parseFloat(searchParams.get('dlng'));
    return Number.isFinite(lat) && Number.isFinite(lng)
      ? { lat, lng, label: searchParams.get('dest') || 'Selected destination' }
      : null;
  });

  const [userLocation, setUserLocation] = useState(null);
  const [geoMessage, setGeoMessage] = useState('');
  const [searchingRoutes, setSearchingRoutes] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [routeResult, setRouteResult] = useState(null);
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [areaHazards, setAreaHazards] = useState([]);

  const loadAreaHazards = useCallback(() => {
    api
      .getNearbyHazards()
      .then((res) => setAreaHazards(res.hazards || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    api
      .getRoutingCapabilities()
      .then((cap) => setCapabilities(cap))
      .catch(() => setCapabilities(null));
    loadAreaHazards();
  }, [loadAreaHazards]);

  useLiveRefresh(loadAreaHazards, { intervalMs: 8000 });

  const unsupportedMap = useMemo(() => {
    const out = {};
    const profiles = capabilities?.profiles || {};
    Object.keys(profiles).forEach((k) => {
      out[k] = profiles[k].supported;
    });
    return out;
  }, [capabilities]);

  const handleCategoryChange = async (next) => {
    setCategory(next);
    setRouteError('');
    try {
      await updatePreferredCategory(next);
    } catch {
      // ignore
    }
  };

  const handleUseCurrentLocation = () => {
    setGeoMessage('Fetching live location...');
    requestFastLocation(
      (pos) => {
        const coords = {
          lat: pos.lat,
          lng: pos.lng,
          label: `Current GPS (${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)})`,
        };
        setUserLocation(coords);
        setOrigin(coords);
        setOriginQuery(coords.label);
        setGeoMessage('Current location set as origin.');
      },
      (errMsg) => setGeoMessage(errMsg)
    );
  };

  const handleAutocompleteError = useCallback((msg) => {
    setRouteError(msg);
  }, []);

  const handleSearchRoutes = async (e) => {
    e.preventDefault();
    setRouteError('');
    setRouteResult(null);

    if (!origin || !destination) {
      setRouteError('Select both an origin and a destination from search suggestions or GPS.');
      return;
    }

    setSearchingRoutes(true);
    try {
      const data = await api.searchRoutes({
        origin: { lat: origin.lat, lng: origin.lng },
        destination: { lat: destination.lat, lng: destination.lng },
        origin_label: origin.label,
        destination_label: destination.label,
        travel_category: category,
      });
      setRouteResult(data);
      if (data.recommended_route_id) {
        setSelectedRouteId(data.recommended_route_id);
      } else if (data.routes?.length > 0) {
        setSelectedRouteId(data.routes[0].route_id);
      } else {
        setSelectedRouteId(null);
      }
    } catch (err) {
      setRouteError(err.message);
    } finally {
      setSearchingRoutes(false);
    }
  };

  const selectedRoute = routeResult?.routes?.find((r) => r.route_id === selectedRouteId) || null;
  const selectedAssessment =
    routeResult?.assessments?.find((a) => a.route_id === selectedRouteId) || null;

  const displayedHazards = useMemo(() => {
    if (areaHazards.length > 0) {
      return areaHazards;
    }
    return selectedAssessment?.matched_hazards || [];
  }, [selectedAssessment, areaHazards]);

  const sortedAssessments = useMemo(() => {
    const list = routeResult?.assessments || [];
    const recId = routeResult?.recommended_route_id;
    if (!recId) return list;
    return [...list].sort((a, b) => {
      if (a.route_id === recId) return -1;
      if (b.route_id === recId) return 1;
      return 0;
    });
  }, [routeResult]);

  return (
    <div className="space-y-5 animate-cw-fade">
      <div>
        <span className="cw-tag bg-teal-soft text-teal-deep mb-2">OpenRouteService + OSM</span>
        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
          Explore Routes
        </h1>
        <p className="text-sm font-medium text-charcoal-light mt-1">
          Compare genuine routes using OpenStreetMap data and explainable corridor risk assessment.
        </p>
      </div>

      {capabilities && !capabilities.configured && (
        <ConfigBanner
          title="Routing Service Credentials Required"
          message={`Live route calculation uses ${capabilities.provider}. Configure OPENROUTESERVICE_API_KEY (or OSRM_BASE_URL) in backend/.env to enable real route retrieval.`}
        />
      )}

      <div className="rounded-2xl bg-bordeaux text-vanilla border border-greige shadow-nb-sm px-4 py-3 text-xs font-medium flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-gold shrink-0 mt-0.5" />
        <span>
          Plan and review routes before moving. Avoid interacting with your phone while riding or
          driving. Live turn-by-turn voice navigation is not provided by this web platform.
        </span>
      </div>

      <TravelCategoryBar
        value={category}
        onChange={handleCategoryChange}
        unsupported={unsupportedMap}
      />

      {unsupportedMap[category] === false && (
        <ConfigBanner
          title={`No Dedicated Routing Profile for ${formatTravelCategory(category)}`}
          message={`The configured routing provider (${capabilities?.provider}) does not supply a native profile for ${formatTravelCategory(category)}. Select another supported category — CAMPA WALK refuses to silently substitute an inaccurate route.`}
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5 space-y-4">
          <form onSubmit={handleSearchRoutes} className="cw-card p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="cw-label mb-0" htmlFor="origin-input">
                  Origin
                </label>
                <button
                  type="button"
                  onClick={handleUseCurrentLocation}
                  className="inline-flex items-center gap-1 text-[11px] font-extrabold text-teal hover:underline"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  Use GPS
                </button>
              </div>
              <PlaceAutocompleteInput
                id="origin-input"
                value={originQuery}
                onChange={setOriginQuery}
                onSelect={setOrigin}
                onError={handleAutocompleteError}
                placeholder="Type starting landmark or address..."
              />
              {geoMessage && <p className="text-[11px] font-semibold text-greige-dark">{geoMessage}</p>}
            </div>

            <div className="space-y-1.5">
              <label className="cw-label mb-0" htmlFor="dest-input">
                Destination
              </label>
              <PlaceAutocompleteInput
                id="dest-input"
                value={destQuery}
                onChange={setDestQuery}
                onSelect={setDestination}
                onError={handleAutocompleteError}
                placeholder="Type destination landmark or address..."
              />
            </div>

            <button
              type="submit"
              disabled={searchingRoutes || unsupportedMap[category] === false}
              className="cw-pill-btn w-full bg-cherry text-vanilla hover:bg-bordeaux py-3"
            >
              {searchingRoutes ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Compass className="w-4 h-4" />
              )}
              {searchingRoutes ? 'Fetching routes & assessing risk...' : 'Find & compare routes'}
            </button>
          </form>

          {routeError && (
            <ErrorState title="Route request could not complete" message={routeError} />
          )}

          {routeResult && routeResult.routes?.length === 0 && (
            <EmptyState
              icon={Navigation}
              title="No routes returned"
              description={
                routeResult.message ||
                'The routing service did not return any available routes for this pair of coordinates.'
              }
            />
          )}

          {routeResult?.assessments?.length > 0 && (
            <div className="space-y-3">
              {routeResult.detour_reason && (
                <div
                  className={`rounded-2xl border border-greige shadow-nb-sm px-4 py-3 text-xs font-bold flex items-start gap-2.5 ${
                    routeResult.detour_added
                      ? 'bg-teal-soft text-teal-deep'
                      : 'bg-gold-soft text-bordeaux'
                  }`}
                >
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{routeResult.detour_reason}</span>
                </div>
              )}

              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-black uppercase tracking-wider text-bordeaux">
                  Route Comparison ({routeResult.assessments.length})
                </h2>
                <span className="text-[11px] font-bold text-greige-dark">
                  {routeResult.provider} · {routeResult.provider_profile}
                </span>
              </div>

              {sortedAssessments.map((a) => {
                const isSelected = a.route_id === selectedRouteId;
                const isRecommended = a.route_id === routeResult.recommended_route_id;
                const isDetour = Boolean(a.is_hazard_detour);
                return (
                  <button
                    key={a.route_id}
                    type="button"
                    onClick={() => setSelectedRouteId(a.route_id)}
                    className={`w-full text-left rounded-[1.5rem] p-5 transition-all border border-greige ${
                      isSelected
                        ? 'bg-gold-soft text-bordeaux shadow-nb-md -translate-x-[1px] -translate-y-[1px]'
                        : 'bg-vanilla-light text-charcoal shadow-nb-sm hover:bg-oat-light'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          {isRecommended && (
                            <span className="rounded-full bg-sage text-vanilla border border-greige px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
                              Recommended
                            </span>
                          )}
                          {isDetour && (
                            <span className="rounded-full bg-teal text-vanilla border border-greige px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
                              Hazard Detour
                            </span>
                          )}
                        </div>
                        <p className="font-black text-lg text-bordeaux">{a.name}</p>
                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                          <span className="rounded-full bg-bordeaux text-vanilla px-3 py-0.5 text-xs font-bold">
                            {formatDistance(a.distance_meters)}
                          </span>
                          <span className="rounded-full bg-vanilla-light text-bordeaux border border-greige px-3 py-0.5 text-xs font-bold">
                            {formatDuration(a.duration_seconds)}
                          </span>
                        </div>
                      </div>
                      {isSelected && (
                        <CheckCircle2 className="w-5 h-5 text-cherry shrink-0 mt-1" />
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <RiskBadge level={a.risk_level} score={a.risk_score} />
                      <span className="text-xs font-bold text-charcoal-light">
                        Confidence: {a.confidence}
                      </span>
                    </div>

                    {a.comparative_note && (
                      <p className="text-xs font-bold mt-2 text-cherry">{a.comparative_note}</p>
                    )}

                    <p className="text-xs mt-1.5 text-charcoal-light leading-relaxed">{a.data_coverage}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="xl:col-span-7 space-y-4">
          <LeafletMapView
            routes={routeResult?.routes || []}
            selectedRouteId={selectedRouteId}
            origin={origin}
            destination={destination}
            userLocation={userLocation}
            hazards={displayedHazards}
            className="h-[340px] sm:h-[420px] xl:h-[500px]"
          />

          {selectedAssessment && (
            <section className="cw-card p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-xl font-black text-bordeaux">
                    {selectedAssessment.name} — Risk Assessment
                  </h3>
                  <p className="text-xs font-semibold text-greige-dark mt-0.5">
                    Mode: {formatTravelCategory(category)} ·{' '}
                    {selectedRoute ? formatDistance(selectedRoute.distance_meters) : ''} ·{' '}
                    {selectedRoute ? formatDuration(selectedRoute.duration_seconds) : ''}
                  </p>
                </div>
                <RiskBadge
                  level={selectedAssessment.risk_level}
                  score={selectedAssessment.risk_score}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: 'Matched reports', value: selectedAssessment.counts?.total_relevant_reports ?? 0, bg: 'bg-oat-light' },
                  { label: 'Verified hazards', value: selectedAssessment.counts?.verified_hazards ?? 0, bg: 'bg-mutedred-soft' },
                  { label: 'Unverified', value: selectedAssessment.counts?.unverified_reports ?? 0, bg: 'bg-gold-soft' },
                  { label: 'Outdated', value: selectedAssessment.counts?.outdated_reports ?? 0, bg: 'bg-oat' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className={`rounded-2xl border border-greige shadow-nb-sm p-3 text-center ${stat.bg}`}
                  >
                    <p className="text-2xl font-black text-bordeaux">{stat.value}</p>
                    <p className="text-[11px] font-bold text-charcoal-light">{stat.label}</p>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <h4 className="cw-label">Explanatory factors</h4>
                <ul className="space-y-1.5">
                  {selectedAssessment.explanatory_factors?.map((factor, i) => (
                    <li
                      key={i}
                      className="text-sm font-medium text-charcoal flex items-start gap-2 leading-relaxed"
                    >
                      <Info className="w-4 h-4 text-teal shrink-0 mt-0.5" />
                      <span>{factor}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {selectedAssessment.matched_hazards?.length > 0 && (
                <div className="space-y-2">
                  <h4 className="cw-label">Corridor hazards detected</h4>
                  <div className="space-y-2">
                    {selectedAssessment.matched_hazards.map((h) => (
                      <div
                        key={h.report_id}
                        className="rounded-2xl bg-oat-light border border-greige/50 px-3.5 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-mutedred shrink-0" />
                            <p className="text-sm font-extrabold text-bordeaux truncate">{h.category_label}</p>
                          </div>
                          <p className="text-xs text-charcoal-light mt-0.5">
                            {h.distance_to_route_meters} m from route ·{' '}
                            {h.verification_state === 'verified'
                              ? 'Administrator-verified'
                              : 'Unverified report'}
                            {h.is_outdated ? ' · Outdated' : ''}
                          </p>
                        </div>
                        <StatusBadge status={h.status} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-2xl bg-mutedred-soft border-[1.5px] border-mutedred px-4 py-3 text-xs text-bordeaux leading-relaxed">
                <strong>Important disclaimer:</strong> {selectedAssessment.safety_disclaimer}
                {selectedAssessment.methodology?.ml_model_trained === false && (
                  <span className="block mt-1 text-charcoal-light">
                    Methodology: Transparent rule-based scoring (Scikit-learn model training is
                    deferred until sufficient validated institutional records exist).
                  </span>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
